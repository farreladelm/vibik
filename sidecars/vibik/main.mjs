import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createVibikServer } from '../../dist/server/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, '..', '..');
const staticDir = join(repoRoot, 'dist', 'client');
const dataDir =
  process.env.PLUGIN_DATA ||
  process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR ||
  join(repoRoot, '.vibik-data');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function collectFiles(dir) {
  if (!existsSync(dir)) return [];
  const entries = readdirSync(dir);
  const files = [];
  for (const entry of entries) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      files.push(...collectFiles(full));
    } else {
      files.push(full);
    }
  }
  return files;
}

async function loadSidecarSdk() {
  try {
    return await import('sidecar_sdk');
  } catch {
    return null;
  }
}

async function main() {
  const sdk = await loadSidecarSdk();

  if (sdk) {
    const { SidecarApp, Response } = sdk;
    const backend = createVibikServer({ dataDir, staticDir, port: 0 });
    const { url: backendUrl } = await backend.start();

    const forward = async (method, path, body) => {
      const res = await fetch(`${backendUrl}${path}`, {
        method,
        headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      return new Response(text, {
        status: res.status,
        contentType: 'application/json; charset=utf-8',
      });
    };

    const app = new SidecarApp();
    app.page('/', () => readFileSync(join(staticDir, 'index.html'), 'utf8'));

    for (const filePath of collectFiles(staticDir)) {
      const rel = relative(staticDir, filePath).replaceAll('\\', '/');
      if (rel === 'index.html') continue;
      const contentType = MIME_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
      app.api(`/${rel}`, () => new Response(readFileSync(filePath), { contentType }), 'GET');
    }

    const resolveForwardPath = (fallbackPath, req) => {
      if (req && typeof req.path === 'string' && req.path.startsWith('/api/')) {
        return req.path;
      }
      if (req && typeof req.url === 'string') {
        try {
          return new URL(req.url, 'http://localhost').pathname;
        } catch {
          // ignore invalid URL and fall back
        }
      }
      return fallbackPath;
    };

    app.api('/api/state', () => forward('GET', '/api/state'), 'GET');
    app.api('/api/settings', (data) => forward('PATCH', '/api/settings', data), 'PATCH');
    app.api('/api/puzzle-type', (data) => forward('POST', '/api/puzzle-type', data), 'POST');
    app.api('/api/scramble', (data) => forward('POST', '/api/scramble', data), 'POST');
    app.api('/api/sessions', (data) => forward('POST', '/api/sessions', data), 'POST');
    app.api(
      '/api/sessions/:id/activate',
      (data, req) =>
        forward(
          'POST',
          resolveForwardPath(`/api/sessions/${encodeURIComponent(req?.params?.id ?? data?.id ?? '')}/activate`, req),
          data,
        ),
      'POST',
    );
    app.api(
      '/api/sessions/:id',
      (data, req) =>
        forward(
          'PATCH',
          resolveForwardPath(`/api/sessions/${encodeURIComponent(req?.params?.id ?? data?.id ?? '')}`, req),
          data,
        ),
      'PATCH',
    );
    app.api(
      '/api/sessions/:id',
      (data, req) =>
        forward(
          'DELETE',
          resolveForwardPath(`/api/sessions/${encodeURIComponent(req?.params?.id ?? data?.id ?? '')}`, req),
        ),
      'DELETE',
    );
    app.api('/api/solves', (data) => forward('POST', '/api/solves', data), 'POST');
    app.api(
      '/api/solves/:id',
      (data, req) =>
        forward(
          'PATCH',
          resolveForwardPath(`/api/solves/${encodeURIComponent(req?.params?.id ?? data?.id ?? '')}`, req),
          data,
        ),
      'PATCH',
    );
    app.api(
      '/api/solves/:id',
      (data, req) =>
        forward(
          'DELETE',
          resolveForwardPath(`/api/solves/${encodeURIComponent(req?.params?.id ?? data?.id ?? '')}`, req),
        ),
      'DELETE',
    );
    app.api('/api/hooks/agent-event', (data) => forward('POST', '/api/hooks/agent-event', data), 'POST');

    app.run();
    return;
  }

  const port = Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || process.env.PORT || 4317);
  const server = createVibikServer({ dataDir, staticDir, port });
  const bound = await server.start();
  console.log(`[vibik] standalone sidecar listening at ${bound.url} (dataDir: ${dataDir})`);
}

main().catch((err) => {
  console.error('[vibik] fatal startup error:', err);
  process.exitCode = 1;
});

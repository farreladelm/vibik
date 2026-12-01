import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createVibikServer, MIME_TYPES } from '../../dist/server/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = join(__dirname, '..', '..');
const staticDir = join(repoRoot, 'dist', 'client');
const dataDir =
  process.env.PLUGIN_DATA ||
  process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR ||
  join(repoRoot, '.vibik-data');

export const API_ROUTES = [
  { method: 'GET', pattern: '/api/state', forwardQuery: true },
  { method: 'PATCH', pattern: '/api/settings', hasBody: true },
  { method: 'POST', pattern: '/api/puzzle-type', hasBody: true },
  { method: 'POST', pattern: '/api/scramble', hasBody: true },
  { method: 'POST', pattern: '/api/sessions', hasBody: true },
  {
    method: 'POST',
    pattern: '/api/sessions/:id/activate',
    basePath: '/api/sessions',
    suffix: '/activate',
    hasBody: true,
  },
  { method: 'PATCH', pattern: '/api/sessions/:id', basePath: '/api/sessions', hasBody: true },
  { method: 'DELETE', pattern: '/api/sessions/:id', basePath: '/api/sessions' },
  { method: 'POST', pattern: '/api/solves', hasBody: true },
  { method: 'PATCH', pattern: '/api/solves/:id', basePath: '/api/solves', hasBody: true },
  { method: 'DELETE', pattern: '/api/solves/:id', basePath: '/api/solves' },
  { method: 'POST', pattern: '/api/hooks/agent-event', hasBody: true },
];

export function resolveForwardPath(fallbackPath, req, data, forwardQuery = false) {
  let resolvedPath = fallbackPath;
  let search = '';

  if (req && typeof req.path === 'string' && req.path.startsWith('/api/')) {
    const queryIdx = req.path.indexOf('?');
    if (queryIdx >= 0) {
      resolvedPath = req.path.slice(0, queryIdx);
      search = req.path.slice(queryIdx);
    } else {
      resolvedPath = req.path;
    }
  } else if (req && typeof req.url === 'string') {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      resolvedPath = parsed.pathname;
      search = parsed.search;
    } catch {
      // ignore invalid URL and fall back
    }
  }

  if (!search && req && typeof req.url === 'string') {
    try {
      search = new URL(req.url, 'http://localhost').search;
    } catch {
      // ignore invalid URL
    }
  }

  if (forwardQuery && !search) {
    const querySource =
      req && req.query && typeof req.query === 'object'
        ? req.query
        : data && typeof data === 'object' && !Array.isArray(data)
          ? data
          : null;
    if (querySource) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(querySource)) {
        if (
          typeof value === 'string' ||
          typeof value === 'number' ||
          typeof value === 'boolean'
        ) {
          const str = String(value);
          if (str.length > 0) {
            params.set(key, str);
          }
        }
      }
      const qs = params.toString();
      if (qs) {
        search = `?${qs}`;
      }
    }
  }

  return `${resolvedPath}${search}`;
}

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

    for (const route of API_ROUTES) {
      app.api(
        route.pattern,
        (data, req) => {
          const fallbackPath = route.basePath
            ? `${route.basePath}/${encodeURIComponent(req?.params?.id ?? data?.id ?? '')}${route.suffix ?? ''}`
            : route.pattern;
          const targetPath = resolveForwardPath(fallbackPath, req, data, route.forwardQuery);
          return forward(route.method, targetPath, route.hasBody ? data : undefined);
        },
        route.method,
      );
    }

    app.run();
    return;
  }

  const port = Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || process.env.PORT || 4317);
  const server = createVibikServer({ dataDir, staticDir, port });
  const bound = await server.start();
  console.log(`[vibik] standalone sidecar listening at ${bound.url} (dataDir: ${dataDir})`);
}

const isEntrypoint = (() => {
  if (typeof process.argv[1] !== 'string' || process.argv[1].length === 0) return false;
  try {
    return realpathSync(resolve(process.argv[1])) === realpathSync(__filename);
  } catch {
    return false;
  }
})();

if (isEntrypoint) {
  main().catch((err) => {
    console.error('[vibik] fatal startup error:', err);
    process.exitCode = 1;
  });
}

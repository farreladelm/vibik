import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOK_HTTP_TIMEOUT_MS = 400;
const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function readRuntimeUrl(dataDir) {
  if (!dataDir) return null;
  try {
    const runtimePath = join(dataDir, 'runtime.json');
    if (!existsSync(runtimePath)) return null;
    const data = JSON.parse(readFileSync(runtimePath, 'utf8'));
    return typeof data?.url === 'string' && data.url.trim().length > 0 ? data.url.trim() : null;
  } catch {
    return null;
  }
}

function resolveSidecarUrl() {
  const hasConfiguredDataDir =
    Boolean(process.env.PLUGIN_DATA?.trim()) ||
    Boolean(process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR?.trim());

  const dataDirUrl = hasConfiguredDataDir
    ? readRuntimeUrl(process.env.PLUGIN_DATA) ||
      readRuntimeUrl(process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR)
    : readRuntimeUrl(join(PLUGIN_ROOT, '.vibik-data'));

  return (
    dataDirUrl ||
    (typeof process.env.VIBIK_SIDECAR_URL === 'string' && process.env.VIBIK_SIDECAR_URL.trim().length > 0
      ? process.env.VIBIK_SIDECAR_URL.trim()
      : null)
  );
}

async function readStdinText() {
  if (process.stdin.isTTY) return '';
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString('utf8').trim();
}

async function main() {
  try {
    const rawStdin = await readStdinText();
    if (!rawStdin) return;

    const payload = JSON.parse(rawStdin);
    if (!payload || typeof payload !== 'object') return;

    const sidecarUrl = resolveSidecarUrl();
    if (!sidecarUrl) return;

    const baseUrl = sidecarUrl.replace(/\/+$/, '');
    await fetch(`${baseUrl}/api/hooks/agent-event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: payload.conversationId ?? payload.conversation_id,
        hookEventName: payload.hookEventName ?? payload.hook_event_name ?? payload.event,
        fullyIdle: payload.fullyIdle ?? payload.fully_idle,
      }),
      signal: AbortSignal.timeout(HOOK_HTTP_TIMEOUT_MS),
    });
  } catch {
    // Fail open: hooks must never block or fail the Antigravity agent loop.
  } finally {
    process.stdout.write('{}\n');
    process.exitCode = 0;
  }
}

await main();

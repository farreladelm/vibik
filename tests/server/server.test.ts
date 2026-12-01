import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createVibikServer } from '../../src/server/index.js';

const WCA_3X3_MOVE_RE = /^([RUFLDB][2']?)(?:\s+([RUFLDB][2']?))*$/;

describe('Sidecar HTTP Server seam', () => {
  const tempDirs: string[] = [];
  const servers: Array<{ close: () => Promise<void> }> = [];

  function makeTempDataDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'vibik-test-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    while (servers.length > 0) {
      const server = servers.pop();
      if (server) await server.close();
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  it('serves initial state with a default 3x3 Session, empty Solves, and a WCA 3x3 Scramble', async () => {
    const dataDir = makeTempDataDir();
    const server = createVibikServer({ dataDir, port: 0 });
    servers.push(server);
    const { url } = await server.start();

    const res = await fetch(`${url}/api/state`);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.activeSession).toMatchObject({
      puzzleType: '3x3',
      isDefault: true,
    });
    expect(body.sessions).toHaveLength(1);
    expect(body.solves).toEqual([]);
    expect(body.currentScramble).toMatch(WCA_3X3_MOVE_RE);
    expect(body.currentScramble.split(/\s+/).length).toBeGreaterThanOrEqual(15);
  });

  it('generates a fresh 3x3 WCA Scramble via POST /api/scramble and updates active state', async () => {
    const dataDir = makeTempDataDir();
    const server = createVibikServer({ dataDir, port: 0 });
    servers.push(server);
    const { url } = await server.start();

    const initial = await (await fetch(`${url}/api/state`)).json();

    const scrambleRes = await fetch(`${url}/api/scramble`, { method: 'POST' });
    expect(scrambleRes.status).toBe(200);

    const scrambleBody = await scrambleRes.json();
    expect(scrambleBody.puzzleType).toBe('3x3');
    expect(scrambleBody.scramble).toMatch(WCA_3X3_MOVE_RE);
    expect(scrambleBody.scramble).not.toBe(initial.currentScramble);

    const updated = await (await fetch(`${url}/api/state`)).json();
    expect(updated.currentScramble).toBe(scrambleBody.scramble);
  });

  it('records a Solve, returns the next Scramble, and persists Solves across server restarts', async () => {
    const dataDir = makeTempDataDir();
    const server1 = createVibikServer({ dataDir, port: 0 });
    servers.push(server1);
    const { url: url1, port: port1 } = await server1.start();

    expect(existsSync(join(dataDir, 'runtime.json'))).toBe(true);
    const runtime = JSON.parse(readFileSync(join(dataDir, 'runtime.json'), 'utf8'));
    expect(runtime).toMatchObject({ url: url1, port: port1 });

    const initialState = await (await fetch(`${url1}/api/state`)).json();
    const solveRes = await fetch(`${url1}/api/solves`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        scramble: initialState.currentScramble,
        durationMs: 12345,
      }),
    });

    expect(solveRes.status).toBe(201);
    const solveBody = await solveRes.json();
    expect(solveBody.solve).toMatchObject({
      puzzleType: '3x3',
      scramble: initialState.currentScramble,
      durationMs: 12345,
      penalty: 'none',
    });
    expect(solveBody.nextScramble).toMatch(WCA_3X3_MOVE_RE);
    expect(solveBody.nextScramble).not.toBe(initialState.currentScramble);
    expect(solveBody.solves).toHaveLength(1);

    await server1.close();
    servers.pop();

    const server2 = createVibikServer({ dataDir, port: 0 });
    servers.push(server2);
    const { url: url2 } = await server2.start();

    const restartedState = await (await fetch(`${url2}/api/state`)).json();
    expect(restartedState.solves).toHaveLength(1);
    expect(restartedState.solves[0]).toMatchObject({
      id: solveBody.solve.id,
      scramble: initialState.currentScramble,
      durationMs: 12345,
      penalty: 'none',
    });
  });

  it('serves static aux_pane UI assets and a safe standalone /preload.js fallback', async () => {
    const dataDir = makeTempDataDir();
    const staticDir = makeTempDataDir();
    mkdirSync(join(staticDir, 'assets'), { recursive: true });
    writeFileSync(
      join(staticDir, 'index.html'),
      '<!DOCTYPE html><html><head><script src="/preload.js"></script></head><body><div id="root"></div></body></html>',
      'utf8',
    );
    writeFileSync(join(staticDir, 'assets', 'app.js'), 'console.log("vibik");', 'utf8');

    const server = createVibikServer({ dataDir, staticDir, port: 0 });
    servers.push(server);
    const { url } = await server.start();

    const htmlRes = await fetch(`${url}/`);
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get('content-type')).toContain('text/html');
    expect(await htmlRes.text()).toContain('<script src="/preload.js"></script>');

    const jsRes = await fetch(`${url}/assets/app.js`);
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get('content-type')).toContain('javascript');
    expect(await jsRes.text()).toBe('console.log("vibik");');

    const preloadRes = await fetch(`${url}/preload.js`);
    expect(preloadRes.status).toBe(200);
    expect(preloadRes.headers.get('content-type')).toContain('javascript');
  });
});

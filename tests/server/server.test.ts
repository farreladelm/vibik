import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createVibikServer } from '../../src/server/index.js';

const WCA_3X3_MOVE_RE = /^([RUFLDB][2']?)(?:\s+([RUFLDB][2']?))*$/;
const WCA_2X2_MOVE_RE = /^([RUF][2']?)(?:\s+([RUF][2']?))*$/;
const WCA_4X4_MOVE_RE = /^([RUFLDB]w?[2']?)(?:\s+([RUFLDB]w?[2']?))*$/;
const WCA_PYRAMINX_MOVE_RE = /^([ULRBulrb][']?)(?:\s+([ULRBulrb][']?))*$/;
const WCA_SKEWB_MOVE_RE = /^([ULRB][']?)(?:\s+([ULRB][']?))*$/;

const PUZZLE_TYPE_SPECS = [
  { puzzleType: '3x3', moveRegex: WCA_3X3_MOVE_RE, minMoves: 15 },
  { puzzleType: '2x2', moveRegex: WCA_2X2_MOVE_RE, minMoves: 4 },
  { puzzleType: '4x4', moveRegex: WCA_4X4_MOVE_RE, minMoves: 30 },
  { puzzleType: '3x3 OH', moveRegex: WCA_3X3_MOVE_RE, minMoves: 15 },
  { puzzleType: 'Pyraminx', moveRegex: WCA_PYRAMINX_MOVE_RE, minMoves: 6 },
  { puzzleType: 'Skewb', moveRegex: WCA_SKEWB_MOVE_RE, minMoves: 7 },
] as const;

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

  it('generates offline WCA-standard Scrambles for all 6 v1 Puzzle Types and rejects unsupported ones', async () => {
    const dataDir = makeTempDataDir();
    const server = createVibikServer({ dataDir, port: 0 });
    servers.push(server);
    const { url } = await server.start();

    for (const spec of PUZZLE_TYPE_SPECS) {
      const res = await fetch(`${url}/api/scramble`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ puzzleType: spec.puzzleType }),
      });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.puzzleType).toBe(spec.puzzleType);
      expect(body.scramble).toMatch(spec.moveRegex);
      expect(body.scramble.split(/\s+/).length).toBeGreaterThanOrEqual(spec.minMoves);
    }

    const invalidRes = await fetch(`${url}/api/scramble`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ puzzleType: 'Megaminx' }),
    });
    expect(invalidRes.status).toBe(400);
  });

  it('switches the active Puzzle Type, updates Scramble & Session, generates Next Scramble for it, and persists across restarts', async () => {
    const dataDir = makeTempDataDir();
    const server1 = createVibikServer({ dataDir, port: 0 });
    servers.push(server1);
    const { url: url1 } = await server1.start();

    const switchRes = await fetch(`${url1}/api/puzzle-type`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ puzzleType: 'Pyraminx' }),
    });
    expect(switchRes.status).toBe(200);
    const switched = await switchRes.json();
    expect(switched.activeSession).toMatchObject({
      puzzleType: 'Pyraminx',
      name: 'Pyraminx Default',
      isDefault: true,
    });
    expect(switched.currentScramble).toMatch(WCA_PYRAMINX_MOVE_RE);
    expect(switched.solves).toEqual([]);

    // Requesting Next Scramble without specifying puzzleType uses the active Pyraminx Puzzle Type
    const nextRes = await fetch(`${url1}/api/scramble`, { method: 'POST' });
    expect(nextRes.status).toBe(200);
    const nextBody = await nextRes.json();
    expect(nextBody.puzzleType).toBe('Pyraminx');
    expect(nextBody.scramble).toMatch(WCA_PYRAMINX_MOVE_RE);

    // Rejects invalid puzzleType on switch
    const badSwitch = await fetch(`${url1}/api/puzzle-type`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ puzzleType: 'Clock' }),
    });
    expect(badSwitch.status).toBe(400);

    await server1.close();
    servers.pop();

    const server2 = createVibikServer({ dataDir, port: 0 });
    servers.push(server2);
    const { url: url2 } = await server2.start();

    const restarted = await (await fetch(`${url2}/api/state`)).json();
    expect(restarted.activeSession).toMatchObject({
      puzzleType: 'Pyraminx',
      name: 'Pyraminx Default',
    });
    expect(restarted.currentScramble).toMatch(WCA_PYRAMINX_MOVE_RE);
  });
});

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createConversationServiceFromEnv,
  createVibikServer,
  type ConversationServiceClient,
  type ConversationSummary,
} from '../../src/server/index.js';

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

  it('serves initial state with one default Session per Puzzle Type, 3x3 active, empty Solves, and a WCA 3x3 Scramble', async () => {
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
    expect(body.sessions).toHaveLength(6);
    expect(body.sessions.map((s: { puzzleType: string }) => s.puzzleType)).toEqual([
      '3x3',
      '2x2',
      '4x4',
      '3x3 OH',
      'Pyraminx',
      'Skewb',
    ]);
    expect(body.sessions.every((s: { isDefault: boolean }) => s.isDefault)).toBe(true);
    expect(body.solves).toEqual([]);
    expect(body.currentScramble).toMatch(WCA_3X3_MOVE_RE);
    expect(body.currentScramble.split(/\s+/).length).toBeGreaterThanOrEqual(15);
  });

  it('upgrades an existing single-session store.json to seed missing Puzzle Type defaults without losing Solves', async () => {
    const dataDir = makeTempDataDir();
    writeFileSync(
      join(dataDir, 'store.json'),
      JSON.stringify({
        version: 1,
        activeSessionId: 'legacy-3x3',
        sessions: [
          {
            id: 'legacy-3x3',
            name: '3x3 Default',
            puzzleType: '3x3',
            isDefault: true,
            createdAt: '2026-12-01T00:00:00.000Z',
          },
        ],
        solves: [
          {
            id: 'legacy-solve-1',
            sessionId: 'legacy-3x3',
            puzzleType: '3x3',
            scramble: "R U R' U'",
            durationMs: 11220,
            penalty: 'none',
            createdAt: '2026-12-01T00:01:00.000Z',
          },
        ],
      }),
      'utf8',
    );

    const server = createVibikServer({ dataDir, port: 0 });
    servers.push(server);
    const { url } = await server.start();

    const body = await (await fetch(`${url}/api/state`)).json();
    expect(body.activeSession.id).toBe('legacy-3x3');
    expect(body.sessions).toHaveLength(6);
    expect(body.sessions.map((s: { puzzleType: string }) => s.puzzleType)).toEqual(
      expect.arrayContaining(['3x3', '2x2', '4x4', '3x3 OH', 'Pyraminx', 'Skewb']),
    );
    expect(body.solves).toHaveLength(1);
    expect(body.solves[0].id).toBe('legacy-solve-1');
    expect(body.settings).toEqual({
      showMode: 'auto',
      autoShowDelayMs: 2000,
      postSolveDelayMs: 2500,
      autoHideWhenIdle: true,
      inspectionEnabled: false,
    });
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

  it('supports creating, activating, renaming, and persisting Sessions with Puzzle Type-matched Scrambles', async () => {
    const dataDir = makeTempDataDir();
    const server1 = createVibikServer({ dataDir, port: 0 });
    servers.push(server1);
    const { url: url1 } = await server1.start();

    const initial = await (await fetch(`${url1}/api/state`)).json();
    const twoByTwoDefault = initial.sessions.find(
      (s: { puzzleType: string }) => s.puzzleType === '2x2',
    );
    expect(twoByTwoDefault).toBeDefined();

    // Record a 3x3 solve in initial session
    await fetch(`${url1}/api/solves`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scramble: initial.currentScramble, durationMs: 9500 }),
    });

    // Create a new named 2x2 Session
    const createRes = await fetch(`${url1}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '2x2 CLL Practice', puzzleType: '2x2' }),
    });
    expect(createRes.status).toBe(201);
    const createdBody = await createRes.json();
    expect(createdBody.session).toMatchObject({
      name: '2x2 CLL Practice',
      puzzleType: '2x2',
      isDefault: false,
    });
    expect(createdBody.sessions).toHaveLength(7);

    // Activate the new 2x2 Session -> Scramble switches to 2x2 notation and Solves list is isolated
    const activateRes = await fetch(`${url1}/api/sessions/${createdBody.session.id}/activate`, {
      method: 'POST',
    });
    expect(activateRes.status).toBe(200);
    const activated = await activateRes.json();
    expect(activated.activeSession.id).toBe(createdBody.session.id);
    expect(activated.solves).toEqual([]);
    expect(activated.currentScramble).toMatch(/^([RUF][2']?)(?:\s+([RUF][2']?))*$/);
    expect(activated.currentScramble.split(/\s+/).length).toBeLessThanOrEqual(15);

    // Rename the Session
    const renameRes = await fetch(`${url1}/api/sessions/${createdBody.session.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '2x2 EG-1' }),
    });
    expect(renameRes.status).toBe(200);
    const renamed = await renameRes.json();
    expect(renamed.session.name).toBe('2x2 EG-1');

    // Restart server and verify active Session and name persisted
    await server1.close();
    servers.pop();

    const server2 = createVibikServer({ dataDir, port: 0 });
    servers.push(server2);
    const { url: url2 } = await server2.start();

    const restarted = await (await fetch(`${url2}/api/state`)).json();
    expect(restarted.activeSession).toMatchObject({
      id: createdBody.session.id,
      name: '2x2 EG-1',
      puzzleType: '2x2',
    });
    expect(restarted.sessions).toHaveLength(7);
  });

  it('deletes a non-sole Session, switches active Session if needed, and never leaves a Puzzle Type without a Session', async () => {
    const dataDir = makeTempDataDir();
    const server = createVibikServer({ dataDir, port: 0 });
    servers.push(server);
    const { url } = await server.start();

    const initial = await (await fetch(`${url}/api/state`)).json();
    const default3x3 = initial.activeSession;

    // Cannot delete the only 3x3 Session
    const refusedRes = await fetch(`${url}/api/sessions/${default3x3.id}`, {
      method: 'DELETE',
    });
    expect(refusedRes.status).toBe(409);

    // Create and activate a second 3x3 Session
    const created = await (
      await fetch(`${url}/api/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: '3x3 OH Alt', puzzleType: '3x3', activate: true }),
      })
    ).json();
    expect(created.activeSession.id).toBe(created.session.id);

    // Record a solve in the new session
    await fetch(`${url}/api/solves`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scramble: created.currentScramble, durationMs: 14100 }),
    });

    // Delete the active second 3x3 Session -> active switches back to remaining 3x3 Session
    const deleteRes = await fetch(`${url}/api/sessions/${created.session.id}`, {
      method: 'DELETE',
    });
    expect(deleteRes.status).toBe(200);
    const afterDelete = await deleteRes.json();
    expect(afterDelete.activeSession.id).toBe(default3x3.id);
    expect(afterDelete.sessions).toHaveLength(6);
    expect(afterDelete.solves).toEqual([]);

    // Still cannot delete the last remaining 3x3 Session
    const stillRefused = await fetch(`${url}/api/sessions/${default3x3.id}`, {
      method: 'DELETE',
    });
    expect(stillRefused.status).toBe(409);
  });

  it('updates Solve penalties (+2, DNF, none) preserving raw durationMs, deletes Solves, and persists across restarts', async () => {
    const dataDir = makeTempDataDir();
    const server1 = createVibikServer({ dataDir, port: 0 });
    servers.push(server1);
    const { url: url1 } = await server1.start();

    const state = await (await fetch(`${url1}/api/state`)).json();
    const s1 = (
      await (
        await fetch(`${url1}/api/solves`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scramble: state.currentScramble, durationMs: 10500 }),
        })
      ).json()
    ).solve;
    const s2 = (
      await (
        await fetch(`${url1}/api/solves`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scramble: state.currentScramble, durationMs: 11200 }),
        })
      ).json()
    ).solve;

    // Apply +2 to s1 -> raw durationMs stays 10500
    const plus2Res = await fetch(`${url1}/api/solves/${s1.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ penalty: '+2' }),
    });
    expect(plus2Res.status).toBe(200);
    const plus2Body = await plus2Res.json();
    expect(plus2Body.solve).toMatchObject({
      id: s1.id,
      durationMs: 10500,
      penalty: '+2',
    });

    // Change s1 to DNF, then back to none
    const dnfRes = await fetch(`${url1}/api/solves/${s1.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ penalty: 'DNF' }),
    });
    expect(dnfRes.status).toBe(200);
    expect((await dnfRes.json()).solve.penalty).toBe('DNF');

    // Invalid penalty returns 400; missing solve returns 404
    const badPenaltyRes = await fetch(`${url1}/api/solves/${s1.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ penalty: '+4' }),
    });
    expect(badPenaltyRes.status).toBe(400);

    const missingPatchRes = await fetch(`${url1}/api/solves/nonexistent-id`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ penalty: '+2' }),
    });
    expect(missingPatchRes.status).toBe(404);

    // Delete s2
    const delRes = await fetch(`${url1}/api/solves/${s2.id}`, { method: 'DELETE' });
    expect(delRes.status).toBe(200);
    const delBody = await delRes.json();
    expect(delBody.deletedId).toBe(s2.id);
    expect(delBody.solves.map((s: { id: string }) => s.id)).toEqual([s1.id]);

    const missingDelRes = await fetch(`${url1}/api/solves/${s2.id}`, { method: 'DELETE' });
    expect(missingDelRes.status).toBe(404);

    // Restart and verify persisted penalty & deletion
    await server1.close();
    servers.pop();

    const server2 = createVibikServer({ dataDir, port: 0 });
    servers.push(server2);
    const { url: url2 } = await server2.start();

    const restarted = await (await fetch(`${url2}/api/state`)).json();
    expect(restarted.solves).toHaveLength(1);
    expect(restarted.solves[0]).toMatchObject({
      id: s1.id,
      durationMs: 10500,
      penalty: 'DNF',
    });
  });

  it('computes WCA Best, Ao5, and Ao12 with +2 ordering and 1-DNF vs 2-DNF rules', async () => {
    const dataDir = makeTempDataDir();
    const server = createVibikServer({ dataDir, port: 0 });
    servers.push(server);
    const { url } = await server.start();

    const state = await (await fetch(`${url}/api/state`)).json();
    expect(state.stats).toEqual({
      count: 0,
      best: { kind: 'empty' },
      ao5: { kind: 'empty' },
      ao12: { kind: 'empty' },
    });

    const record = async (durationMs: number, penalty: 'none' | '+2' | 'DNF' = 'none') => {
      const res = await fetch(`${url}/api/solves`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scramble: state.currentScramble, durationMs, penalty }),
      });
      return res.json();
    };

    // 4 solves: Ao5 and Ao12 remain empty
    await record(14000);
    await record(13000);
    await record(11000);
    const fourState = await (await fetch(`${url}/api/state`)).json();
    expect(fourState.stats.best).toEqual({ kind: 'time', ms: 11000 });
    expect(fourState.stats.ao5).toEqual({ kind: 'empty' });
    expect(fourState.stats.ao12).toEqual({ kind: 'empty' });

    // 5th solve has +2 on 10000 -> effective 12000 (slower than 11000)
    // Last 5 effective: [14000, 13000, 11000, 12000] + wait: add 9000 as 5th
    await record(10000, '+2'); // effective 12000
    await record(9000); // now 5th solve? Wait: 3 + 2 = 5 solves: [14000, 13000, 11000, 12000, 9000]
    const fiveState = await (await fetch(`${url}/api/state`)).json();
    // Sorted: [9000, 11000, 12000, 13000, 14000] -> drop 9000 & 14000 -> mean(11000, 12000, 13000) = 12000
    expect(fiveState.stats.best).toEqual({ kind: 'time', ms: 9000 });
    expect(fiveState.stats.ao5).toEqual({ kind: 'time', ms: 12000 });
    expect(fiveState.stats.ao12).toEqual({ kind: 'empty' });

    // Add 1 DNF as 6th solve -> last 5 are [13000, 11000, 12000, 9000, DNF]
    // Sorted: [9000, 11000, 12000, 13000, DNF] -> drop 9000 & DNF -> mean(11000, 12000, 13000) = 12000
    const sixth = await record(8000, 'DNF');
    const sixState = await (await fetch(`${url}/api/state`)).json();
    expect(sixState.stats.best).toEqual({ kind: 'time', ms: 9000 });
    expect(sixState.stats.ao5).toEqual({ kind: 'time', ms: 12000 });

    // Add 2nd DNF as 7th solve -> last 5 now contain 2 DNFs -> Ao5 is DNF
    await record(8500, 'DNF');
    const sevenState = await (await fetch(`${url}/api/state`)).json();
    expect(sevenState.stats.ao5).toEqual({ kind: 'dnf' });

    // Switch to 2x2 session and test Ao12 with 1 DNF vs 2 DNFs and +2 ordering
    const twoByTwo = sevenState.sessions.find((s: { puzzleType: string }) => s.puzzleType === '2x2');
    await fetch(`${url}/api/sessions/${twoByTwo.id}/activate`, { method: 'POST' });

    const twelveInputs: Array<[number, 'none' | '+2' | 'DNF']> = [
      [8000, 'DNF'],
      [9000, 'none'],
      [10000, 'none'],
      [11000, 'none'],
      [11000, 'none'],
      [12000, 'none'],
      [12000, 'none'],
      [12000, 'none'],
      [12000, 'none'],
      [12000, 'none'],
      [13000, 'none'],
      [11500, '+2'], // effective 13500
    ];
    let secondSolveId = '';
    for (let i = 0; i < 11; i++) {
      const res = await record(twelveInputs[i][0], twelveInputs[i][1]);
      if (i === 1) secondSolveId = res.solve.id;
    }
    const elevenState = await (await fetch(`${url}/api/state`)).json();
    expect(elevenState.stats.ao12).toEqual({ kind: 'empty' });

    await record(twelveInputs[11][0], twelveInputs[11][1]);
    const twelveState = await (await fetch(`${url}/api/state`)).json();
    // Drop best (9000) and worst (DNF), remaining 10 sum = 118500 -> mean = 11850
    expect(twelveState.stats.best).toEqual({ kind: 'time', ms: 9000 });
    expect(twelveState.stats.ao12).toEqual({ kind: 'time', ms: 11850 });

    // Patch second solve to DNF -> now 2 DNFs in last 12 -> Ao12 is DNF
    await fetch(`${url}/api/solves/${secondSolveId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ penalty: 'DNF' }),
    });
    const twoDnfTwelveState = await (await fetch(`${url}/api/state`)).json();
    expect(twoDnfTwelveState.stats.ao12).toEqual({ kind: 'dnf' });

    expect(sixth.solve.penalty).toBe('DNF');
  });

  it('transitions AgentRunState to Busy on PreInvocation and back to Idle on Stop with fullyIdle: true', async () => {
    const dataDir = makeTempDataDir();
    const server = createVibikServer({ dataDir, port: 0, conversationService: null });
    servers.push(server);
    const { url } = await server.start();

    const initial = await (await fetch(`${url}/api/state`)).json();
    expect(initial.agentRunState).toBe('Idle');

    const preRes = await fetch(`${url}/api/hooks/agent-event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: 'conv-1',
        hookEventName: 'PreInvocation',
      }),
    });
    expect(preRes.status).toBe(200);
    const preBody = await preRes.json();
    expect(preBody.agentRunState).toBe('Busy');

    const busyState = await (await fetch(`${url}/api/state`)).json();
    expect(busyState.agentRunState).toBe('Busy');

    const stopRes = await fetch(`${url}/api/hooks/agent-event`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversationId: 'conv-1',
        hookEventName: 'Stop',
        fullyIdle: true,
      }),
    });
    expect(stopRes.status).toBe(200);
    const stopBody = await stopRes.json();
    expect(stopBody.agentRunState).toBe('Idle');

    const idleState = await (await fetch(`${url}/api/state`)).json();
    expect(idleState.agentRunState).toBe('Idle');
  });

  it('ignores Stop with fullyIdle: false and ignores unrelated conversationIds while Busy', async () => {
    const dataDir = makeTempDataDir();
    const server = createVibikServer({ dataDir, port: 0, conversationService: null });
    servers.push(server);
    const { url } = await server.start();

    const postHook = async (payload: Record<string, unknown>) => {
      const res = await fetch(`${url}/api/hooks/agent-event`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      return res.json();
    };

    // Start conv-main
    expect(await postHook({ conversationId: 'conv-main', hookEventName: 'PreInvocation' })).toMatchObject({
      agentRunState: 'Busy',
      trackedConversationId: 'conv-main',
    });

    // Subagent finishes mid-turn (fullyIdle: false) -> remains Busy
    expect(
      await postHook({ conversationId: 'conv-main', hookEventName: 'Stop', fullyIdle: false }),
    ).toMatchObject({
      agentRunState: 'Busy',
      trackedConversationId: 'conv-main',
    });

    // Unrelated conversation starts and stops while conv-main is Busy -> ignored
    expect(await postHook({ conversationId: 'conv-other', hookEventName: 'PreInvocation' })).toMatchObject({
      agentRunState: 'Busy',
      trackedConversationId: 'conv-main',
    });
    expect(
      await postHook({ conversationId: 'conv-other', hookEventName: 'Stop', fullyIdle: true }),
    ).toMatchObject({
      agentRunState: 'Busy',
      trackedConversationId: 'conv-main',
    });

    // Tracked conversation finishes with fullyIdle: true -> Idle
    expect(
      await postHook({ conversationId: 'conv-main', hookEventName: 'Stop', fullyIdle: true }),
    ).toMatchObject({
      agentRunState: 'Idle',
    });

    // Once Idle, a new conversation can take over tracking
    expect(await postHook({ conversationId: 'conv-other', hookEventName: 'PreInvocation' })).toMatchObject({
      agentRunState: 'Busy',
      trackedConversationId: 'conv-other',
    });
    expect(
      await postHook({ conversationId: 'conv-other', hookEventName: 'Stop', fullyIdle: true }),
    ).toMatchObject({
      agentRunState: 'Idle',
    });
  });

  it('reconciles AgentRunState via ConversationService fallback on start, periodic tick, and query', async () => {
    const dataDir = makeTempDataDir();
    let conversations: ConversationSummary[] = [
      { id: 'conv-midrun', runState: 'RUN_STATE_RUNNING' },
    ];
    let currentTime = 1_000;
    let scheduledTick: (() => void) | null = null;

    const conversationService: ConversationServiceClient = {
      async listConversations() {
        return conversations;
      },
      async getConversation(conversationId) {
        return conversations.find((c) => c.id === conversationId) ?? null;
      },
    };

    const server = createVibikServer({
      dataDir,
      port: 0,
      conversationService,
      reconcileIntervalMs: 3000,
      now: () => currentTime,
      scheduler: {
        setInterval(fn) {
          scheduledTick = fn;
          return 1;
        },
        clearInterval() {
          scheduledTick = null;
        },
      },
    });
    servers.push(server);
    const { url } = await server.start();

    // Discovered mid-run on startup
    const startupState = await (await fetch(`${url}/api/state`)).json();
    expect(startupState.agentRunState).toBe('Busy');

    // User cancels -> LS reports RUN_STATE_CANCELLING while Stop hook was missed
    conversations = [{ id: 'conv-midrun', runState: 'RUN_STATE_CANCELLING' }];
    expect(scheduledTick).not.toBeNull();
    scheduledTick!();
    // Wait for async reconcile invoked by scheduledTick
    await new Promise((r) => setTimeout(r, 10));

    const afterCancel = await (await fetch(`${url}/api/state`)).json();
    expect(afterCancel.agentRunState).toBe('Idle');

    // Missed PreInvocation for a new conversation -> converged when queried
    conversations = [
      { id: 'conv-midrun', runState: 'RUN_STATE_IDLE' },
      { id: 'conv-new', runState: 'RUN_STATE_RUNNING' },
    ];
    const afterMissedPre = await (await fetch(`${url}/api/state`)).json();
    expect(afterMissedPre.agentRunState).toBe('Busy');

    // Hook arrives while RUN_STATE_RUNNING, then transitions to RUN_STATE_IDLE
    conversations = [{ id: 'conv-new', runState: 'RUN_STATE_IDLE' }];
    currentTime += 5000;
    const afterIdleQuery = await (await fetch(`${url}/api/state`)).json();
    expect(afterIdleQuery.agentRunState).toBe('Idle');
  });

  it('calls Antigravity ConversationService over Connect HTTP+JSON with protocol and CSRF headers', async () => {
    const receivedHeaders: Array<{ path: string; protocol?: string; csrf?: string }> = [];
    let currentRunState = 'RUN_STATE_RUNNING';

    const lsServer = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      receivedHeaders.push({
        path: req.url ?? '',
        protocol: req.headers['connect-protocol-version'] as string | undefined,
        csrf: req.headers['x-antigravity-csrf-token'] as string | undefined,
      });

      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.url === '/product.v1.ConversationService/ListConversations') {
        res.end(
          JSON.stringify({
            conversations: [{ id: 'conv-ls-1', state: { runState: currentRunState } }],
          }),
        );
        return;
      }
      if (req.url === '/product.v1.ConversationService/GetConversation') {
        res.end(
          JSON.stringify({
            id: body.conversationId,
            state: {
              runState: currentRunState,
            },
          }),
        );
        return;
      }
      res.end('{}');
    });

    await new Promise<void>((resolve) => lsServer.listen(0, '127.0.0.1', resolve));
    const lsAddr = lsServer.address();
    if (!lsAddr || typeof lsAddr === 'string') throw new Error('Invalid LS address');
    servers.push({
      close: () =>
        new Promise<void>((resolve) => {
          lsServer.closeAllConnections?.();
          lsServer.close(() => resolve());
        }),
    });

    const dataDir = makeTempDataDir();
    const conversationService = createConversationServiceFromEnv({
      ANTIGRAVITY_LS_ADDRESS: `127.0.0.1:${lsAddr.port}`,
      ANTIGRAVITY_CSRF_TOKEN: 'secret-csrf-token',
    });
    expect(conversationService).not.toBeNull();

    const server = createVibikServer({
      dataDir,
      port: 0,
      conversationService,
      reconcileIntervalMs: 0,
    });
    servers.push(server);
    const { url } = await server.start();

    const state1 = await (await fetch(`${url}/api/state`)).json();
    expect(state1.agentRunState).toBe('Busy');

    currentRunState = 'RUN_STATE_IDLE';
    const state2 = await (await fetch(`${url}/api/state`)).json();
    expect(state2.agentRunState).toBe('Idle');

    expect(receivedHeaders).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: '/product.v1.ConversationService/ListConversations',
          protocol: '1',
          csrf: 'secret-csrf-token',
        }),
        expect.objectContaining({
          path: '/product.v1.ConversationService/GetConversation',
          protocol: '1',
          csrf: 'secret-csrf-token',
        }),
      ]),
    );
  });

  it('streams AgentRunState transitions over SSE at /api/events with CORS headers and exposes eventsUrl in /api/state', async () => {
    const dataDir = makeTempDataDir();
    let conversations: ConversationSummary[] = [];
    let scheduledTick: (() => void) | null = null;

    const server = createVibikServer({
      dataDir,
      port: 0,
      conversationService: {
        async listConversations() {
          return conversations;
        },
        async getConversation(id) {
          return conversations.find((c) => c.id === id) ?? null;
        },
      },
      reconcileIntervalMs: 3000,
      scheduler: {
        setInterval(fn) {
          scheduledTick = fn;
          return 1;
        },
        clearInterval() {
          scheduledTick = null;
        },
      },
    });
    servers.push(server);
    const { url } = await server.start();

    const stateRes = await (await fetch(`${url}/api/state`)).json();
    expect(stateRes.eventsUrl).toBe(`${url}/api/events`);

    const controller = new AbortController();
    const sseRes = await fetch(stateRes.eventsUrl, { signal: controller.signal });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream');
    expect(sseRes.headers.get('access-control-allow-origin')).toBe('*');

    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const events: Array<{ event: string; data: { agentRunState: string } }> = [];

    const readUntilCount = async (targetCount: number) => {
      const deadline = Date.now() + 2000;
      while (events.length < targetCount && Date.now() < deadline) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';
        for (const frame of frames) {
          const lines = frame.split('\n');
          const eventLine = lines.find((l) => l.startsWith('event:'));
          const dataLine = lines.find((l) => l.startsWith('data:'));
          if (eventLine && dataLine) {
            events.push({
              event: eventLine.slice(6).trim(),
              data: JSON.parse(dataLine.slice(5).trim()),
            });
          }
        }
      }
    };

    try {
      await readUntilCount(1);
      expect(events[0]).toMatchObject({
        event: 'agent-state',
        data: { agentRunState: 'Idle' },
      });

      // Hook transition -> Busy
      conversations = [{ id: 'conv-sse', runState: 'RUN_STATE_RUNNING' }];
      await fetch(`${url}/api/hooks/agent-event`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: 'conv-sse', hookEventName: 'PreInvocation' }),
      });

      await readUntilCount(2);
      expect(events[1]).toMatchObject({
        event: 'agent-state',
        data: { agentRunState: 'Busy' },
      });

      // Fallback reconcile -> Idle
      conversations = [{ id: 'conv-sse', runState: 'RUN_STATE_IDLE' }];
      scheduledTick!();

      await readUntilCount(3);
      expect(events[2]).toMatchObject({
        event: 'agent-state',
        data: { agentRunState: 'Idle' },
      });
    } finally {
      controller.abort();
      reader.releaseLock();
    }
  });

  it('forwards hook events via scripts/vibik-hook.mjs using PLUGIN_DATA/runtime.json and fails open when unreachable or slow', async () => {
    const repoRoot = resolve(import.meta.dirname, '..', '..');
    const hooksConfig = JSON.parse(readFileSync(join(repoRoot, 'hooks.json'), 'utf8'));
    expect(hooksConfig.PreInvocation).toEqual([
      expect.objectContaining({
        type: 'command',
        command: 'node ./scripts/vibik-hook.mjs',
      }),
    ]);
    expect(hooksConfig.Stop).toEqual([
      expect.objectContaining({
        type: 'command',
        command: 'node ./scripts/vibik-hook.mjs',
      }),
    ]);

    const runHook = (stdinText: string, envOverrides: Record<string, string | undefined>) =>
      new Promise<{ code: number | null; stdout: string; durationMs: number }>((resolvePromise) => {
        const start = Date.now();
        const child = spawn(process.execPath, [join(repoRoot, 'scripts', 'vibik-hook.mjs')], {
          cwd: repoRoot,
          env: { ...process.env, ...envOverrides },
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        let stdout = '';
        child.stdout.on('data', (chunk) => {
          stdout += chunk.toString();
        });
        child.on('close', (code) => {
          resolvePromise({ code, stdout: stdout.trim(), durationMs: Date.now() - start });
        });
        child.stdin.end(stdinText);
      });

    const dataDir = makeTempDataDir();
    const server = createVibikServer({ dataDir, port: 0, conversationService: null });
    servers.push(server);
    const { url } = await server.start();

    // PreInvocation via PLUGIN_DATA/runtime.json
    const preOut = await runHook(
      JSON.stringify({ conversationId: 'conv-hook-1', hookEventName: 'PreInvocation' }),
      { PLUGIN_DATA: dataDir, VIBIK_SIDECAR_URL: undefined },
    );
    expect(preOut.code).toBe(0);
    expect(preOut.stdout).toBe('{}');
    expect((await (await fetch(`${url}/api/state`)).json()).agentRunState).toBe('Busy');

    // Stop with fullyIdle: true
    const stopOut = await runHook(
      JSON.stringify({ conversationId: 'conv-hook-1', hookEventName: 'Stop', fullyIdle: true }),
      { PLUGIN_DATA: dataDir, VIBIK_SIDECAR_URL: undefined },
    );
    expect(stopOut.code).toBe(0);
    expect(stopOut.stdout).toBe('{}');
    expect((await (await fetch(`${url}/api/state`)).json()).agentRunState).toBe('Idle');

    // Slow hanging sidecar -> aborts in < 500 ms and prints {} with exit 0
    const slowServer = http.createServer((_req, _res) => {
      // Intentionally never respond
    });
    await new Promise<void>((r) => slowServer.listen(0, '127.0.0.1', r));
    const slowAddr = slowServer.address();
    if (!slowAddr || typeof slowAddr === 'string') throw new Error('Invalid slow server address');
    servers.push({
      close: () =>
        new Promise<void>((r) => {
          slowServer.closeAllConnections?.();
          slowServer.close(() => r());
        }),
    });

    const slowOut = await runHook(
      JSON.stringify({ conversationId: 'conv-slow', hookEventName: 'PreInvocation' }),
      { PLUGIN_DATA: undefined, VIBIK_SIDECAR_URL: `http://127.0.0.1:${slowAddr.port}` },
    );
    expect(slowOut.code).toBe(0);
    expect(slowOut.stdout).toBe('{}');
    expect(slowOut.durationMs).toBeLessThan(1500);

    // Invalid stdin + missing runtime.json -> still exits 0 with {}
    const emptyDir = makeTempDataDir();
    const invalidOut = await runHook('{not-valid-json', {
      PLUGIN_DATA: emptyDir,
      ANTIGRAVITY_EXECUTABLE_DATA_DIR: undefined,
      VIBIK_SIDECAR_URL: undefined,
    });
    expect(invalidOut.code).toBe(0);
    expect(invalidOut.stdout).toBe('{}');
  });

  it('serves default settings, validates and applies partial updates via PATCH /api/settings, and persists across restarts', async () => {
    const dataDir = makeTempDataDir();
    const server1 = createVibikServer({ dataDir, port: 0 });
    servers.push(server1);
    const { url: url1 } = await server1.start();

    const initial = await (await fetch(`${url1}/api/state`)).json();
    expect(initial.settings).toEqual({
      showMode: 'auto',
      autoShowDelayMs: 2000,
      postSolveDelayMs: 2500,
      autoHideWhenIdle: true,
      inspectionEnabled: false,
    });

    // Partial update: manual showMode, 0ms postSolveDelayMs, inspectionEnabled true
    const patch1 = await fetch(`${url1}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        showMode: 'manual',
        postSolveDelayMs: 0,
        inspectionEnabled: true,
      }),
    });
    expect(patch1.status).toBe(200);
    const patchedBody1 = await patch1.json();
    expect(patchedBody1.settings).toEqual({
      showMode: 'manual',
      autoShowDelayMs: 2000,
      postSolveDelayMs: 0,
      autoHideWhenIdle: true,
      inspectionEnabled: true,
    });

    // Rejects invalid bounds and types with 400 without corrupting persisted settings
    const invalidPayloads = [
      { showMode: 'always' },
      { autoShowDelayMs: -1 },
      { autoShowDelayMs: 120000 },
      { postSolveDelayMs: 'fast' },
      { postSolveDelayMs: -500 },
      { autoHideWhenIdle: 'yes' },
      { inspectionEnabled: 1 },
    ];
    for (const payload of invalidPayloads) {
      const badRes = await fetch(`${url1}/api/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      expect(badRes.status).toBe(400);
    }

    // Restart server and verify settings persisted in store.json
    await server1.close();
    servers.pop();

    const server2 = createVibikServer({ dataDir, port: 0 });
    servers.push(server2);
    const { url: url2 } = await server2.start();

    const restarted = await (await fetch(`${url2}/api/state`)).json();
    expect(restarted.settings).toEqual({
      showMode: 'manual',
      autoShowDelayMs: 2000,
      postSolveDelayMs: 0,
      autoHideWhenIdle: true,
      inspectionEnabled: true,
    });
  });

  it('prioritizes GET /api/state?conversationId=... via GetConversation before falling back to ListConversations', async () => {
    const dataDir = makeTempDataDir();
    const calls: string[] = [];
    let paneConversation: ConversationSummary | null = {
      id: 'conv-pane',
      runState: 'RUN_STATE_IDLE',
    };
    const otherConversations: ConversationSummary[] = [
      { id: 'conv-other', runState: 'RUN_STATE_IDLE' },
    ];

    const conversationService: ConversationServiceClient = {
      async getConversation(conversationId) {
        calls.push(`get:${conversationId}`);
        if (conversationId === 'conv-pane') return paneConversation;
        return otherConversations.find((c) => c.id === conversationId) ?? null;
      },
      async listConversations() {
        calls.push('list');
        return paneConversation ? [...otherConversations, paneConversation] : otherConversations;
      },
    };

    const server = createVibikServer({
      dataDir,
      port: 0,
      conversationService,
      reconcileIntervalMs: 0,
    });
    servers.push(server);
    const { url } = await server.start();

    // When conv-pane is Idle and conv-other is Running, GetConversation(conv-pane) runs first, then falls back to ListConversations
    otherConversations[0] = { id: 'conv-other', runState: 'RUN_STATE_RUNNING' };
    calls.length = 0;
    const fallbackRes = await (await fetch(`${url}/api/state?conversationId=conv-pane`)).json();
    expect(calls[0]).toBe('get:conv-pane');
    expect(calls).toContain('list');
    expect(fallbackRes.agentRunState).toBe('Busy');

    // When conv-pane is Running, GetConversation(conv-pane) resolves immediately without calling ListConversations
    paneConversation = { id: 'conv-pane', runState: 'RUN_STATE_RUNNING' };
    calls.length = 0;
    const busyRes = await (await fetch(`${url}/api/state?conversationId=conv-pane`)).json();
    expect(busyRes.agentRunState).toBe('Busy');
    expect(calls).toEqual(['get:conv-pane']);
  });

  it('falls back to <plugin-root>/.vibik-data/runtime.json in scripts/vibik-hook.mjs when PLUGIN_DATA and ANTIGRAVITY_EXECUTABLE_DATA_DIR are unset', async () => {
    const repoRoot = resolve(import.meta.dirname, '..', '..');
    const pluginRoot = makeTempDataDir();
    const fallbackDataDir = join(pluginRoot, '.vibik-data');
    mkdirSync(join(pluginRoot, 'scripts'), { recursive: true });
    mkdirSync(fallbackDataDir, { recursive: true });
    writeFileSync(
      join(pluginRoot, 'scripts', 'vibik-hook.mjs'),
      readFileSync(join(repoRoot, 'scripts', 'vibik-hook.mjs'), 'utf8'),
      'utf8',
    );

    const server = createVibikServer({ dataDir: fallbackDataDir, port: 0 });
    servers.push(server);
    const { url } = await server.start();

    const env = { ...process.env };
    delete env.PLUGIN_DATA;
    delete env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
    delete env.VIBIK_SIDECAR_URL;

    const hookResult = await new Promise<{ code: number | null; stdout: string }>((resolvePromise) => {
      const child = spawn(process.execPath, [join(pluginRoot, 'scripts', 'vibik-hook.mjs')], {
        cwd: pluginRoot,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      let stdout = '';
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString();
      });
      child.on('close', (code) => {
        resolvePromise({ code, stdout: stdout.trim() });
      });
      child.stdin.end(
        JSON.stringify({ conversationId: 'conv-fallback', hookEventName: 'PreInvocation' }),
      );
    });

    expect(hookResult.code).toBe(0);
    expect(hookResult.stdout).toBe('{}');
    expect((await (await fetch(`${url}/api/state`)).json()).agentRunState).toBe('Busy');
  });

  it('forwards /api/state query string parameters in sidecars/vibik/main.mjs and rejects malformed JSON bodies with 400', async () => {
    // @ts-expect-error ESM sidecar entrypoint has no .d.ts declaration
    const { resolveForwardPath } = (await import('../../sidecars/vibik/main.mjs')) as {
      resolveForwardPath: (
        fallbackPath: string,
        req?: Record<string, unknown>,
        data?: Record<string, unknown>,
        forwardQuery?: boolean,
      ) => string;
    };

    expect(
      resolveForwardPath('/api/state', { url: '/api/state?conversationId=conv-1' }, undefined, true),
    ).toBe('/api/state?conversationId=conv-1');
    expect(
      resolveForwardPath(
        '/api/state',
        { path: '/api/state', query: { conversationId: 'conv-2' } },
        undefined,
        true,
      ),
    ).toBe('/api/state?conversationId=conv-2');
    expect(
      resolveForwardPath('/api/state', { path: '/api/state' }, { conversationId: 'conv/3' }, true),
    ).toBe('/api/state?conversationId=conv%2F3');
    expect(resolveForwardPath('/api/state', undefined, {}, true)).toBe('/api/state');

    const dataDir = makeTempDataDir();
    const server = createVibikServer({ dataDir, port: 0 });
    servers.push(server);
    const { url } = await server.start();

    const badJson = await fetch(`${url}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    expect(badJson.status).toBe(400);
    expect(await badJson.json()).toEqual({ error: 'Invalid JSON body' });
  });
});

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

  it('transitions AgentRunState to Busy on PreInvocation and back to Idle on Stop with fullyIdle: true', async () => {
    const dataDir = makeTempDataDir();
    const server = createVibikServer({ dataDir, port: 0 });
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
    const server = createVibikServer({ dataDir, port: 0 });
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
            conversations: [{ conversationId: 'conv-ls-1', runState: currentRunState }],
          }),
        );
        return;
      }
      if (req.url === '/product.v1.ConversationService/GetConversation') {
        res.end(
          JSON.stringify({
            conversation: {
              conversationId: body.conversationId,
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
    const server = createVibikServer({ dataDir, port: 0 });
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
});

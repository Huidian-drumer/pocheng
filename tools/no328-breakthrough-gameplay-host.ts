import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { BreakthroughRuntime } from '../src/game/breakthrough/BreakthroughRuntime';
import {
  BREAKTHROUGH_BUNDLE_ID,
  BREAKTHROUGH_RULES_BUILD_HASH,
  BREAKTHROUGH_RULES_BUILD_ID,
} from '../src/game/breakthrough/BreakthroughBuildIdentity';
import type {
  BreakthroughDeploymentZoneId,
  BreakthroughStructureId,
} from '../src/game/breakthrough/types';
import type { GameplayRole, Point } from '../src/game/g1/types';

const HOST = '127.0.0.1';
const DEFAULT_PORT = 4_320;
const FIXED_STEP_MS = 50;
const MAX_CATCH_UP_STEPS = 5;
const MAX_BODY_BYTES = 64 * 1_024;
const ROLES = new Set<GameplayRole>(['infantry', 'spearman', 'archer', 'shield']);
const ZONES = new Set<BreakthroughDeploymentZoneId>(['DEPLOY_MAIN', 'DEPLOY_FLANK']);
const STRUCTURES = new Set<BreakthroughStructureId>(['TOWER_01', 'CORE_01']);

const port = parsePort(process.env.BREAKTHROUGH_BRIDGE_PORT);
const runtime = new BreakthroughRuntime();
const runtimeIdentity = readRuntimeIdentity();
const bundleHash = sha256File(fileURLToPath(import.meta.url));
const identityHandshake = validateExpectedIdentity({ ...runtimeIdentity, bundleHash });
let previousWallClock = performance.now();
let accumulatedMs = 0;
// Health probing happens while the native Player window and strict identity
// handshake are still starting.  Advancing PREPARATION during that bootstrap
// stole roughly half of the configured 15 seconds before the player could see
// or operate the HUD.  The fixed-step clock is therefore armed by the first
// authoritative client request other than /health, normally the Player's first
// /snapshot after the bridge has declared itself ready.
let simulationClockActive = false;

const simulationTimer = setInterval(() => {
  const now = performance.now();
  if (!simulationClockActive) {
    previousWallClock = now;
    accumulatedMs = 0;
    return;
  }
  accumulatedMs += Math.min(250, Math.max(0, now - previousWallClock));
  previousWallClock = now;
  let steps = 0;
  while (accumulatedMs + Number.EPSILON >= FIXED_STEP_MS && steps < MAX_CATCH_UP_STEPS) {
    runtime.step();
    accumulatedMs -= FIXED_STEP_MS;
    steps += 1;
  }
  if (steps === MAX_CATCH_UP_STEPS) accumulatedMs = Math.min(accumulatedMs, FIXED_STEP_MS);
}, 10);

const server = createServer(async (request, response) => {
  try {
    if (!applyCors(request, response)) return;
    if (request.method === 'OPTIONS') {
      response.writeHead(204);
      response.end();
      return;
    }
    const url = new URL(request.url ?? '/', `http://${HOST}:${port}`);
    if (request.method === 'GET' && url.pathname === '/health') {
      const snapshot = hostSnapshot();
      sendJson(response, 200, {
        ok: true,
        service: 'strategy-defense-no328-breakthrough-gameplay-bridge',
        protocolVersion: snapshot.protocolVersion,
        modeId: snapshot.modeId,
        fixedStepMs: FIXED_STEP_MS,
        matchId: snapshot.matchId,
        tick: snapshot.tick,
        mapId: snapshot.mapId,
        layoutId: snapshot.layoutId,
        mapLayoutVersion: snapshot.mapLayoutVersion,
        contentHash: snapshot.contentHash,
        mapHash: snapshot.mapHash,
        configId: snapshot.configId,
        configVersion: snapshot.configVersion,
        rulesBuildId: snapshot.rulesBuildId,
        rulesBuildHash: snapshot.rulesBuildHash,
        bundleId: snapshot.bundleId,
        bundleHash: snapshot.bundleHash,
        identityHandshake,
        coordinateContract: snapshot.coordinateContract,
      });
      return;
    }
    armSimulationClock();
    if (request.method === 'GET' && url.pathname === '/snapshot') {
      sendJson(response, 200, { ok: true, snapshot: hostSnapshot() });
      return;
    }
    if (request.method === 'GET' && url.pathname === '/events') {
      const after = Number(url.searchParams.get('after') ?? '0');
      if (!Number.isSafeInteger(after) || after < 0) {
        throw new HttpError(400, 'INVALID_AFTER_SEQUENCE', 'after must be a non-negative safe integer.');
      }
      sendJson(response, 200, { ok: true, eventBatch: runtime.getEvents(after) });
      return;
    }
    if (request.method !== 'POST') throw new HttpError(404, 'NOT_FOUND', 'Unknown endpoint.');

    if (url.pathname === '/start') {
      sendJson(response, 200, {
        ok: true,
        result: { accepted: runtime.startEarly() },
        snapshot: hostSnapshot(),
      });
      return;
    }
    if (url.pathname === '/restart') {
      await readJsonBody(request);
      sendJson(response, 200, {
        ok: true,
        result: { accepted: true },
        snapshot: withBundleIdentity(runtime.restart()),
      });
      return;
    }
    if (url.pathname === '/select-role') {
      const body = await readJsonBody(request);
      const role = requireString(body.role, 'role') as GameplayRole;
      if (!ROLES.has(role)) throw new HttpError(400, 'INVALID_ROLE', 'Unknown gameplay role.');
      sendJson(response, 200, {
        ok: true,
        result: runtime.selectDeploymentRole(role),
        snapshot: hostSnapshot(),
      });
      return;
    }
    if (url.pathname === '/deploy') {
      const body = await readJsonBody(request);
      const zoneId = requireString(body.zoneId, 'zoneId') as BreakthroughDeploymentZoneId;
      if (!ZONES.has(zoneId)) throw new HttpError(400, 'INVALID_ZONE', 'Unknown deployment zone.');
      const position = requirePoint(body.position);
      const commandId = body.commandId === undefined ? undefined : requireString(body.commandId, 'commandId');
      sendJson(response, 200, {
        ok: true,
        result: runtime.deploySelectedAt(zoneId, position, commandId),
        snapshot: hostSnapshot(),
      });
      return;
    }
    if (url.pathname === '/begin-rally') {
      sendJson(response, 200, {
        ok: true,
        result: runtime.beginRallySelection(),
        snapshot: hostSnapshot(),
      });
      return;
    }
    if (url.pathname === '/rally') {
      const body = await readJsonBody(request);
      const structureId = requireString(body.structureId, 'structureId') as BreakthroughStructureId;
      if (!STRUCTURES.has(structureId)) throw new HttpError(400, 'INVALID_STRUCTURE', 'Unknown rally target.');
      sendJson(response, 200, {
        ok: true,
        result: runtime.chooseRallyTarget(structureId),
        snapshot: hostSnapshot(),
      });
      return;
    }
    if (url.pathname === '/cancel') {
      await readJsonBody(request);
      sendJson(response, 200, {
        ok: true,
        result: runtime.cancelInteraction(),
        snapshot: hostSnapshot(),
      });
      return;
    }
    throw new HttpError(404, 'NOT_FOUND', 'Unknown endpoint.');
  } catch (error) {
    if (error instanceof HttpError) {
      sendJson(response, error.status, { ok: false, error: { code: error.code, message: error.message } });
      return;
    }
    sendJson(response, 500, {
      ok: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: error instanceof Error ? error.message : 'Unexpected bridge error.',
      },
    });
  }
});

server.listen(port, HOST, () => {
  process.stdout.write(
    `NO328 Breakthrough bridge listening on http://${HOST}:${port} (${identityHandshake})\n`,
  );
});

function shutdown(): void {
  clearInterval(simulationTimer);
  server.close(() => process.exit(0));
}

function armSimulationClock(): void {
  if (simulationClockActive) return;
  simulationClockActive = true;
  previousWallClock = performance.now();
  accumulatedMs = 0;
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);

class HttpError extends Error {
  public constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function parsePort(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_PORT;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 65_535) {
    throw new RangeError('BREAKTHROUGH_BRIDGE_PORT must be an integer from 1 through 65535.');
  }
  return value;
}

interface HostIdentity {
  readonly layoutId: string;
  readonly mapHash: string;
  readonly configId: string;
  readonly configVersion: string;
  readonly rulesBuildId: string;
  readonly rulesBuildHash: string;
  readonly bundleId: string;
  readonly bundleHash: string;
}

function readRuntimeIdentity(): Omit<HostIdentity, 'bundleHash'> {
  const snapshot = runtime.getPresentationSnapshot();
  if (snapshot.rulesBuildId !== BREAKTHROUGH_RULES_BUILD_ID
    || snapshot.rulesBuildHash !== BREAKTHROUGH_RULES_BUILD_HASH) {
    throw new Error('Breakthrough runtime/build identity invariant failed.');
  }
  return {
    layoutId: snapshot.layoutId,
    mapHash: snapshot.mapHash,
    configId: snapshot.configId,
    configVersion: snapshot.configVersion,
    rulesBuildId: snapshot.rulesBuildId,
    rulesBuildHash: snapshot.rulesBuildHash,
    bundleId: BREAKTHROUGH_BUNDLE_ID,
  };
}

function sha256File(path: string): string {
  return `sha256:${createHash('sha256').update(readFileSync(path)).digest('hex')}`;
}

function validateExpectedIdentity(actual: Readonly<HostIdentity>): 'SELF_VALIDATED' | 'EXPECTED_VALUES_VALIDATED' {
  const variables = {
    BREAKTHROUGH_MAP_LAYOUT_ID: actual.layoutId,
    BREAKTHROUGH_MAP_HASH: actual.mapHash,
    BREAKTHROUGH_RULES_CONFIG_ID: actual.configId,
    BREAKTHROUGH_RULES_CONFIG_VERSION: actual.configVersion,
    BREAKTHROUGH_RULES_BUILD_ID: actual.rulesBuildId,
    BREAKTHROUGH_RULES_BUILD_HASH: actual.rulesBuildHash,
    BREAKTHROUGH_BUNDLE_ID: actual.bundleId,
    BREAKTHROUGH_BUNDLE_HASH: actual.bundleHash,
  } as const;
  const supplied = Object.keys(variables).filter((name) => process.env[name] !== undefined);
  if (supplied.length === 0) return 'SELF_VALIDATED';
  if (supplied.length !== Object.keys(variables).length) {
    const missing = Object.keys(variables).filter((name) => process.env[name] === undefined);
    throw new Error(`Incomplete breakthrough identity handshake; missing ${missing.join(', ')}.`);
  }
  for (const [name, expected] of Object.entries(variables)) {
    if (process.env[name] !== expected) {
      throw new Error(`${name} mismatch: expected ${expected}, received ${process.env[name]}.`);
    }
  }
  return 'EXPECTED_VALUES_VALIDATED';
}

function hostSnapshot() {
  return withBundleIdentity(runtime.getPresentationSnapshot());
}

function withBundleIdentity<T extends object>(snapshot: T): T & Readonly<{
  bundleId: typeof BREAKTHROUGH_BUNDLE_ID;
  bundleHash: string;
}> {
  return Object.freeze({ ...snapshot, bundleId: BREAKTHROUGH_BUNDLE_ID, bundleHash });
}

function applyCors(request: IncomingMessage, response: ServerResponse): boolean {
  const origin = request.headers.origin;
  if (origin && origin !== 'null' && !isLoopbackOrigin(origin)) {
    sendJson(response, 403, {
      ok: false,
      error: { code: 'ORIGIN_NOT_ALLOWED', message: 'Only localhost origins may call this bridge.' },
    });
    return false;
  }
  if (origin) response.setHeader('Access-Control-Allow-Origin', origin);
  response.setHeader('Vary', 'Origin');
  response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  response.setHeader('Cache-Control', 'no-store');
  return true;
}

function isLoopbackOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return (url.protocol === 'http:' || url.protocol === 'https:')
      && (url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '[::1]');
  } catch {
    return false;
  }
}

async function readJsonBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += buffer.byteLength;
    if (length > MAX_BODY_BYTES) throw new HttpError(413, 'BODY_TOO_LARGE', 'JSON body exceeds 64 KiB.');
    chunks.push(buffer);
  }
  if (length === 0) return {};
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Not an object.');
    return parsed as Record<string, unknown>;
  } catch {
    throw new HttpError(400, 'INVALID_JSON', 'Request body must be a JSON object.');
  }
}

function requireString(value: unknown, name: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new HttpError(400, 'INVALID_REQUEST', `${name} must be a non-empty string.`);
  }
  return value;
}

function requirePoint(value: unknown): Point {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'INVALID_POSITION', 'position must be an {x,y} object.');
  }
  const point = value as Record<string, unknown>;
  if (typeof point.x !== 'number' || !Number.isFinite(point.x)
    || typeof point.y !== 'number' || !Number.isFinite(point.y)) {
    throw new HttpError(400, 'INVALID_POSITION', 'position.x/y must be finite numbers.');
  }
  return { x: point.x, y: point.y };
}

function sendJson(response: ServerResponse, status: number, value: unknown): void {
  if (response.headersSent) return;
  const payload = JSON.stringify(value);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
  });
  response.end(payload);
}

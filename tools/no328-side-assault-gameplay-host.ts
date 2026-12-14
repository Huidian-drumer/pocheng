import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import type { GameplayRole, Point } from '../src/game/g1/types';
import {
  SIDE_ASSAULT_BUNDLE_ID,
  SIDE_ASSAULT_RULES_BUILD_HASH,
  SIDE_ASSAULT_RULES_BUILD_ID,
} from '../src/game/side-assault/SideAssaultBuildIdentity';
import { SideAssaultRuntime } from '../src/game/side-assault/SideAssaultRuntime';
import type {
  SideAssaultCommandKind,
  SideAssaultRouteId,
} from '../src/game/side-assault/types';

const HOST = '127.0.0.1';
const DEFAULT_PORT = 4_321;
const FIXED_STEP_MS = 50;
const MAX_CATCH_UP_STEPS = 5;
const MAX_BODY_BYTES = 64 * 1_024;
const ROLES = new Set<GameplayRole>(['infantry', 'spearman', 'archer', 'shield']);
const ROUTES = new Set<SideAssaultRouteId>(['MAIN', 'FLANK']);
const COMMANDS = new Set<SideAssaultCommandKind>(['ADVANCE', 'ATTACK_TOWER', 'RALLY', 'TURN', 'RETREAT']);

const port = parsePort(process.env.SIDE_ASSAULT_BRIDGE_PORT ?? process.env.SIDE_ASSAULT_PORT);
const runtime = new SideAssaultRuntime();
const runtimeIdentity = readRuntimeIdentity();
const bundleHash = sha256File(fileURLToPath(import.meta.url));
const identityHandshake = validateExpectedIdentity({ ...runtimeIdentity, bundleHash });
let previousWallClock = performance.now();
let accumulatedMs = 0;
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
        service: 'strategy-defense-no328-side-assault-gameplay-bridge',
        protocolVersion: snapshot.protocolVersion,
        mode: snapshot.modeId,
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
      await readJsonBody(request);
      const accepted = runtime.startEarly();
      sendAction(response, { accepted, reason: accepted ? 'OK' : 'NOT_ACTIVE' });
      return;
    }
    if (url.pathname === '/restart') {
      await readJsonBody(request);
      sendJson(response, 200, {
        ok: true,
        result: { accepted: true, reason: 'OK' },
        snapshot: withBundleIdentity(runtime.restart()),
      });
      return;
    }
    if (url.pathname === '/select-role') {
      const body = await readJsonBody(request);
      const role = normalizeRole(body.role ?? body.roleId);
      sendAction(response, runtime.selectRole(role));
      return;
    }
    if (url.pathname === '/select-route') {
      const body = await readJsonBody(request);
      const routeId = normalizeRoute(body.routeId);
      sendAction(response, runtime.selectRoute(routeId));
      return;
    }
    if (url.pathname === '/sortie') {
      const body = await readJsonBody(request);
      const routeId = body.routeId === undefined ? undefined : normalizeRoute(body.routeId);
      sendAction(response, runtime.sortie(routeId));
      return;
    }
    if (url.pathname === '/command') {
      const body = await readJsonBody(request);
      const kind = normalizeCommand(body.kind ?? body.command);
      const routeId = body.routeId === undefined ? undefined : normalizeRoute(body.routeId);
      const point = body.point === undefined ? undefined : requirePoint(body.point);
      sendAction(response, runtime.issueCommand({ kind, routeId, point }));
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
  process.stdout.write(`NO328 Side Assault bridge listening on http://${HOST}:${port} (${identityHandshake})\n`);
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

interface HostIdentity {
  readonly modeId: string;
  readonly mapId: string;
  readonly layoutId: string;
  readonly mapLayoutVersion: string;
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
  if (snapshot.rulesBuildId !== SIDE_ASSAULT_RULES_BUILD_ID
    || snapshot.rulesBuildHash !== SIDE_ASSAULT_RULES_BUILD_HASH) {
    throw new Error('Side assault runtime/build identity invariant failed.');
  }
  return {
    modeId: snapshot.modeId,
    mapId: snapshot.mapId,
    layoutId: snapshot.layoutId,
    mapLayoutVersion: snapshot.mapLayoutVersion,
    mapHash: snapshot.mapHash,
    configId: snapshot.configId,
    configVersion: snapshot.configVersion,
    rulesBuildId: snapshot.rulesBuildId,
    rulesBuildHash: snapshot.rulesBuildHash,
    bundleId: SIDE_ASSAULT_BUNDLE_ID,
  };
}

function validateExpectedIdentity(actual: Readonly<HostIdentity>): 'SELF_VALIDATED' | 'EXPECTED_VALUES_VALIDATED' {
  const variables = {
    SIDE_ASSAULT_EXPECTED_MODE_ID: actual.modeId,
    SIDE_ASSAULT_EXPECTED_MAP_ID: actual.mapId,
    SIDE_ASSAULT_EXPECTED_LAYOUT_ID: actual.layoutId,
    SIDE_ASSAULT_EXPECTED_MAP_LAYOUT_VERSION: actual.mapLayoutVersion,
    SIDE_ASSAULT_EXPECTED_MAP_HASH: actual.mapHash,
    SIDE_ASSAULT_EXPECTED_CONFIG_ID: actual.configId,
    SIDE_ASSAULT_EXPECTED_CONFIG_VERSION: actual.configVersion,
    SIDE_ASSAULT_EXPECTED_RULES_BUILD_ID: actual.rulesBuildId,
    SIDE_ASSAULT_EXPECTED_RULES_BUILD_HASH: actual.rulesBuildHash,
    SIDE_ASSAULT_EXPECTED_BUNDLE_ID: actual.bundleId,
    SIDE_ASSAULT_EXPECTED_BUNDLE_HASH: actual.bundleHash,
  } as const;
  const supplied = Object.keys(variables).filter((name) => process.env[name] !== undefined);
  if (supplied.length === 0) return 'SELF_VALIDATED';
  if (supplied.length !== Object.keys(variables).length) {
    const missing = Object.keys(variables).filter((name) => process.env[name] === undefined);
    throw new Error(`Incomplete side assault identity handshake; missing ${missing.join(', ')}.`);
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
  mode: string;
  bundleId: typeof SIDE_ASSAULT_BUNDLE_ID;
  bundleHash: string;
}> {
  const mode = 'modeId' in snapshot && typeof snapshot.modeId === 'string' ? snapshot.modeId : 'SIDE_ASSAULT_MODE_V1';
  return Object.freeze({ ...snapshot, mode, bundleId: SIDE_ASSAULT_BUNDLE_ID, bundleHash });
}

function sendAction(response: ServerResponse, result: Readonly<object>): void {
  sendJson(response, 200, { ok: true, result, snapshot: hostSnapshot() });
}

function parsePort(raw: string | undefined): number {
  if (raw === undefined) return DEFAULT_PORT;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 65_535) {
    throw new RangeError('SIDE_ASSAULT_BRIDGE_PORT must be an integer from 1 through 65535.');
  }
  return value;
}

function sha256File(path: string): string {
  return `sha256:${createHash('sha256').update(readFileSync(path)).digest('hex')}`;
}

function normalizeRole(value: unknown): GameplayRole {
  const role = requireString(value, 'roleId').toLowerCase() as GameplayRole;
  if (!ROLES.has(role)) throw new HttpError(400, 'INVALID_ROLE', 'Unknown gameplay role.');
  return role;
}

function normalizeRoute(value: unknown): SideAssaultRouteId {
  const route = requireString(value, 'routeId').toUpperCase().replace(/_ROUTE$/, '') as SideAssaultRouteId;
  if (!ROUTES.has(route)) throw new HttpError(400, 'INVALID_ROUTE', 'Unknown side assault route.');
  return route;
}

function normalizeCommand(value: unknown): SideAssaultCommandKind {
  const raw = requireString(value, 'command').toUpperCase();
  const command = (raw === 'ATTACK_CORE' ? 'ADVANCE' : raw) as SideAssaultCommandKind;
  if (!COMMANDS.has(command)) throw new HttpError(400, 'INVALID_COMMAND', 'Unknown side assault command.');
  return command;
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
    throw new HttpError(400, 'INVALID_RALLY_POINT', 'point must be an {x,y} object.');
  }
  const point = value as Record<string, unknown>;
  if (typeof point.x !== 'number' || !Number.isFinite(point.x)
    || typeof point.y !== 'number' || !Number.isFinite(point.y)) {
    throw new HttpError(400, 'INVALID_RALLY_POINT', 'point.x/y must be finite numbers.');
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

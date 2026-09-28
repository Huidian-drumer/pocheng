import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { GameplayRole, Point } from '../src/game/g1/types';
import type { ObjectiveId, RallyId } from '../src/game/g2/types';
import { getMapGameplayDefinition } from '../src/game/g2/FrontierVillageMap';
import { validateG3FormalRallyConfig } from '../src/game/g3/G3DefenseConfig';
import {
  G45GameplayPresentationBridge,
} from '../src/presentation/g45/G45GameplayPresentationBridge';
import { G45_PRESENTATION_PROTOCOL_VERSION } from '../src/presentation/g45/GameplayPresentationContract';

const HOST = '127.0.0.1';
const DEFAULT_PORT = 4_319;
const FIXED_STEP_MS = 50;
const MAX_CATCH_UP_STEPS = 5;
const MAX_BODY_BYTES = 64 * 1_024;
const ROLES = new Set<GameplayRole>(['infantry', 'spearman', 'archer', 'shield']);
const RALLIES = new Set<RallyId>(['NORTH_RALLY', 'EAST_RALLY', 'SOUTH_RALLY', 'WEST_RALLY']);
const OBJECTIVES = new Set<ObjectiveId>(['COMMAND', 'BARRACKS', 'WORKSHOP', 'GRANARY']);

const port = parsePort(process.env.G45_BRIDGE_PORT);
const mapDefinition = getMapGameplayDefinition(process.env.G45_MAP_LAYOUT_ID);
const bridge = new G45GameplayPresentationBridge({ mapDefinition });
let previousWallClock = performance.now();
let accumulatedMs = 0;

const simulationTimer = setInterval(() => {
  const now = performance.now();
  accumulatedMs += Math.min(250, Math.max(0, now - previousWallClock));
  previousWallClock = now;
  let steps = 0;
  while (accumulatedMs + Number.EPSILON >= FIXED_STEP_MS && steps < MAX_CATCH_UP_STEPS) {
    bridge.step();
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
      const snapshot = bridge.getSnapshot();
      sendJson(response, 200, {
        ok: true,
        service: 'strategy-defense-g45-gameplay-bridge',
        protocolVersion: G45_PRESENTATION_PROTOCOL_VERSION,
        fixedStepMs: FIXED_STEP_MS,
        matchId: snapshot.matchId,
        tick: snapshot.tick,
        mapId: snapshot.mapId,
        layoutId: snapshot.layoutId,
        layoutVersion: snapshot.layoutVersion,
        contentHash: snapshot.contentHash,
        coordinateContract: snapshot.coordinateContract,
      });
      return;
    }
    if (request.method === 'GET' && url.pathname === '/snapshot') {
      sendJson(response, 200, { ok: true, snapshot: bridge.getSnapshot() });
      return;
    }
    if (request.method === 'GET' && url.pathname === '/events') {
      const rawAfter = url.searchParams.get('after') ?? '0';
      const afterSequence = Number(rawAfter);
      if (!Number.isSafeInteger(afterSequence) || afterSequence < 0) {
        throw new HttpError(400, 'INVALID_AFTER_SEQUENCE', 'Query parameter after must be a non-negative integer.');
      }
      sendJson(response, 200, { ok: true, eventBatch: bridge.getEvents(afterSequence) });
      return;
    }
    if (request.method !== 'POST') {
      throw new HttpError(404, 'NOT_FOUND', 'Unknown bridge endpoint.');
    }

    if (url.pathname === '/start') {
      const accepted = bridge.start();
      sendJson(response, 200, { ok: true, result: { accepted }, snapshot: bridge.getSnapshot() });
      return;
    }
    if (url.pathname === '/restart') {
      const body = await readJsonBody(request);
      const hasDirection = body.primaryRally !== undefined || body.secondaryRally !== undefined;
      let config: ReturnType<typeof validateG3FormalRallyConfig> | undefined;
      if (hasDirection) {
        const primaryRally = requireRallyId(body.primaryRally, 'primaryRally');
        const secondaryRally = requireRallyId(body.secondaryRally, 'secondaryRally');
        try {
          config = validateG3FormalRallyConfig({
            attackerFaction: 'BLUE',
            defenderFaction: 'RED',
            primaryRally,
            secondaryRally,
          });
        } catch (error) {
          throw new HttpError(
            400,
            'INVALID_RALLY_CONFIGURATION',
            error instanceof Error ? error.message : 'Rally configuration is not supported.',
          );
        }
      }
      sendJson(response, 200, {
        ok: true,
        result: { accepted: true },
        snapshot: bridge.restart(config),
      });
      return;
    }
    if (url.pathname === '/select-role') {
      const body = await readJsonBody(request);
      const role = requireString(body.role, 'role');
      if (!ROLES.has(role as GameplayRole)) {
        throw new HttpError(400, 'INVALID_ROLE', 'role must be infantry, spearman, archer, or shield.');
      }
      const result = bridge.selectDeploymentRole(role as GameplayRole);
      sendJson(response, 200, { ok: true, result, snapshot: bridge.getSnapshot() });
      return;
    }
    if (url.pathname === '/deploy') {
      const body = await readJsonBody(request);
      const rallyId = requireString(body.rallyId, 'rallyId');
      if (!RALLIES.has(rallyId as RallyId)) {
        throw new HttpError(400, 'INVALID_RALLY', 'rallyId is not a MAP01 rally.');
      }
      const position = requirePoint(body.position);
      const commandId = body.commandId === undefined ? undefined : requireString(body.commandId, 'commandId');
      const result = bridge.deploySelectedAt(rallyId as RallyId, position, commandId);
      sendJson(response, 200, { ok: true, result, snapshot: bridge.getSnapshot() });
      return;
    }
    if (url.pathname === '/begin-rally') {
      const result = bridge.beginRallySelection();
      sendJson(response, 200, { ok: true, result, snapshot: bridge.getSnapshot() });
      return;
    }
    if (url.pathname === '/rally') {
      const body = await readJsonBody(request);
      const objectiveId = requireString(body.objectiveId, 'objectiveId');
      if (!OBJECTIVES.has(objectiveId as ObjectiveId)) {
        throw new HttpError(400, 'INVALID_OBJECTIVE', 'objectiveId is not a MAP01 objective.');
      }
      const result = bridge.chooseRallyTarget(objectiveId as ObjectiveId);
      sendJson(response, 200, { ok: true, result, snapshot: bridge.getSnapshot() });
      return;
    }
    if (url.pathname === '/cancel') {
      const result = bridge.cancelInteraction();
      sendJson(response, 200, { ok: true, result, snapshot: bridge.getSnapshot() });
      return;
    }
    throw new HttpError(404, 'NOT_FOUND', 'Unknown bridge endpoint.');
  } catch (error) {
    if (error instanceof HttpError) {
      sendJson(response, error.status, {
        ok: false,
        error: { code: error.code, message: error.message },
      });
      return;
    }
    const message = error instanceof Error ? error.message : 'Unexpected bridge error.';
    sendJson(response, 500, {
      ok: false,
      error: { code: 'INTERNAL_ERROR', message },
    });
  }
});

server.listen(port, HOST, () => {
  process.stdout.write(`G45 gameplay bridge listening on http://${HOST}:${port}\n`);
});

function shutdown(): void {
  clearInterval(simulationTimer);
  server.close(() => process.exit(0));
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
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65_535) {
    throw new RangeError('G45_BRIDGE_PORT must be an integer between 1 and 65535.');
  }
  return parsed;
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
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Body is not an object.');
    }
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
    throw new HttpError(400, 'INVALID_POSITION', 'position.x and position.y must be finite numbers.');
  }
  return { x: point.x, y: point.y };
}

function requireRallyId(value: unknown, name: string): RallyId {
  const rallyId = requireString(value, name);
  if (!RALLIES.has(rallyId as RallyId)) {
    throw new HttpError(400, 'INVALID_RALLY', `${name} is not a MAP01 rally.`);
  }
  return rallyId as RallyId;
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

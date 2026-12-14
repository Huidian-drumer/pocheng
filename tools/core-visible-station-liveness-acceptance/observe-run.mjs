#!/usr/bin/env node

import { createHash } from 'node:crypto';
import { mkdir, open, readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const HELP = `
Read-only NO328 bridge observer

Usage:
  node observe-run.mjs --output-dir <directory> --label <label> [options]

Options:
  --output-dir <path>         New or empty evidence directory (required)
  --label <text>              Run label recorded in the manifest (required)
  --base-url <url>            Bridge URL (default: http://127.0.0.1:4320)
  --poll-ms <number>          Snapshot/event polling period (default: 200)
  --result-hold-ms <number>   Continue observing after result (minimum/default: 2000)
  --timeout-ms <number>       Maximum run observation time (default: 240000)
  --connect-timeout-ms <n>    Time allowed for /health to appear (default: 30000)
  --help                      Show this help

Observation contract:
  This program performs GET requests only: /health, /snapshot and /events.
  It never sends POST and never changes gameplay state.
`;

const options = parseArgs(process.argv.slice(2));
if (options.help) {
  process.stdout.write(HELP.trimStart());
  process.exit(0);
}
if (!options.outputDir || !options.label) fail('Both --output-dir and --label are required.');
if (options.resultHoldMs < 2_000) fail('--result-hold-ms must be at least 2000.');
if (options.pollMs < 50) fail('--poll-ms must be at least 50.');

const outputDir = resolve(options.outputDir);
await ensureEmptyDirectory(outputDir);

const startedAtMs = Date.now();
const startedAtUtc = new Date(startedAtMs).toISOString();
const snapshotsPath = resolve(outputDir, 'snapshots.ndjson');
const snapshotsHandle = await open(snapshotsPath, 'a');
let healthPayload;
let finalSnapshot = null;
let resultFirstObservedAtMs = null;
let eventCursor = 0;
let observedMatchId = null;
let snapshotCount = 0;
let pollCount = 0;
let eventPollCount = 0;
let transientErrors = 0;
const matchTransitions = [];
const eventKeys = new Set();
const events = [];

try {
  healthPayload = await waitForHealth(options.baseUrl, options.connectTimeoutMs);
  await writeJson(resolve(outputDir, 'health.json'), healthPayload);

  while (true) {
    if (Date.now() - startedAtMs > options.timeoutMs) {
      throw new Error(`Timed out after ${options.timeoutMs} ms before completing the result hold.`);
    }

    const observedAtMs = Date.now();
    try {
      const snapshotPayload = await getJson(options.baseUrl, '/snapshot');
      const snapshot = unwrapSnapshot(snapshotPayload);
      if (!snapshot || typeof snapshot !== 'object') throw new Error('/snapshot returned no snapshot object.');
      pollCount += 1;

      const matchId = stringOrNull(snapshot.matchId);
      if (matchId !== observedMatchId) {
        matchTransitions.push({
          observedAtUtc: new Date(observedAtMs).toISOString(),
          elapsedWallMs: observedAtMs - startedAtMs,
          fromMatchId: observedMatchId,
          toMatchId: matchId,
          eventCursorResetTo: 0,
        });
        observedMatchId = matchId;
        eventCursor = 0;
      }

      await snapshotsHandle.appendFile(`${JSON.stringify({
        observedAtUtc: new Date(observedAtMs).toISOString(),
        elapsedWallMs: observedAtMs - startedAtMs,
        snapshot,
      })}\n`, 'utf8');
      snapshotCount += 1;
      finalSnapshot = snapshot;

      const eventPayload = await getJson(options.baseUrl, `/events?after=${eventCursor}`);
      eventPollCount += 1;
      const batch = unwrapEventBatch(eventPayload);
      if (batch && (!batch.matchId || batch.matchId === observedMatchId)) {
        for (const event of Array.isArray(batch.events) ? batch.events : []) {
          const key = `${event.matchId ?? observedMatchId ?? 'unknown'}:${event.sequence ?? events.length}`;
          if (eventKeys.has(key)) continue;
          eventKeys.add(key);
          events.push(event);
          if (Number.isSafeInteger(event.sequence)) eventCursor = Math.max(eventCursor, event.sequence);
        }
        if (Number.isSafeInteger(batch.latestSequence)) {
          eventCursor = Math.max(eventCursor, batch.latestSequence);
        }
      }

      if (snapshot.result && resultFirstObservedAtMs === null) {
        resultFirstObservedAtMs = observedAtMs;
      }
      if (resultFirstObservedAtMs !== null
        && Date.now() - resultFirstObservedAtMs >= options.resultHoldMs) break;
    } catch (error) {
      transientErrors += 1;
      process.stderr.write(`[observer] transient GET error: ${errorMessage(error)}\n`);
    }
    await delay(options.pollMs);
  }
} finally {
  await snapshotsHandle.close();
}

if (!finalSnapshot?.result) fail('Observation ended without an authoritative snapshot.result.');

await writeJson(resolve(outputDir, 'events.json'), events);
await writeJson(resolve(outputDir, 'final_snapshot.json'), finalSnapshot);

const finishedAtMs = Date.now();
const manifest = {
  schemaVersion: 1,
  observer: 'core-visible-station-liveness-read-only-observer',
  label: options.label,
  baseUrl: options.baseUrl,
  observationContract: {
    stateMutation: 'NONE',
    allowedRequests: [
      'GET /health',
      'GET /snapshot',
      'GET /events?after=<sequence>',
    ],
    postRequestsSent: 0,
  },
  startedAtUtc,
  resultFirstObservedAtUtc: new Date(resultFirstObservedAtMs).toISOString(),
  finishedAtUtc: new Date(finishedAtMs).toISOString(),
  wallDurationMs: finishedAtMs - startedAtMs,
  postResultObservedMs: finishedAtMs - resultFirstObservedAtMs,
  configuredResultHoldMs: options.resultHoldMs,
  configuredPollMs: options.pollMs,
  configuredTimeoutMs: options.timeoutMs,
  snapshotCount,
  eventCount: events.length,
  pollCount,
  eventPollCount,
  transientGetErrors: transientErrors,
  matchTransitions,
  finalMatchId: finalSnapshot.matchId ?? null,
  buildIdentity: buildIdentity(finalSnapshot, healthPayload),
  result: finalSnapshot.result,
  files: {},
};

for (const name of ['health.json', 'snapshots.ndjson', 'events.json', 'final_snapshot.json']) {
  manifest.files[name] = await fileDigest(resolve(outputDir, name));
}
await writeJson(resolve(outputDir, 'observer_manifest.json'), manifest);

process.stdout.write(`${JSON.stringify({
  ok: true,
  outputDir,
  label: options.label,
  matchId: finalSnapshot.matchId,
  result: finalSnapshot.result,
  snapshotCount,
  eventCount: events.length,
  postResultObservedMs: manifest.postResultObservedMs,
}, null, 2)}\n`);

function parseArgs(args) {
  const parsed = {
    baseUrl: 'http://127.0.0.1:4320',
    pollMs: 200,
    resultHoldMs: 2_000,
    timeoutMs: 240_000,
    connectTimeoutMs: 30_000,
    outputDir: null,
    label: null,
    help: false,
  };
  const keys = new Map([
    ['--output-dir', 'outputDir'],
    ['--label', 'label'],
    ['--base-url', 'baseUrl'],
    ['--poll-ms', 'pollMs'],
    ['--result-hold-ms', 'resultHoldMs'],
    ['--timeout-ms', 'timeoutMs'],
    ['--connect-timeout-ms', 'connectTimeoutMs'],
  ]);
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--help' || arg === '-h') {
      parsed.help = true;
      continue;
    }
    const key = keys.get(arg);
    if (!key) fail(`Unknown option: ${arg}`);
    const value = args[index + 1];
    if (value === undefined) fail(`Missing value for ${arg}.`);
    index += 1;
    parsed[key] = key.endsWith('Ms') ? positiveInteger(value, arg) : value;
  }
  parsed.baseUrl = String(parsed.baseUrl).replace(/\/$/, '');
  return parsed;
}

async function ensureEmptyDirectory(directory) {
  await mkdir(directory, { recursive: true });
  const existing = await readdir(directory);
  if (existing.length > 0) fail(`Evidence directory must be empty: ${directory}`);
}

async function waitForHealth(baseUrl, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() <= deadline) {
    try {
      return await getJson(baseUrl, '/health');
    } catch (error) {
      lastError = error;
      await delay(250);
    }
  }
  throw new Error(`Bridge health did not become available within ${timeoutMs} ms: ${errorMessage(lastError)}`);
}

async function getJson(baseUrl, path) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'GET',
    cache: 'no-store',
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error(`GET ${path} returned HTTP ${response.status}.`);
  return response.json();
}

function unwrapSnapshot(payload) {
  return payload?.snapshot ?? payload;
}

function unwrapEventBatch(payload) {
  return payload?.eventBatch ?? payload;
}

function buildIdentity(snapshot, health) {
  const fields = [
    'protocolVersion', 'modeId', 'configId', 'configVersion', 'rulesBuildId',
    'rulesBuildHash', 'bundleId', 'bundleHash', 'mapId', 'layoutId',
    'mapLayoutVersion', 'contentHash', 'mapHash',
  ];
  return Object.fromEntries(fields.map((field) => [field, snapshot?.[field] ?? health?.[field] ?? null]));
}

async function fileDigest(path) {
  const data = await readFile(path);
  return {
    bytes: data.byteLength,
    sha256: createHash('sha256').update(data).digest('hex'),
  };
}

async function writeJson(path, value) {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function positiveInteger(value, option) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) fail(`${option} must be a positive integer.`);
  return parsed;
}

function stringOrNull(value) {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function delay(ms) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function fail(message) {
  process.stderr.write(`${message}\n\n${HELP}`);
  process.exit(1);
}

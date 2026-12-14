#!/usr/bin/env node

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';

const HELP = `
Analyze one NO328 read-only observation

Usage:
  node analyze-run.mjs --input-dir <directory> [options]

Options:
  --input-dir <path>          Directory containing observer output (required)
  --output-dir <path>         Analysis destination (default: input directory)
  --events-file <path>        Override events.json / legacy JSONL event file
  --final-snapshot <path>     Override final_snapshot.json
  --snapshots-file <path>     Override snapshots.ndjson
  --match-id <id>             Analyze only this match (default: final snapshot match)
  --label <text>              Optional analysis label
  --help                      Show this help

The analyzer is offline. It does not contact the bridge.
`;

const options = parseArgs(process.argv.slice(2));
if (options.help) {
  process.stdout.write(HELP.trimStart());
  process.exit(0);
}
if (!options.inputDir) fail('--input-dir is required.');

const inputDir = resolve(options.inputDir);
const outputDir = resolve(options.outputDir ?? inputDir);
await mkdir(outputDir, { recursive: true });
const finalSnapshotPath = resolveMaybe(inputDir, options.finalSnapshot ?? 'final_snapshot.json');
const eventsPath = resolveMaybe(inputDir, options.eventsFile ?? 'events.json');
const snapshotsPath = resolveMaybe(inputDir, options.snapshotsFile ?? 'snapshots.ndjson');

const finalSnapshot = unwrapSnapshot(await readJson(finalSnapshotPath));
const matchId = options.matchId ?? finalSnapshot?.matchId ?? null;
const allEvents = await readEvents(eventsPath);
const events = allEvents.filter((event) => !matchId || !event.matchId || event.matchId === matchId)
  .sort(compareTimedRecords);
const snapshotRecords = (await readSnapshotsOptional(snapshotsPath))
  .filter((entry) => !matchId || !entry.snapshot?.matchId || entry.snapshot.matchId === matchId)
  .sort((left, right) => snapshotTime(left.snapshot) - snapshotTime(right.snapshot));
if (finalSnapshot && (!matchId || !finalSnapshot.matchId || finalSnapshot.matchId === matchId)) {
  const finalKey = snapshotKey(finalSnapshot);
  if (!snapshotRecords.some((entry) => snapshotKey(entry.snapshot) === finalKey)) {
    snapshotRecords.push({ observedAtUtc: null, elapsedWallMs: null, snapshot: finalSnapshot });
    snapshotRecords.sort((left, right) => snapshotTime(left.snapshot) - snapshotTime(right.snapshot));
  }
}

const squadFacts = new Map();
const squadFactions = collectSquadFactions(snapshotRecords);
const structureHits = new Map([
  ['TOWER_01', newStructureHitSummary('TOWER_01')],
  ['CORE_01', newStructureHitSummary('CORE_01')],
]);
const defenderDeaths = [];
const progressAfterElimination = [];

for (const event of events) {
  const squadId = stringOrNull(event.squadId);
  const details = objectOrEmpty(event.details);
  if (squadId) ensureSquad(squadFacts, squadId);
  if (event.kind === 'STRUCTURE_STATION_ASSIGNED' && squadId) {
    const squad = ensureSquad(squadFacts, squadId);
    squad.assignmentCount += 1;
    squad.assignmentTimeline.push(stationTimelineEntry(event, 'ASSIGNED'));
    squad.formations.add(details.formationLayer ?? details.band ?? 'UNKNOWN');
  } else if (event.kind === 'STRUCTURE_STATION_RELEASED' && squadId) {
    const squad = ensureSquad(squadFacts, squadId);
    squad.releaseCount += 1;
    squad.assignmentTimeline.push(stationTimelineEntry(event, 'RELEASED'));
  } else if (event.kind === 'STRUCTURE_STATION_WAITING' && squadId) {
    const squad = ensureSquad(squadFacts, squadId);
    squad.waitEventCount += 1;
    squad.assignmentTimeline.push(stationTimelineEntry(event, 'WAITING'));
  }

  if (event.kind === 'STRUCTURE_HIT') {
    const structureId = event.structureId ?? details.structureId;
    if (structureId === 'TOWER_01' || structureId === 'CORE_01') {
      const summary = structureHits.get(structureId);
      const damage = finiteNumber(details.damage) ?? 0;
      summary.hitCount += 1;
      summary.damage += damage;
      summary.firstHitSeconds ??= eventTime(event);
      summary.lastHitSeconds = eventTime(event);
      if (squadId) {
        const contribution = summary.bySquad[squadId] ?? { hitCount: 0, damage: 0, firstHitSeconds: null, lastHitSeconds: null };
        contribution.hitCount += 1;
        contribution.damage += damage;
        contribution.firstHitSeconds ??= eventTime(event);
        contribution.lastHitSeconds = eventTime(event);
        summary.bySquad[squadId] = contribution;
        ensureSquad(squadFacts, squadId).structureHits[structureId].push({
          timeSeconds: eventTime(event),
          damage,
          hpBefore: finiteNumber(details.hpBefore),
          hpAfter: finiteNumber(details.hpAfter),
        });
      }
    }
  }

  if (event.kind === 'SQUAD_DIED' && squadId && isDefenderSquad(squadId, squadFactions)) {
    defenderDeaths.push({ squadId, timeSeconds: eventTime(event), tick: finiteNumber(event.tick) });
  }
}

for (const record of snapshotRecords) {
  const snapshot = record.snapshot;
  for (const task of snapshotTasks(snapshot)) {
    const squadId = stringOrNull(task.squadId);
    if (!squadId) continue;
    const squad = ensureSquad(squadFacts, squadId);
    const timeSeconds = snapshotTime(snapshot);
    squad.snapshotSamples.push({
      timeSeconds,
      waiting: Boolean(task.waitingForStation ?? task.failureReason === 'ATTACK_STATION_OCCUPIED'),
      waitingSinceTick: finiteNumber(task.waitingSinceTick),
      waitingDurationSeconds: finiteNumber(task.waitingDurationSeconds),
      stationId: task.stationId ?? null,
      station: pointOrNull(task.station),
      formationLayer: task.stationFormationLayer ?? null,
      actualPosition: pointOrNull(task.actualPosition),
      candidateCount: finiteNumber(task.candidateCount ?? task.stationCandidateCount),
      candidateRejections: objectOrNull(task.candidateRejections ?? task.stationRejections),
      waitingPosition: pointOrNull(task.waitingPosition),
      lastProgressSeconds: finiteNumber(task.lastProgressSeconds),
      lastReassignmentTrigger: task.lastReassignmentTrigger ?? null,
      structureHitCount: finiteNumber(task.structureHitCount),
    });
  }
}

const result = finalSnapshot?.result ?? eventResult(events) ?? null;
const resultSeconds = finiteNumber(result?.elapsedSeconds)
  ?? Math.max(0, ...events.map(eventTime), ...snapshotRecords.map((record) => snapshotTime(record.snapshot)));
const lastDefenderDeath = defenderDeaths.length > 0
  ? defenderDeaths.reduce((latest, current) => current.timeSeconds > latest.timeSeconds ? current : latest)
  : null;

if (lastDefenderDeath) {
  for (const event of events) {
    const timeSeconds = eventTime(event);
    if (timeSeconds + Number.EPSILON < lastDefenderDeath.timeSeconds) continue;
    if (event.kind === 'STRUCTURE_HIT'
      || event.kind === 'STRUCTURE_STATION_ASSIGNED'
      || event.kind === 'RESULT') {
      progressAfterElimination.push({ timeSeconds, kind: event.kind, squadId: event.squadId ?? null });
    }
  }
}

const perSquad = {};
for (const [squadId, squad] of [...squadFacts.entries()].sort(([left], [right]) => left.localeCompare(right))) {
  const waiting = deriveWaiting(squad.snapshotSamples, squad.assignmentTimeline, resultSeconds, finalSnapshot?.fixedStepSeconds);
  const latestSample = squad.snapshotSamples.at(-1) ?? null;
  perSquad[squadId] = {
    faction: squadFactions.get(squadId) ?? inferFaction(squadId),
    stationAssignmentCount: squad.assignmentCount,
    stationReleaseCount: squad.releaseCount,
    stationWaitingEventCount: squad.waitEventCount,
    formationLayersUsed: [...squad.formations].sort(),
    waitingTotalSeconds: waiting.totalSeconds,
    longestContinuousWaitSeconds: waiting.longestSeconds,
    waitingMeasurement: waiting.measurement,
    activeWaitingAtResult: latestSample?.waiting ?? waiting.activeAtResult,
    finalStationId: latestSample?.stationId ?? null,
    finalStation: latestSample?.station ?? null,
    finalActualPosition: latestSample?.actualPosition ?? null,
    finalWaitingPosition: latestSample?.waitingPosition ?? null,
    finalCandidateCount: latestSample?.candidateCount ?? null,
    finalCandidateRejections: latestSample?.candidateRejections ?? null,
    finalLastProgressSeconds: latestSample?.lastProgressSeconds ?? null,
    finalLastReassignmentTrigger: latestSample?.lastReassignmentTrigger ?? null,
    authoritativeStructureHitCount: latestSample?.structureHitCount ?? null,
    eventStructureHits: {
      TOWER_01: summarizeSquadHits(squad.structureHits.TOWER_01),
      CORE_01: summarizeSquadHits(squad.structureHits.CORE_01),
    },
    stationTimeline: squad.assignmentTimeline,
    candidateDiagnostics: summarizeCandidateDiagnostics(squad.snapshotSamples),
  };
}

const postElimination = summarizePostElimination(
  lastDefenderDeath,
  progressAfterElimination,
  resultSeconds,
  structureHits.get('CORE_01'),
);
const analysis = {
  schemaVersion: 1,
  analyzer: 'core-visible-station-liveness-offline-analyzer',
  generatedAtUtc: new Date().toISOString(),
  label: options.label ?? basename(inputDir),
  sources: {
    inputDir,
    eventsFile: eventsPath,
    snapshotsFile: snapshotsPath,
    finalSnapshotFile: finalSnapshotPath,
    matchId,
    eventCount: events.length,
    snapshotCount: snapshotRecords.length,
  },
  buildIdentity: pickBuildIdentity(finalSnapshot),
  result,
  endTimeSeconds: round(resultSeconds),
  defenderDeaths,
  lastDefenderDeath,
  structureHits: Object.fromEntries([...structureHits].map(([id, value]) => [id, normalizeStructureHits(value)])),
  coreFirstHitSeconds: nullableRound(structureHits.get('CORE_01').firstHitSeconds),
  postDefenderElimination: postElimination,
  squads: perSquad,
  livenessSummary: {
    playerSquadCountWithCoreDamage: Object.keys(structureHits.get('CORE_01').bySquad).length,
    playerSquadsWithCoreDamage: Object.keys(structureHits.get('CORE_01').bySquad).sort(),
    playerSquadsWaitingAtResult: Object.entries(perSquad)
      .filter(([squadId, value]) => (value.faction === 'BLUE' || squadId.startsWith('blue-')) && value.activeWaitingAtResult)
      .map(([squadId]) => squadId),
    longestSquadWaitSeconds: round(Math.max(0, ...Object.values(perSquad).map((value) => value.longestContinuousWaitSeconds ?? 0))),
    diagnosticsAvailability: snapshotRecords.length > 1
      ? 'CONTINUOUS_SNAPSHOT_AND_EVENT_EVIDENCE'
      : snapshotRecords.length === 1
        ? 'FINAL_SNAPSHOT_AND_EVENT_EVIDENCE_ONLY'
        : 'EVENT_EVIDENCE_ONLY',
  },
  definitions: {
    waitingTotalSeconds: 'Maximum authoritative cumulative waitingDurationSeconds when present; otherwise the sum of observed wait intervals.',
    longestContinuousWaitSeconds: 'Longest continuous interval reconstructed from sampled waiting state and station events; sampling resolution limits apply.',
    postDefenderEliminationNonCombatGapSeconds: 'Time from the last defender SQUAD_DIED event to the first later STRUCTURE_HIT; zero when a same-time/later hit is immediate.',
    longestPostEliminationProgressGapSeconds: 'Longest interval between last defender death, structure hits/station assignments, and RESULT.',
  },
};

await writeFile(resolve(outputDir, 'RUN_ANALYSIS.json'), `${JSON.stringify(analysis, null, 2)}\n`, 'utf8');
await writeFile(resolve(outputDir, 'RUN_ANALYSIS.txt'), renderText(analysis), 'utf8');
process.stdout.write(`${JSON.stringify({
  ok: true,
  matchId,
  result: analysis.result,
  coreFirstHitSeconds: analysis.coreFirstHitSeconds,
  lastDefenderDeath: analysis.lastDefenderDeath,
  coreDamageSquads: analysis.livenessSummary.playerSquadsWithCoreDamage,
  waitingAtResult: analysis.livenessSummary.playerSquadsWaitingAtResult,
  output: resolve(outputDir, 'RUN_ANALYSIS.json'),
}, null, 2)}\n`);

function parseArgs(args) {
  const parsed = { inputDir: null, outputDir: null, eventsFile: null, finalSnapshot: null, snapshotsFile: null, matchId: null, label: null, help: false };
  const keys = new Map([
    ['--input-dir', 'inputDir'], ['--output-dir', 'outputDir'], ['--events-file', 'eventsFile'],
    ['--final-snapshot', 'finalSnapshot'], ['--snapshots-file', 'snapshotsFile'],
    ['--match-id', 'matchId'], ['--label', 'label'],
  ]);
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--help' || arg === '-h') { parsed.help = true; continue; }
    const key = keys.get(arg);
    if (!key) fail(`Unknown option: ${arg}`);
    const value = args[index + 1];
    if (value === undefined) fail(`Missing value for ${arg}.`);
    parsed[key] = value;
    index += 1;
  }
  return parsed;
}

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function readEvents(path) {
  const text = await readFile(path, 'utf8');
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      return Array.isArray(parsed) ? parsed : parsed.events ?? parsed.eventBatch?.events ?? [];
    } catch {
      // A JSONL file also begins with "{"; fall through to line parsing.
    }
  }
  return trimmed.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}

async function readSnapshotsOptional(path) {
  try {
    const text = await readFile(path, 'utf8');
    return text.trim().split(/\r?\n/).filter(Boolean).map((line) => {
      const parsed = JSON.parse(line);
      return parsed.snapshot ? parsed : { observedAtUtc: null, elapsedWallMs: null, snapshot: unwrapSnapshot(parsed) };
    });
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
}

function snapshotTasks(snapshot) {
  if (Array.isArray(snapshot?.rally?.squadTasks)) return snapshot.rally.squadTasks;
  if (Array.isArray(snapshot?.tasks)) return snapshot.tasks;
  return [];
}

function collectSquadFactions(records) {
  const result = new Map();
  for (const { snapshot } of records) {
    const units = Array.isArray(snapshot?.units) ? snapshot.units : Array.isArray(snapshot?.squads) ? snapshot.squads : [];
    for (const unit of units) if (unit?.squadId && unit?.faction) result.set(unit.squadId, unit.faction);
  }
  return result;
}

function ensureSquad(map, squadId) {
  if (!map.has(squadId)) {
    map.set(squadId, {
      assignmentCount: 0,
      releaseCount: 0,
      waitEventCount: 0,
      formations: new Set(),
      assignmentTimeline: [],
      snapshotSamples: [],
      structureHits: { TOWER_01: [], CORE_01: [] },
    });
  }
  return map.get(squadId);
}

function deriveWaiting(samples, timeline, resultSeconds, fixedStepSeconds = 0.05) {
  const authoritativeTotals = samples.map((sample) => sample.waitingDurationSeconds).filter(Number.isFinite);
  const totalSeconds = authoritativeTotals.length > 0 ? Math.max(...authoritativeTotals) : null;
  const intervals = [];
  let start = null;
  for (const sample of samples) {
    if (sample.waiting && start === null) {
      start = Number.isFinite(sample.waitingSinceTick)
        ? sample.waitingSinceTick * (finiteNumber(fixedStepSeconds) ?? 0.05)
        : sample.timeSeconds;
    } else if (!sample.waiting && start !== null) {
      intervals.push(Math.max(0, sample.timeSeconds - start));
      start = null;
    }
  }
  if (start !== null) intervals.push(Math.max(0, resultSeconds - start));

  if (samples.length <= 1) {
    let eventStart = null;
    for (const item of timeline) {
      if (item.state === 'WAITING' && eventStart === null) eventStart = item.timeSeconds;
      if (item.state === 'ASSIGNED' && eventStart !== null) {
        intervals.push(Math.max(0, item.timeSeconds - eventStart));
        eventStart = null;
      }
    }
    if (eventStart !== null) intervals.push(Math.max(0, resultSeconds - eventStart));
  }
  const observedSum = intervals.reduce((sum, value) => sum + value, 0);
  const longestObserved = intervals.length > 0 ? Math.max(...intervals) : null;
  return {
    totalSeconds: round(totalSeconds ?? observedSum),
    longestSeconds: longestObserved === null ? null : round(longestObserved),
    activeAtResult: start !== null,
    measurement: authoritativeTotals.length > 0
      ? longestObserved === null
        ? 'AUTHORITATIVE_CUMULATIVE_ONLY_LONGEST_NOT_AVAILABLE'
        : 'AUTHORITATIVE_CUMULATIVE_PLUS_OBSERVED_INTERVALS'
      : 'OBSERVED_INTERVALS_ONLY',
  };
}

function summarizeCandidateDiagnostics(samples) {
  const available = samples.filter((sample) => Number.isFinite(sample.candidateCount) || sample.candidateRejections);
  if (available.length === 0) return { availability: 'NOT_AVAILABLE' };
  const rejectionKeys = ['reserved', 'friendlyOccupied', 'unreachable', 'roleFallbackDeferred'];
  const maximumRejections = Object.fromEntries(rejectionKeys.map((key) => [key, Math.max(0, ...available.map((sample) => finiteNumber(sample.candidateRejections?.[key]) ?? 0))]));
  return {
    availability: 'AVAILABLE',
    maximumCandidateCount: Math.max(0, ...available.map((sample) => sample.candidateCount ?? 0)),
    maximumRejections,
    reassignmentTriggers: [...new Set(available.map((sample) => sample.lastReassignmentTrigger).filter(Boolean))],
    observedWaitingPositions: uniquePoints(available.map((sample) => sample.waitingPosition).filter(Boolean)),
  };
}

function summarizePostElimination(lastDeath, progress, resultSeconds, coreHits) {
  if (!lastDeath) return { availability: 'NOT_AVAILABLE_NO_DEFENDER_DEATH_EVENT' };
  const subsequentCoreHit = coreHits.firstHitSeconds !== null && coreHits.firstHitSeconds >= lastDeath.timeSeconds
    ? coreHits.firstHitSeconds
    : progress.find((item) => item.kind === 'STRUCTURE_HIT')?.timeSeconds ?? null;
  const boundaries = [
    { timeSeconds: lastDeath.timeSeconds, kind: 'LAST_DEFENDER_DIED' },
    ...progress,
    { timeSeconds: resultSeconds, kind: 'END' },
  ].sort((left, right) => left.timeSeconds - right.timeSeconds);
  let longestGap = 0;
  let longestGapBetween = null;
  for (let index = 1; index < boundaries.length; index += 1) {
    const gap = boundaries[index].timeSeconds - boundaries[index - 1].timeSeconds;
    if (gap > longestGap) {
      longestGap = gap;
      longestGapBetween = { from: boundaries[index - 1], to: boundaries[index] };
    }
  }
  return {
    availability: 'AVAILABLE',
    lastDefenderDeathSeconds: round(lastDeath.timeSeconds),
    firstSubsequentStructureHitSeconds: nullableRound(subsequentCoreHit),
    postDefenderEliminationNonCombatGapSeconds: subsequentCoreHit === null ? round(resultSeconds - lastDeath.timeSeconds) : round(Math.max(0, subsequentCoreHit - lastDeath.timeSeconds)),
    longestPostEliminationProgressGapSeconds: round(longestGap),
    longestGapBetween,
  };
}

function renderText(analysis) {
  const lines = [
    'V1_NO328_CORE_VISIBLE_AND_STATION_LIVENESS_FIX — RUN ANALYSIS',
    `Generated: ${analysis.generatedAtUtc}`,
    `Label: ${analysis.label}`,
    `Match: ${analysis.sources.matchId ?? 'NOT_AVAILABLE'}`,
    `Build: ${analysis.buildIdentity.rulesBuildId ?? 'NOT_AVAILABLE'}`,
    `Map hash: ${analysis.buildIdentity.mapHash ?? analysis.buildIdentity.contentHash ?? 'NOT_AVAILABLE'}`,
    `Result: ${analysis.result?.reason ?? 'NOT_AVAILABLE'} at ${formatSeconds(analysis.endTimeSeconds)}`,
    `Core first hit: ${formatSeconds(analysis.coreFirstHitSeconds)}`,
    `Last defender death: ${formatSeconds(analysis.lastDefenderDeath?.timeSeconds ?? null)}`,
    `Core damage contributors (${analysis.livenessSummary.playerSquadCountWithCoreDamage}): ${analysis.livenessSummary.playerSquadsWithCoreDamage.join(', ') || 'NONE'}`,
    `Waiting at result: ${analysis.livenessSummary.playerSquadsWaitingAtResult.join(', ') || 'NONE'}`,
    `Longest squad wait: ${formatSeconds(analysis.livenessSummary.longestSquadWaitSeconds)}`,
    `Post-defender non-combat gap: ${formatSeconds(analysis.postDefenderElimination.postDefenderEliminationNonCombatGapSeconds ?? null)}`,
    `Longest post-defender progress gap: ${formatSeconds(analysis.postDefenderElimination.longestPostEliminationProgressGapSeconds ?? null)}`,
    '',
    'STRUCTURE DAMAGE',
  ];
  for (const [id, value] of Object.entries(analysis.structureHits)) {
    lines.push(`${id}: ${value.hitCount} hits, ${value.damage} damage, contributors=${value.contributorSquadCount}`);
    for (const [squadId, contribution] of Object.entries(value.bySquad)) {
      lines.push(`  ${squadId}: ${contribution.hitCount} hits, ${contribution.damage} damage`);
    }
  }
  lines.push('', 'SQUAD STATION / WAITING');
  for (const [squadId, value] of Object.entries(analysis.squads)) {
    lines.push(`${squadId}: assignments=${value.stationAssignmentCount}; waitingTotal=${formatSeconds(value.waitingTotalSeconds)}; longestWait=${formatSeconds(value.longestContinuousWaitSeconds)}; coreHits=${value.eventStructureHits.CORE_01.hitCount}; finalStation=${value.finalStationId ?? 'NONE'}; waitingAtResult=${value.activeWaitingAtResult}`);
    if (value.finalCandidateRejections) lines.push(`  candidateRejections=${JSON.stringify(value.finalCandidateRejections)}; lastTrigger=${value.finalLastReassignmentTrigger ?? 'NONE'}`);
  }
  lines.push('', 'MEASUREMENT NOTES', ...Object.entries(analysis.definitions).map(([key, value]) => `${key}: ${value}`));
  return `${lines.join('\n')}\n`;
}

function newStructureHitSummary(structureId) {
  return { structureId, hitCount: 0, damage: 0, firstHitSeconds: null, lastHitSeconds: null, bySquad: {} };
}

function normalizeStructureHits(summary) {
  return {
    structureId: summary.structureId,
    hitCount: summary.hitCount,
    damage: round(summary.damage),
    firstHitSeconds: nullableRound(summary.firstHitSeconds),
    lastHitSeconds: nullableRound(summary.lastHitSeconds),
    contributorSquadCount: Object.keys(summary.bySquad).length,
    bySquad: Object.fromEntries(Object.entries(summary.bySquad).map(([id, value]) => [id, {
      hitCount: value.hitCount,
      damage: round(value.damage),
      firstHitSeconds: nullableRound(value.firstHitSeconds),
      lastHitSeconds: nullableRound(value.lastHitSeconds),
    }])),
  };
}

function summarizeSquadHits(hits) {
  return {
    hitCount: hits.length,
    damage: round(hits.reduce((sum, hit) => sum + hit.damage, 0)),
    firstHitSeconds: hits.length ? round(hits[0].timeSeconds) : null,
    lastHitSeconds: hits.length ? round(hits.at(-1).timeSeconds) : null,
  };
}

function stationTimelineEntry(event, state) {
  const details = objectOrEmpty(event.details);
  return {
    timeSeconds: eventTime(event),
    tick: finiteNumber(event.tick),
    state,
    structureId: event.structureId ?? details.structureId ?? null,
    candidateId: details.candidateId ?? null,
    formationLayer: details.formationLayer ?? null,
    position: pointOrNull(details.position),
    waitingPosition: pointOrNull(details.waitingPosition),
    reason: details.reason ?? null,
    reassignmentTrigger: details.reassignmentTrigger ?? null,
    candidateCount: finiteNumber(details.candidateCount),
    rejectedCandidates: objectOrNull(details.rejectedCandidates),
  };
}

function eventResult(events) {
  const event = [...events].reverse().find((candidate) => candidate.kind === 'RESULT');
  return event ? { ...objectOrEmpty(event.details), elapsedSeconds: finiteNumber(event.details?.elapsedSeconds) ?? eventTime(event) } : null;
}

function compareTimedRecords(left, right) {
  return eventTime(left) - eventTime(right) || (left.sequence ?? 0) - (right.sequence ?? 0);
}

function eventTime(event) {
  return finiteNumber(event?.timeSeconds) ?? (finiteNumber(event?.tick) ?? 0) * 0.05;
}

function snapshotTime(snapshot) {
  return finiteNumber(snapshot?.combatTimer?.elapsedSeconds)
    ?? finiteNumber(snapshot?.combatElapsedSeconds)
    ?? finiteNumber(snapshot?.phaseTimer?.elapsedSeconds)
    ?? (finiteNumber(snapshot?.tick) ?? 0) * (finiteNumber(snapshot?.fixedStepSeconds) ?? 0.05);
}

function snapshotKey(snapshot) {
  return `${snapshot?.matchId ?? ''}:${snapshot?.snapshotSequence ?? snapshot?.tick ?? ''}`;
}

function pickBuildIdentity(snapshot) {
  const fields = ['modeId', 'configId', 'configVersion', 'rulesBuildId', 'rulesBuildHash', 'bundleId', 'bundleHash', 'mapId', 'layoutId', 'mapLayoutVersion', 'contentHash', 'mapHash'];
  return Object.fromEntries(fields.map((field) => [field, snapshot?.[field] ?? null]));
}

function isDefenderSquad(squadId, factions) {
  return factions.get(squadId) === 'RED' || squadId.startsWith('red-');
}

function inferFaction(squadId) {
  if (squadId.startsWith('blue-')) return 'BLUE';
  if (squadId.startsWith('red-')) return 'RED';
  return 'UNKNOWN';
}

function uniquePoints(points) {
  const seen = new Set();
  return points.filter((point) => {
    const key = `${point.x},${point.y}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function pointOrNull(value) {
  if (!value || !Number.isFinite(Number(value.x)) || !Number.isFinite(Number(value.y))) return null;
  return { x: Number(value.x), y: Number(value.y) };
}

function objectOrEmpty(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function objectOrNull(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function finiteNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function stringOrNull(value) {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function unwrapSnapshot(payload) {
  return payload?.snapshot ?? payload;
}

function resolveMaybe(base, path) {
  return resolve(base, path);
}

function round(value) {
  return Math.round((finiteNumber(value) ?? 0) * 1_000) / 1_000;
}

function nullableRound(value) {
  return finiteNumber(value) === null ? null : round(value);
}

function formatSeconds(value) {
  return finiteNumber(value) === null ? 'NOT_AVAILABLE' : `${round(value).toFixed(3)} s`;
}

function fail(message) {
  process.stderr.write(`${message}\n\n${HELP}`);
  process.exit(1);
}

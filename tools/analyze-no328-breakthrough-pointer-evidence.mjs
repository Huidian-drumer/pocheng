#!/usr/bin/env node

/**
 * Read-only post-run analysis for NO328 breakthrough pointer evidence.
 *
 * Usage:
 *   node tools/analyze-no328-breakthrough-pointer-evidence.mjs \
 *     --evidence <WindowsPointerAcceptance evidence directory> \
 *     [--output <analysis.json>]
 *
 * Required inputs in the evidence directory:
 *   BREAKTHROUGH_RUNTIME_EVENTS.jsonl
 *   FINAL_SNAPSHOT_PATH_A_MAIN_SHIELD_ARCHER.json (or FINAL_SNAPSHOT_A.json)
 *   FINAL_SNAPSHOT_PATH_B_MAIN_FEINT_FLANK.json (or FINAL_SNAPSHOT_B.json)
 *   FINAL_SNAPSHOT_PATH_C_RALLY_DIRECT_CORE.json (or FINAL_SNAPSHOT_C.json)
 *
 * The script never contacts the bridge and never mutates gameplay evidence.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const PATHS = Object.freeze([
  {
    key: 'A',
    pathId: 'PATH_A_MAIN_SHIELD_ARCHER',
    exactNames: ['FINAL_SNAPSHOT_PATH_A_MAIN_SHIELD_ARCHER.json', 'FINAL_SNAPSHOT_A.json'],
    pattern: /^FINAL_SNAPSHOT_(?:PATH_)?A(?:_|\.)/i,
  },
  {
    key: 'B',
    pathId: 'PATH_B_MAIN_FEINT_FLANK',
    exactNames: ['FINAL_SNAPSHOT_PATH_B_MAIN_FEINT_FLANK.json', 'FINAL_SNAPSHOT_B.json'],
    pattern: /^FINAL_SNAPSHOT_(?:PATH_)?B(?:_|\.)/i,
  },
  {
    key: 'C',
    pathId: 'PATH_C_RALLY_DIRECT_CORE',
    exactNames: ['FINAL_SNAPSHOT_PATH_C_RALLY_DIRECT_CORE.json', 'FINAL_SNAPSHOT_C.json'],
    pattern: /^FINAL_SNAPSHOT_(?:PATH_)?C(?:_|\.)/i,
  },
]);

const argv = parseArguments(process.argv.slice(2));
if (argv.help) {
  printUsage();
  process.exit(0);
}
if (!argv.evidence) fail('Missing required --evidence <directory>.');

const evidenceDirectory = resolve(argv.evidence);
const eventPath = join(evidenceDirectory, 'BREAKTHROUGH_RUNTIME_EVENTS.jsonl');
if (!existsSync(eventPath)) fail(`Missing runtime event log: ${eventPath}`);

const snapshotFiles = discoverSnapshotFiles(evidenceDirectory);
const snapshots = PATHS.map((definition) => {
  const file = snapshotFiles.get(definition.key);
  if (!file) fail(`Missing final snapshot for path ${definition.key} (${definition.pathId}).`);
  const snapshot = unwrapSnapshot(readJson(file), file);
  validateFinalSnapshot(snapshot, definition.pathId, file);
  return { definition, file, snapshot };
});

const rawEvents = readJsonLines(eventPath);
const deduplicatedEvents = deduplicateEvents(rawEvents);
const eventsByMatch = groupBy(deduplicatedEvents, (event) => requireText(event.matchId, 'event.matchId'));
const snapshotMatchIds = new Set(snapshots.map(({ snapshot }) => snapshot.matchId));
const warnings = [];
const matches = snapshots.map(({ definition, file, snapshot }) => {
  const events = [...(eventsByMatch.get(snapshot.matchId) ?? [])]
    .sort((left, right) => number(left.sequence) - number(right.sequence));
  if (events.length === 0) warnings.push(`${definition.pathId}: no matching runtime events were found.`);
  return analyzeMatch(definition, file, snapshot, events, warnings);
});

const unmatchedEvents = deduplicatedEvents.filter((event) => !snapshotMatchIds.has(event.matchId));
const output = {
  schemaVersion: '1.0.0',
  analysisType: 'NO328_BREAKTHROUGH_POINTER_EVIDENCE_ANALYSIS',
  generatedAt: new Date().toISOString(),
  evidenceDirectory,
  readOnlyAnalysis: true,
  sources: {
    runtimeEvents: fileDescriptor(eventPath, rawEvents.length),
    finalSnapshots: snapshots.map(({ definition, file, snapshot }) => ({
      pathKey: definition.key,
      pathId: definition.pathId,
      matchId: snapshot.matchId,
      ...fileDescriptor(file),
    })),
  },
  integrity: {
    rawEventRecords: rawEvents.length,
    uniqueEventRecords: deduplicatedEvents.length,
    duplicateEventRecordsIgnored: rawEvents.length - deduplicatedEvents.length,
    unmatchedEventRecords: unmatchedEvents.length,
    unmatchedMatchIds: unique(unmatchedEvents.map((event) => event.matchId)).sort(),
    warnings,
  },
  matches,
};

const outputPath = argv.output === '-'
  ? null
  : resolve(argv.output ?? join(evidenceDirectory, 'NO328_BREAKTHROUGH_MATCH_ANALYSIS.json'));
const serialized = `${JSON.stringify(output, null, 2)}\n`;
if (outputPath) {
  writeFileSync(outputPath, serialized, 'utf8');
  process.stdout.write(`${outputPath}\n`);
} else {
  process.stdout.write(serialized);
}

function analyzeMatch(definition, snapshotFile, snapshot, events, globalWarnings) {
  const resultEvent = first(events, (event) => event.kind === 'RESULT');
  const result = snapshot.result ?? resultEvent?.details ?? null;
  const resultTime = finiteOrNull(result?.elapsedSeconds)
    ?? finiteOrNull(resultEvent?.timeSeconds)
    ?? finiteOrNull(snapshot.combatTimer?.elapsedSeconds)
    ?? finiteOrNull(snapshot.phaseTimer?.elapsedSeconds);
  const tower = snapshot.structures.find((entry) => entry.structureId === 'TOWER_01') ?? null;
  const core = snapshot.structures.find((entry) => entry.structureId === 'CORE_01') ?? null;
  const towerHits = events.filter((event) => event.kind === 'STRUCTURE_HIT' && event.structureId === 'TOWER_01');
  const coreHits = events.filter((event) => event.kind === 'STRUCTURE_HIT' && event.structureId === 'CORE_01');
  const towerProjectileHits = events.filter((event) => event.kind === 'TOWER_PROJECTILE_HIT');
  const towerFirstFire = first(events, (event) => event.kind === 'TOWER_PROJECTILE_LAUNCHED');
  const towerDestroyed = first(events,
    (event) => event.kind === 'STRUCTURE_DESTROYED' && event.structureId === 'TOWER_01');
  const towerFirstHit = towerHits[0] ?? null;
  const coreFirstHit = coreHits[0] ?? null;
  const rallyEvents = events.filter((event) => event.kind === 'RALLY_USED');
  const eventIntegrity = analyzeEventIntegrity(events);
  if (eventIntegrity.missingSequenceRanges.length > 0) {
    globalWarnings.push(`${definition.pathId}: runtime event sequence contains gaps.`);
  }

  const units = Array.isArray(snapshot.units) ? snapshot.units : [];
  const squads = uniqueSquads(units);
  const survivingPlayer = squads.filter((squad) => squad.faction === 'BLUE' && squad.alive);
  const survivingDefender = squads.filter((squad) => squad.faction === 'RED' && squad.alive);
  const towerDamageFromEvents = sum(towerHits, appliedStructureDamage);
  const towerDamageFromSnapshot = tower
    ? Math.max(0, number(tower.maxHp) - number(tower.hp))
    : null;
  const towerDamageDelta = towerDamageFromSnapshot === null
    ? null
    : round(towerDamageFromEvents - towerDamageFromSnapshot);
  if (towerDamageDelta !== null && Math.abs(towerDamageDelta) > 0.001) {
    globalWarnings.push(
      `${definition.pathId}: tower event damage differs from final HP delta by ${towerDamageDelta}.`,
    );
  }

  const fireEndpoint = towerDestroyed ?? resultEvent ?? (resultTime === null
    ? null
    : { tick: snapshot.tick, timeSeconds: resultTime, kind: 'FINAL_SNAPSHOT' });
  const fireEndpointKind = towerDestroyed ? 'TOWER_DESTROYED' : fireEndpoint ? 'MATCH_RESULT' : null;

  return {
    pathKey: definition.key,
    pathId: definition.pathId,
    matchId: snapshot.matchId,
    finalSnapshotFile: basename(snapshotFile),
    eventIntegrity,
    result: {
      phase: snapshot.phase,
      reason: result?.reason ?? null,
      elapsedSeconds: resultTime,
      towerStatus: result?.towerStatus ?? tower?.status ?? null,
      coreRemainingHp: finiteOrNull(result?.coreRemainingHp) ?? finiteOrNull(core?.hp),
    },
    losses: {
      playerSquads: finiteOrNull(result?.playerSquadLosses),
      defenderSquads: finiteOrNull(result?.defenderSquadLosses),
    },
    survivingSquadHp: {
      player: {
        scope: 'OWN_FACTION_IN_FINAL_PRESENTATION_SNAPSHOT',
        squads: survivingPlayer,
      },
      defender: {
        scope: 'VISIBLE_ENEMY_FACTION_ONLY_MAY_BE_INCOMPLETE',
        squads: survivingDefender,
      },
    },
    tower: {
      status: tower?.status ?? null,
      maxHp: finiteOrNull(tower?.maxHp),
      finalHp: finiteOrNull(tower?.hp),
      cumulativeDamage: {
        appliedFromRuntimeEvents: round(towerDamageFromEvents),
        impliedByFinalSnapshot: towerDamageFromSnapshot === null ? null : round(towerDamageFromSnapshot),
        difference: towerDamageDelta,
      },
      damageDealtToPlayer: {
        appliedFromProjectileHitEvents: round(sum(
          towerProjectileHits,
          (event) => number(event.details?.damage),
        )),
        targetSquads: unique(towerProjectileHits.map((event) => event.targetSquadId).filter(Boolean)),
      },
      firstFire: eventPoint(towerFirstFire),
      destroyed: eventPoint(towerDestroyed),
      firstFireToDestroyedOrResult: towerFirstFire && fireEndpoint ? {
        endpoint: fireEndpointKind,
        seconds: durationBetween(towerFirstFire, fireEndpoint),
      } : null,
      firstHit: eventPoint(towerFirstHit),
      firstHitToDestroyedSeconds: towerFirstHit && towerDestroyed
        ? durationBetween(towerFirstHit, towerDestroyed)
        : null,
      playerAssaultWindow: towerHits.length > 0 ? {
        firstHit: eventPoint(towerHits[0]),
        lastHit: eventPoint(towerHits[towerHits.length - 1]),
        seconds: durationBetween(towerHits[0], towerHits[towerHits.length - 1]),
      } : null,
      projectileLaunchCount: count(events, (event) => event.kind === 'TOWER_PROJECTILE_LAUNCHED'),
      projectileHitCount: towerProjectileHits.length,
    },
    core: {
      status: core?.status ?? null,
      maxHp: finiteOrNull(core?.maxHp),
      finalHp: finiteOrNull(core?.hp),
      firstHit: eventPoint(coreFirstHit),
      cumulativeAppliedDamageFromRuntimeEvents: round(sum(coreHits, appliedStructureDamage)),
    },
    rally: {
      used: rallyEvents.length > 0,
      count: rallyEvents.length,
      events: rallyEvents.map((event) => ({
        ...eventPoint(event),
        structureId: event.structureId ?? null,
        acceptedSquadCount: finiteOrNull(event.details?.acceptedSquadCount),
      })),
    },
    majorMovementCombatConstraintPhases: buildMajorPhases(events),
  };
}

function buildMajorPhases(events) {
  const candidates = events
    .filter((event) => event.kind === 'ORDER_CHANGED' || event.kind === 'ATTACK_STARTED')
    .map((event) => ({ event, category: classifyOrderOrAttack(event) }))
    .filter((entry) => entry.category !== null);
  const byCategory = groupBy(candidates, (entry) => entry.category);
  const phases = [];
  for (const [category, entries] of byCategory) {
    const ordered = [...entries].sort((left, right) => eventTime(left.event) - eventTime(right.event)
      || number(left.event.sequence) - number(right.event.sequence));
    let segment = [];
    for (const entry of ordered) {
      const previous = segment[segment.length - 1];
      if (previous && eventTime(entry.event) - eventTime(previous.event) > 1.5) {
        phases.push(summarizePhase(category, segment));
        segment = [];
      }
      segment.push(entry);
    }
    if (segment.length > 0) phases.push(summarizePhase(category, segment));
  }
  return phases.sort((left, right) => left.startTimeSeconds - right.startTimeSeconds
    || left.category.localeCompare(right.category));
}

function classifyOrderOrAttack(event) {
  const source = String(event.details?.source ?? '');
  const reason = String(event.details?.reason ?? '');
  if (event.kind === 'ATTACK_STARTED') {
    if (event.structureId === 'TOWER_01') return 'TOWER_ASSAULT';
    if (event.structureId === 'CORE_01') return 'CORE_ASSAULT';
    return 'LOCAL_SQUAD_ENGAGEMENT';
  }
  if (/PURSUIT|RETURN_TO_TASK|TARGET_INVALID|LOCAL_PURSUIT/.test(reason)
    || /return-to/.test(source)) return 'PURSUIT_LIMIT_OR_RETURN';
  if (/unreachable|blocked|rejected/i.test(`${source} ${reason}`)) return 'BLOCKED_OR_UNREACHABLE';
  if (source === 'rally') return 'RALLY_REDIRECT';
  if (source === 'strategic-task') return 'STRATEGIC_ADVANCE';
  if (source === 'reserve-response') return 'DEFENDER_RESPONSE';
  if (source === 'defender-assignment') return 'DEFENDER_ASSIGNMENT_MOVEMENT';
  if (source === 'structure-station') return 'STRUCTURE_ATTACK_POSITION';
  if (/hold/i.test(source) || event.details?.order === 'HOLD') return 'HOLDING';
  return 'OTHER_ORDER_CHANGE';
}

function summarizePhase(category, entries) {
  const events = entries.map((entry) => entry.event);
  const start = events[0];
  const end = events[events.length - 1];
  return {
    category,
    startTick: finiteOrNull(start.tick),
    endTick: finiteOrNull(end.tick),
    startTimeSeconds: round(eventTime(start)),
    endTimeSeconds: round(eventTime(end)),
    durationSeconds: round(Math.max(0, eventTime(end) - eventTime(start))),
    eventCount: events.length,
    squadIds: unique(events.map((event) => event.squadId).filter(Boolean)).sort(),
    targets: unique(events.flatMap(eventTargets)).sort(),
    sources: unique(events.map((event) => event.details?.source).filter(Boolean)).sort(),
    reasons: unique(events.map((event) => event.details?.reason).filter(Boolean)).sort(),
  };
}

function eventTargets(event) {
  const targets = [];
  if (event.structureId) targets.push(event.structureId);
  if (event.targetSquadId) targets.push(event.targetSquadId);
  if (event.details?.strategicTarget) targets.push(String(event.details.strategicTarget));
  const point = event.details?.target;
  if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) {
    targets.push(`POINT(${round(point.x)},${round(point.y)})`);
  }
  return targets;
}

function analyzeEventIntegrity(events) {
  if (events.length === 0) {
    return { eventCount: 0, firstSequence: null, lastSequence: null, missingSequenceRanges: [] };
  }
  const sequences = unique(events.map((event) => number(event.sequence))).sort((a, b) => a - b);
  const missing = [];
  for (let index = 1; index < sequences.length; index += 1) {
    if (sequences[index] > sequences[index - 1] + 1) {
      missing.push({ from: sequences[index - 1] + 1, to: sequences[index] - 1 });
    }
  }
  return {
    eventCount: events.length,
    firstSequence: sequences[0],
    lastSequence: sequences[sequences.length - 1],
    missingSequenceRanges: missing,
  };
}

function uniqueSquads(units) {
  const byId = new Map();
  for (const unit of units) {
    if (!unit?.squadId) continue;
    const prior = byId.get(unit.squadId);
    const candidate = {
      squadId: unit.squadId,
      faction: unit.faction ?? null,
      role: unit.role ?? null,
      alive: unit.alive === true,
      hp: finiteOrNull(unit.hp),
      maxHp: finiteOrNull(unit.maxHp),
      hpRatio: Number.isFinite(unit.hp) && Number.isFinite(unit.maxHp) && unit.maxHp > 0
        ? round(unit.hp / unit.maxHp)
        : null,
      memberPresentationCount: 1,
    };
    if (!prior) byId.set(unit.squadId, candidate);
    else prior.memberPresentationCount += 1;
  }
  return [...byId.values()].sort((left, right) => left.faction.localeCompare(right.faction)
    || left.squadId.localeCompare(right.squadId));
}

function appliedStructureDamage(event) {
  const before = finiteOrNull(event.details?.hpBefore);
  const after = finiteOrNull(event.details?.hpAfter);
  if (before !== null && after !== null) return Math.max(0, before - after);
  return Math.max(0, finiteOrNull(event.details?.damage) ?? 0);
}

function eventPoint(event) {
  if (!event) return null;
  return {
    sequence: finiteOrNull(event.sequence),
    tick: finiteOrNull(event.tick),
    timeSeconds: finiteOrNull(event.timeSeconds),
    attackId: event.attackId ?? null,
    squadId: event.squadId ?? null,
    targetSquadId: event.targetSquadId ?? null,
  };
}

function durationBetween(start, end) {
  return round(Math.max(0, eventTime(end) - eventTime(start)));
}

function eventTime(event) {
  return finiteOrNull(event?.timeSeconds) ?? 0;
}

function discoverSnapshotFiles(directory) {
  const names = readdirSync(directory).filter((name) => /^FINAL_SNAPSHOT_.*\.json$/i.test(name));
  const result = new Map();
  for (const definition of PATHS) {
    const exact = definition.exactNames.find((name) => names.includes(name));
    const matches = exact ? [exact] : names.filter((name) => definition.pattern.test(name));
    if (matches.length > 1) fail(`Ambiguous final snapshots for path ${definition.key}: ${matches.join(', ')}`);
    if (matches[0]) result.set(definition.key, join(directory, matches[0]));
  }
  return result;
}

function validateFinalSnapshot(snapshot, pathId, file) {
  requireText(snapshot.matchId, `${basename(file)}.matchId`);
  if (snapshot.phase !== 'RESULT') fail(`${basename(file)} for ${pathId} is not a RESULT snapshot.`);
  if (!snapshot.result || typeof snapshot.result !== 'object') {
    fail(`${basename(file)} for ${pathId} has no authoritative result.`);
  }
  if (!Array.isArray(snapshot.structures)) fail(`${basename(file)} has no structures array.`);
  if (!Array.isArray(snapshot.units)) fail(`${basename(file)} has no presentation units array.`);
}

function unwrapSnapshot(value, file) {
  const snapshot = value?.snapshot ?? value;
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    fail(`Invalid snapshot JSON object: ${file}`);
  }
  return snapshot;
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    fail(`Cannot parse JSON ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function readJsonLines(path) {
  const lines = readFileSync(path, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
  const records = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!lines[index].trim()) continue;
    try {
      const value = JSON.parse(lines[index]);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('record is not an object');
      records.push(value);
    } catch (error) {
      fail(`Invalid JSONL at ${path}:${index + 1}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return records;
}

function deduplicateEvents(events) {
  const byIdentity = new Map();
  for (const event of events) {
    const key = `${requireText(event.matchId, 'event.matchId')}:${number(event.sequence)}`;
    const existing = byIdentity.get(key);
    if (existing && JSON.stringify(existing) !== JSON.stringify(event)) {
      fail(`Conflicting duplicate runtime event ${key}.`);
    }
    byIdentity.set(key, event);
  }
  return [...byIdentity.values()];
}

function fileDescriptor(path, records = undefined) {
  const bytes = readFileSync(path);
  return {
    file: basename(path),
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes: bytes.byteLength,
    ...(records === undefined ? {} : { records }),
  };
}

function parseArguments(args) {
  const result = { evidence: null, output: null, help: false };
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--help' || argument === '-h') result.help = true;
    else if (argument === '--evidence') result.evidence = requireArgumentValue(args, ++index, argument);
    else if (argument === '--output') result.output = requireArgumentValue(args, ++index, argument);
    else fail(`Unknown argument: ${argument}`);
  }
  return result;
}

function requireArgumentValue(args, index, name) {
  if (index >= args.length || args[index].startsWith('--')) fail(`${name} requires a value.`);
  return args[index];
}

function printUsage() {
  process.stdout.write(
    'Usage: node tools/analyze-no328-breakthrough-pointer-evidence.mjs --evidence <directory> [--output <file|->]\n',
  );
}

function groupBy(values, selector) {
  const groups = new Map();
  for (const value of values) {
    const key = selector(value);
    const bucket = groups.get(key) ?? [];
    bucket.push(value);
    groups.set(key, bucket);
  }
  return groups;
}

function first(values, predicate) {
  return values.find(predicate) ?? null;
}

function count(values, predicate) {
  return values.filter(predicate).length;
}

function sum(values, selector) {
  return values.reduce((total, value) => total + selector(value), 0);
}

function unique(values) {
  return [...new Set(values)];
}

function requireText(value, label) {
  if (typeof value !== 'string' || value.length === 0) fail(`${label} must be a non-empty string.`);
  return value;
}

function finiteOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function number(value) {
  const parsed = finiteOrNull(value);
  if (parsed === null) fail(`Expected a finite number, received ${String(value)}.`);
  return parsed;
}

function round(value) {
  return Number(value.toFixed(3));
}

function fail(message) {
  process.stderr.write(`NO328 evidence analysis error: ${message}\n`);
  process.exit(1);
}

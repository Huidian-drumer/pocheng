#!/usr/bin/env node

/**
 * Read-only evidence summarizer for V1_NO328_COMBAT_FRONTAGE_AND_READABILITY_REPAIR.
 *
 * The analyzer reads files already captured by the Windows pointer acceptance
 * harness. It never contacts the gameplay bridge and never changes gameplay,
 * snapshots, events, screenshots, or videos.
 *
 * Usage:
 *   node tools/analyze-no328-combat-frontage-repair-evidence.mjs \
 *     --evidence <WindowsPointerAcceptance directory> \
 *     [--json <output.json|->] [--markdown <output.md|->]
 */

import { createHash } from 'node:crypto';
import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, resolve } from 'node:path';

const PATHS = Object.freeze([
  {
    key: 'A',
    pathId: 'PATH_A_MAIN_SHIELD_ARCHER',
    finalNames: ['FINAL_SNAPSHOT_A.json', 'FINAL_SNAPSHOT_PATH_A_MAIN_SHIELD_ARCHER.json'],
    coreNames: ['CORE_ENGAGEMENT_SNAPSHOT_A.json'],
  },
  {
    key: 'B',
    pathId: 'PATH_B_MAIN_FEINT_FLANK',
    finalNames: ['FINAL_SNAPSHOT_B.json', 'FINAL_SNAPSHOT_PATH_B_MAIN_FEINT_FLANK.json'],
    coreNames: ['CORE_ENGAGEMENT_SNAPSHOT_B.json'],
  },
  {
    key: 'C',
    pathId: 'PATH_C_RALLY_DIRECT_CORE',
    finalNames: ['FINAL_SNAPSHOT_C.json', 'FINAL_SNAPSHOT_PATH_C_RALLY_DIRECT_CORE.json'],
    coreNames: ['CORE_ENGAGEMENT_SNAPSHOT_C.json'],
  },
]);

const argv = parseArguments(process.argv.slice(2));
if (argv.help) {
  printUsage();
  process.exit(0);
}
if (!argv.evidence) fail('Missing required --evidence <directory>.');

const evidenceDirectory = resolve(argv.evidence);
if (!existsSync(evidenceDirectory) || !statSync(evidenceDirectory).isDirectory()) {
  fail(`Evidence directory does not exist: ${evidenceDirectory}`);
}

const eventPath = join(evidenceDirectory, 'BREAKTHROUGH_RUNTIME_EVENTS.jsonl');
if (!existsSync(eventPath)) fail(`Missing runtime event log: ${eventPath}`);

const acceptancePath = optionalExisting(evidenceDirectory, 'BREAKTHROUGH_POINTER_ACCEPTANCE.json');
const actionPath = optionalExisting(evidenceDirectory, 'BREAKTHROUGH_POINTER_ACTIONS.jsonl');
const acceptance = acceptancePath ? readJson(acceptancePath) : null;
const pointerActions = actionPath ? readJsonLines(actionPath) : [];
const rawEvents = readJsonLines(eventPath);
const deduplicatedEvents = deduplicateEvents(rawEvents);
const eventsByMatch = groupBy(deduplicatedEvents, (event) => requireText(event.matchId, 'event.matchId'));
const warnings = [];

const inputs = PATHS.map((definition) => {
  const finalPath = firstExisting(evidenceDirectory, definition.finalNames);
  if (!finalPath) fail(`Missing final RESULT snapshot for path ${definition.key}.`);
  const finalSnapshot = unwrapSnapshot(readJson(finalPath), finalPath);
  validateFinalSnapshot(finalSnapshot, definition.pathId, finalPath);
  const corePath = firstExisting(evidenceDirectory, definition.coreNames);
  const coreSnapshot = corePath ? unwrapSnapshot(readJson(corePath), corePath) : null;
  return { definition, finalPath, finalSnapshot, corePath, coreSnapshot };
});

const finalMatchIds = new Set(inputs.map((input) => input.finalSnapshot.matchId));
const matches = inputs.map((input) => analyzeMatch(
  input,
  [...(eventsByMatch.get(input.finalSnapshot.matchId) ?? [])]
    .sort((left, right) => numeric(left.sequence) - numeric(right.sequence)),
  pointerActions.filter((entry) => entry.pathId === input.definition.pathId),
  warnings,
));

const unmatchedEvents = deduplicatedEvents.filter((event) => !finalMatchIds.has(event.matchId));
const identity = analyzeIdentity(inputs.map((input) => input.finalSnapshot));
if (!identity.consistent) warnings.push('A/B/C identity fields are not identical; inspect identity.differences.');
const stationIntegrity = analyzeStationIntegrity(matches);
if (stationIntegrity.concurrentCandidateConflicts.length > 0) {
  warnings.push('At least one station candidate was concurrently assigned to multiple squads.');
}
if (stationIntegrity.concurrentExactPositionConflicts.length > 0) {
  warnings.push('Different station candidate IDs produced a concurrently assigned exact-position overlap.');
}
if (stationIntegrity.releaseMismatches.length > 0) {
  warnings.push('At least one station release did not match the active candidate reservation.');
}
const bcComparison = compareBAndC(matches);

const output = {
  schemaVersion: '1.0.0',
  analysisType: 'NO328_COMBAT_FRONTAGE_REPAIR_WINDOWS_EVIDENCE_ANALYSIS',
  generatedAt: new Date().toISOString(),
  evidenceDirectory,
  readOnlyAnalysis: true,
  provenance: {
    evidenceClassification: acceptance?.evidenceClassification ?? null,
    executionLabel: acceptance?.executionLabel ?? null,
    inputContract: acceptance?.inputContract ?? null,
    observationContract: acceptance?.observationContract ?? acceptance?.bridgeContract ?? null,
    directGameplayApiMutationUsed: acceptance?.directGameplayApiMutationUsed ?? null,
    directButtonOnClickUsed: acceptance?.directButtonOnClickUsed ?? null,
    acceptanceStatus: acceptance?.status ?? null,
    acceptanceFailure: acceptance?.failure ?? null,
  },
  sources: {
    runtimeEvents: fileDescriptor(eventPath, rawEvents.length),
    pointerActions: actionPath ? fileDescriptor(actionPath, pointerActions.length) : null,
    acceptance: acceptancePath ? fileDescriptor(acceptancePath) : null,
    finalSnapshots: inputs.map((input) => ({
      pathKey: input.definition.key,
      pathId: input.definition.pathId,
      matchId: input.finalSnapshot.matchId,
      ...fileDescriptor(input.finalPath),
    })),
    coreEngagementSnapshots: inputs.map((input) => input.corePath ? ({
      pathKey: input.definition.key,
      matchId: input.coreSnapshot?.matchId ?? null,
      ...fileDescriptor(input.corePath),
    }) : ({ pathKey: input.definition.key, file: null })),
  },
  integrity: {
    rawEventRecords: rawEvents.length,
    uniqueEventRecords: deduplicatedEvents.length,
    duplicateEventRecordsIgnored: rawEvents.length - deduplicatedEvents.length,
    unmatchedEventRecords: unmatchedEvents.length,
    unmatchedMatchIds: unique(unmatchedEvents.map((event) => event.matchId).filter(Boolean)).sort(),
    stationReservations: stationIntegrity,
    warnings,
  },
  identity,
  bcFairComparison: bcComparison,
  matches,
  interpretationLimits: [
    'This is deterministic post-run evidence analysis, not a player playtest or product sign-off.',
    'Path evidence contains deployment coordinates, gameplay order targets, reserved structure stations, and runtime-reported station pathDistance. The event stream does not contain a continuous per-tick movement polyline.',
    'Final presentation snapshots contain living presented units. Defender remaining HP can be incomplete when enemies are dead or not visible; authoritative loss counts come from RESULT/SQUAD_DIED.',
    'Performance numbers are intentionally not inferred by this analyzer.',
  ],
};

const jsonPath = outputPath(argv.json, join(evidenceDirectory, 'NO328_COMBAT_FRONTAGE_REPAIR_MATCH_ANALYSIS.json'));
const markdownPath = outputPath(argv.markdown, join(evidenceDirectory, 'NO328_COMBAT_FRONTAGE_REPAIR_MATCH_ANALYSIS.md'));
const jsonText = `${JSON.stringify(output, null, 2)}\n`;
const markdownText = renderMarkdown(output);
writeOutput(jsonPath, jsonText, 'JSON');
writeOutput(markdownPath, markdownText, 'Markdown');

function analyzeMatch(input, events, actions, globalWarnings) {
  const { definition, finalPath, finalSnapshot, corePath, coreSnapshot } = input;
  if (events.length === 0) globalWarnings.push(`${definition.pathId}: no matching runtime events.`);
  if (coreSnapshot && coreSnapshot.matchId !== finalSnapshot.matchId) {
    globalWarnings.push(`${definition.pathId}: core snapshot matchId differs from final snapshot.`);
  }

  const resultEvent = first(events, (event) => event.kind === 'RESULT');
  const result = finalSnapshot.result ?? resultEvent?.details ?? null;
  const resultTime = finite(result?.elapsedSeconds)
    ?? finite(resultEvent?.timeSeconds)
    ?? finite(finalSnapshot.combatTimer?.elapsedSeconds)
    ?? finite(finalSnapshot.phaseTimer?.elapsedSeconds);
  const structures = Array.isArray(finalSnapshot.structures) ? finalSnapshot.structures : [];
  const tower = structures.find((entry) => entry.structureId === 'TOWER_01') ?? null;
  const core = structures.find((entry) => entry.structureId === 'CORE_01') ?? null;

  const towerAssaultHits = filterStructure(events, 'STRUCTURE_HIT', 'TOWER_01');
  const coreAssaultHits = filterStructure(events, 'STRUCTURE_HIT', 'CORE_01');
  const towerLaunches = filterStructure(events, 'TOWER_PROJECTILE_LAUNCHED', 'TOWER_01');
  const towerProjectileHits = filterStructure(events, 'TOWER_PROJECTILE_HIT', 'TOWER_01');
  const towerDestroyed = first(events,
    (event) => event.kind === 'STRUCTURE_DESTROYED' && event.structureId === 'TOWER_01');
  const coreDestroyed = first(events,
    (event) => event.kind === 'STRUCTURE_DESTROYED' && event.structureId === 'CORE_01');
  const rallyEvents = events.filter((event) => event.kind === 'RALLY_USED');
  const deployEvents = events.filter((event) => event.kind === 'PLAYER_DEPLOYED');
  const rejectionEvents = events.filter((event) => event.kind === 'COMMAND_REJECTED');
  const deathEvents = events.filter((event) => event.kind === 'SQUAD_DIED');
  const finalSquads = aggregatePresentedSquads(finalSnapshot.units);
  const eventIntegrity = analyzeEventIntegrity(events);
  if (eventIntegrity.missingSequenceRanges.length > 0) {
    globalWarnings.push(`${definition.pathId}: runtime event sequence contains gaps.`);
  }

  const station = analyzeStations(events, deployEvents, finalSnapshot, coreSnapshot);
  if (station.assignmentCount === 0) {
    globalWarnings.push(`${definition.pathId}: no STRUCTURE_STATION_ASSIGNED evidence was captured.`);
  }
  const routeEvidence = analyzeRoutes(events, deployEvents, station.perSquad);
  const damage = analyzeDamage(events, finalSquads);
  const towerDamageEvents = sum(towerAssaultHits, appliedDamage);
  const towerDamageSnapshot = tower
    ? Math.max(0, numeric(tower.maxHp) - numeric(tower.hp))
    : null;
  const coreDamageEvents = sum(coreAssaultHits, appliedDamage);
  const coreDamageSnapshot = core
    ? Math.max(0, numeric(core.maxHp) - numeric(core.hp))
    : null;

  const firstTowerActivity = earliestEvent([towerLaunches[0], towerAssaultHits[0]]);
  const lastTowerActivity = latestEvent([
    towerLaunches.at(-1),
    towerProjectileHits.at(-1),
    towerAssaultHits.at(-1),
    towerDestroyed,
  ]);
  const resultPoint = resultEvent ?? (resultTime === null ? null : {
    tick: finalSnapshot.tick,
    timeSeconds: resultTime,
    sequence: null,
  });

  return {
    pathKey: definition.key,
    pathId: definition.pathId,
    matchId: finalSnapshot.matchId,
    finalSnapshotFile: basename(finalPath),
    coreEngagementSnapshotFile: corePath ? basename(corePath) : null,
    eventIntegrity,
    identity: snapshotIdentity(finalSnapshot),
    result: {
      phase: finalSnapshot.phase,
      reason: result?.reason ?? null,
      elapsedSeconds: roundOrNull(resultTime),
      towerStatus: result?.towerStatus ?? tower?.status ?? null,
      coreRemainingHp: finite(result?.coreRemainingHp) ?? finite(core?.hp),
    },
    squads: {
      authoritativeLossCounts: {
        player: finite(result?.playerSquadLosses),
        defender: finite(result?.defenderSquadLosses),
      },
      deathsFromEvents: {
        player: deathEvents.filter((event) => factionOf(event.squadId) === 'BLUE').map(deathRecord),
        defender: deathEvents.filter((event) => factionOf(event.squadId) === 'RED').map(deathRecord),
      },
      finalPresentedLiving: {
        player: finalSquads.filter((squad) => squad.faction === 'BLUE' && squad.alive),
        defender: finalSquads.filter((squad) => squad.faction === 'RED' && squad.alive),
        defenderScope: 'VISIBLE_PRESENTATION_ONLY_MAY_BE_INCOMPLETE',
      },
    },
    damage,
    deployment: {
      accepted: deployEvents.map(deploymentRecord),
      rejected: rejectionEvents.map((event) => ({
        ...eventPoint(event),
        reason: event.details?.reason ?? null,
        commandId: event.details?.commandId ?? null,
      })),
      pointerGroundClicks: actions
        .filter((action) => /POINTER_CLICK$/.test(String(action.kind))
          && /^deploy/i.test(String(action.details?.pointName ?? action.details?.plannedPointName ?? '')))
        .map((action) => ({
          recordedAt: action.recordedAt ?? null,
          actionIndex: finite(action.actionIndex),
          label: action.label ?? null,
          pointName: action.details?.pointName ?? action.details?.plannedPointName ?? null,
          clientPosition: action.details?.position
            ? { x: finite(action.details.position.clientX), y: finite(action.details.position.clientY) }
            : null,
        })),
    },
    tower: {
      status: tower?.status ?? null,
      maxHp: finite(tower?.maxHp),
      finalHp: finite(tower?.hp),
      damageTaken: {
        hitCount: towerAssaultHits.length,
        fromEvents: round(towerDamageEvents),
        fromFinalHpDelta: towerDamageSnapshot === null ? null : round(towerDamageSnapshot),
        delta: towerDamageSnapshot === null ? null : round(towerDamageEvents - towerDamageSnapshot),
        firstHit: eventPoint(towerAssaultHits[0]),
        lastHit: eventPoint(towerAssaultHits.at(-1)),
        underAttackSeconds: duration(towerAssaultHits[0], towerAssaultHits.at(-1)),
      },
      offense: {
        launchCount: towerLaunches.length,
        hitCount: towerProjectileHits.length,
        damageToPlayer: round(sum(towerProjectileHits, appliedDamage)),
        targets: unique(towerProjectileHits
          .map((event) => event.targetSquadId ?? event.squadId)
          .filter(Boolean)).sort(),
        firstLaunch: eventPoint(towerLaunches[0]),
        lastLaunch: eventPoint(towerLaunches.at(-1)),
        lastHit: eventPoint(towerProjectileHits.at(-1)),
        observedFireSpanSeconds: duration(towerLaunches[0], towerProjectileHits.at(-1) ?? towerLaunches.at(-1)),
      },
      destroyed: eventPoint(towerDestroyed),
      observedEngagementEnvelope: firstTowerActivity && lastTowerActivity ? {
        start: eventPoint(firstTowerActivity),
        end: eventPoint(lastTowerActivity),
        seconds: duration(firstTowerActivity, lastTowerActivity),
        definition: 'earliest tower launch/player hit through latest launch/projectile hit/player hit/destruction',
      } : null,
      firstActivityToDestroyedOrResultSeconds: firstTowerActivity
        ? duration(firstTowerActivity, towerDestroyed ?? resultPoint)
        : null,
    },
    core: {
      status: core?.status ?? null,
      maxHp: finite(core?.maxHp),
      finalHp: finite(core?.hp),
      hitCount: coreAssaultHits.length,
      damageFromEvents: round(coreDamageEvents),
      damageFromFinalHpDelta: coreDamageSnapshot === null ? null : round(coreDamageSnapshot),
      firstHit: eventPoint(coreAssaultHits[0]),
      lastHit: eventPoint(coreAssaultHits.at(-1)),
      assaultSeconds: duration(coreAssaultHits[0], coreAssaultHits.at(-1)),
      destroyed: eventPoint(coreDestroyed),
    },
    rally: {
      used: rallyEvents.length > 0,
      count: rallyEvents.length,
      events: rallyEvents.map((event) => ({
        ...eventPoint(event),
        structureId: event.structureId ?? event.details?.structureId ?? null,
        acceptedSquadCount: finite(event.details?.acceptedSquadCount),
      })),
    },
    stations: station,
    pathEvidence: routeEvidence,
  };
}

function analyzeStations(events, deployEvents, finalSnapshot, coreSnapshot) {
  const relevant = events.filter((event) => [
    'STRUCTURE_STATION_ASSIGNED',
    'STRUCTURE_STATION_RELEASED',
    'STRUCTURE_STATION_WAITING',
  ].includes(event.kind));
  const bySquad = groupBy(relevant.filter((event) => event.squadId), (event) => event.squadId);
  const deployBySquad = new Map(deployEvents.map((event) => [event.squadId, event]));
  const snapshotSquads = aggregatePresentedSquads(finalSnapshot.units);
  const roleBySquad = new Map(snapshotSquads.map((squad) => [squad.squadId, squad.role]));
  for (const event of deployEvents) roleBySquad.set(event.squadId, event.details?.role ?? roleBySquad.get(event.squadId));

  const squadIds = unique([
    ...deployEvents.map((event) => event.squadId),
    ...relevant.map((event) => event.squadId),
  ].filter(Boolean)).sort();

  const perSquad = squadIds.map((squadId) => {
    const timeline = [...(bySquad.get(squadId) ?? [])]
      .sort((left, right) => eventTime(left) - eventTime(right) || numeric(left.sequence) - numeric(right.sequence));
    const assignments = timeline.filter((event) => event.kind === 'STRUCTURE_STATION_ASSIGNED');
    const releases = timeline.filter((event) => event.kind === 'STRUCTURE_STATION_RELEASED');
    const waits = timeline.filter((event) => event.kind === 'STRUCTURE_STATION_WAITING');
    const waitRecords = waits.map((wait) => {
      const resolution = timeline.find((candidate) => numeric(candidate.sequence) > numeric(wait.sequence)
        && (candidate.kind === 'STRUCTURE_STATION_ASSIGNED'
          || candidate.kind === 'STRUCTURE_STATION_RELEASED'));
      return {
        ...eventPoint(wait),
        structureId: wait.structureId ?? wait.details?.structureId ?? null,
        reason: wait.details?.reason ?? null,
        resolvedBy: resolution?.kind ?? null,
        resolutionTimeSeconds: finite(resolution?.timeSeconds),
        waitSeconds: resolution ? duration(wait, resolution) : null,
      };
    });
    return {
      squadId,
      role: roleBySquad.get(squadId) ?? null,
      deployment: deployBySquad.has(squadId) ? deploymentRecord(deployBySquad.get(squadId)) : null,
      assignments: assignments.map(stationAssignmentRecord),
      waits: waitRecords,
      releases: releases.map(stationReleaseRecord),
      distinctCandidateIds: unique(assignments.map(stationCandidateId).filter(Boolean)).sort(),
      waitingCount: waits.length,
      totalResolvedWaitSeconds: round(sum(waitRecords, (entry) => entry.waitSeconds ?? 0)),
      stationPathDistanceTotal: round(sum(assignments, (event) => numeric(event.details?.pathDistance))),
    };
  });

  return {
    eventCount: relevant.length,
    assignmentCount: count(relevant, (event) => event.kind === 'STRUCTURE_STATION_ASSIGNED'),
    waitCount: count(relevant, (event) => event.kind === 'STRUCTURE_STATION_WAITING'),
    releaseCount: count(relevant, (event) => event.kind === 'STRUCTURE_STATION_RELEASED'),
    deployedSquadsWithoutAnyAssignment: squadIds
      .filter((squadId) => deployBySquad.has(squadId)
        && (bySquad.get(squadId) ?? []).every((event) => event.kind !== 'STRUCTURE_STATION_ASSIGNED')),
    assignmentsByStructure: summarizeAssignmentsByStructure(relevant),
    coreEngagementSnapshot: summarizeStationSnapshot(coreSnapshot),
    finalSnapshot: summarizeStationSnapshot(finalSnapshot),
    perSquad,
  };
}

function analyzeRoutes(events, deployments, stationSquads) {
  const stationBySquad = new Map(stationSquads.map((entry) => [entry.squadId, entry]));
  const moveEvents = events.filter((event) => event.kind === 'ORDER_CHANGED'
    && event.details?.order === 'MOVE'
    && event.squadId
    && factionOf(event.squadId) === 'BLUE');
  const movesBySquad = groupBy(moveEvents, (event) => event.squadId);
  return {
    evidenceScope: 'EVENT_DERIVED_WAYPOINTS_AND_RUNTIME_STATION_PATH_DISTANCE_NOT_CONTINUOUS_TRAJECTORY',
    squads: deployments.map((deployment) => {
      const squadId = deployment.squadId;
      const moves = compressMoves(movesBySquad.get(squadId) ?? []);
      const station = stationBySquad.get(squadId);
      return {
        squadId,
        role: deployment.details?.role ?? station?.role ?? null,
        deploymentZoneId: deployment.details?.zoneId ?? null,
        deploymentPosition: clonePointOrNull(deployment.details?.position),
        deploymentTimeSeconds: roundOrNull(eventTime(deployment)),
        commandedMoves: moves,
        assignedStructureSequence: station
          ? station.assignments.map((entry) => ({
            structureId: entry.structureId,
            candidateId: entry.candidateId,
            band: entry.band,
            position: entry.position,
            pathDistanceAtAssignment: entry.pathDistance,
            assignedAtSeconds: entry.timeSeconds,
          }))
          : [],
        commandedStationPathDistanceTotal: station?.stationPathDistanceTotal ?? 0,
      };
    }),
  };
}

function analyzeDamage(events, finalSquads) {
  const squadHits = events.filter((event) => event.kind === 'SQUAD_HIT');
  const towerHits = events.filter((event) => event.kind === 'TOWER_PROJECTILE_HIT');
  const playerSquadDamage = sum(squadHits
    .filter((event) => factionOf(event.squadId) === 'BLUE'
      && event.details?.sourceKind !== 'TOWER_01'), appliedDamage);
  const defenderSquadDamage = sum(squadHits
    .filter((event) => factionOf(event.squadId) === 'RED'), appliedDamage);
  const towerDamage = sum(towerHits
    .filter((event) => factionOf(event.targetSquadId ?? event.squadId) === 'BLUE'), appliedDamage);
  const playerFinalMissingHp = sum(finalSquads
    .filter((squad) => squad.faction === 'BLUE' && squad.alive),
  (squad) => Math.max(0, numeric(squad.maxHp) - numeric(squad.hp)));
  return {
    receivedByPlayer: {
      fromSquads: round(playerSquadDamage),
      fromTower: round(towerDamage),
      totalFromHitEvents: round(playerSquadDamage + towerDamage),
      livingSquadFinalMissingHp: round(playerFinalMissingHp),
    },
    receivedByDefenders: {
      fromSquads: round(defenderSquadDamage),
      note: 'Dead/non-visible defender final HP is not inferred from presentation snapshot.',
    },
  };
}

function analyzeStationIntegrity(matches) {
  const conflicts = [];
  const exactPositionConflicts = [];
  const releaseMismatches = [];
  let assignmentCount = 0;
  for (const match of matches) {
    const activeByCandidate = new Map();
    const events = match.stations.perSquad.flatMap((squad) => [
      ...squad.assignments.map((entry) => ({ ...entry, kind: 'ASSIGNED', squadId: squad.squadId })),
      ...squad.releases.map((entry) => ({ ...entry, kind: 'RELEASED', squadId: squad.squadId })),
    ]).sort((left, right) => numeric(left.sequence) - numeric(right.sequence));
    for (const event of events) {
      if (!event.candidateId) continue;
      if (event.kind === 'ASSIGNED') {
        assignmentCount += 1;
        const current = activeByCandidate.get(event.candidateId);
        if (current && current.squadId !== event.squadId) {
          conflicts.push({
            pathKey: match.pathKey,
            candidateId: event.candidateId,
            priorSquadId: current.squadId,
            newSquadId: event.squadId,
            sequence: event.sequence,
          });
        }
        for (const [activeCandidateId, active] of activeByCandidate) {
          if (active.squadId === event.squadId || activeCandidateId === event.candidateId) continue;
          if (pointsNear(active.position, event.position, 0.01)) {
            exactPositionConflicts.push({
              pathKey: match.pathKey,
              priorCandidateId: activeCandidateId,
              newCandidateId: event.candidateId,
              priorSquadId: active.squadId,
              newSquadId: event.squadId,
              position: event.position,
              sequence: event.sequence,
            });
          }
        }
        activeByCandidate.set(event.candidateId, event);
      } else {
        const current = activeByCandidate.get(event.candidateId);
        if (!current || current.squadId !== event.squadId) {
          releaseMismatches.push({
            pathKey: match.pathKey,
            candidateId: event.candidateId,
            releaseSquadId: event.squadId,
            activeSquadId: current?.squadId ?? null,
            sequence: event.sequence,
          });
        } else activeByCandidate.delete(event.candidateId);
      }
    }
  }
  return {
    assignmentCount,
    concurrentCandidateConflicts: conflicts,
    concurrentExactPositionConflicts: exactPositionConflicts,
    releaseMismatches,
    status: assignmentCount === 0 ? 'NOT_AVAILABLE' : conflicts.length === 0
      && exactPositionConflicts.length === 0
      && releaseMismatches.length === 0 ? 'PASS' : 'FAIL',
  };
}

function compareBAndC(matches) {
  const b = matches.find((match) => match.pathKey === 'B');
  const c = matches.find((match) => match.pathKey === 'C');
  if (!b || !c) return { status: 'NOT_AVAILABLE' };
  const bDeploy = b.deployment.accepted;
  const cDeploy = c.deployment.accepted;
  const countMatch = bDeploy.length === cDeploy.length;
  const entries = Array.from({ length: Math.max(bDeploy.length, cDeploy.length) }, (_, index) => {
    const left = bDeploy[index] ?? null;
    const right = cDeploy[index] ?? null;
    return {
      index: index + 1,
      b: left,
      c: right,
      sameSquad: Boolean(left && right && left.squadId === right.squadId),
      sameRole: Boolean(left && right && left.role === right.role),
      sameZone: Boolean(left && right && left.zoneId === right.zoneId),
      samePosition: Boolean(left && right && pointsNear(left.position, right.position, 0.01)),
      timeDeltaSecondsCMinusB: left && right
        ? round(numeric(right.timeSeconds) - numeric(left.timeSeconds))
        : null,
    };
  });
  const structuralMatch = countMatch && entries.every((entry) =>
    entry.sameSquad && entry.sameRole && entry.sameZone && entry.samePosition);
  const timingDeltas = entries.map((entry) => entry.timeDeltaSecondsCMinusB).filter(Number.isFinite);
  return {
    status: structuralMatch && c.rally.count === 1 && b.rally.count === 0
      ? 'DEPLOYMENT_MATCH_RALLY_IS_ONLY_DECLARED_INPUT_DIFFERENCE'
      : 'INPUT_DEVIATION_FOUND',
    deploymentCountMatch: countMatch,
    deploymentStructureMatch: structuralMatch,
    bRallyCount: b.rally.count,
    cRallyCount: c.rally.count,
    maximumAbsoluteDeploymentTimeDeltaSeconds: timingDeltas.length
      ? round(Math.max(...timingDeltas.map(Math.abs)))
      : null,
    entries,
    caveat: 'This comparison proves accepted deployment sequence/position/timing and rally count from runtime events; it does not assert identical downstream combat events.',
  };
}

function analyzeIdentity(snapshots) {
  const fields = [
    'modeId', 'configId', 'configVersion', 'rulesBuildId', 'rulesBuildHash',
    'mapId', 'layoutId', 'mapLayoutVersion', 'contentHash', 'mapHash',
    'bundleId', 'bundleHash', 'fixedStepSeconds',
  ];
  const values = Object.fromEntries(fields.map((field) => [
    field,
    unique(snapshots.map((snapshot) => snapshot[field]).filter((value) => value !== undefined)),
  ]));
  const differences = Object.fromEntries(Object.entries(values).filter(([, value]) => value.length !== 1));
  return {
    consistent: Object.keys(differences).length === 0,
    common: Object.fromEntries(Object.entries(values).map(([field, value]) => [
      field,
      value.length === 1 ? value[0] : null,
    ])),
    differences,
  };
}

function summarizeAssignmentsByStructure(events) {
  const assignments = events.filter((event) => event.kind === 'STRUCTURE_STATION_ASSIGNED');
  return [...groupBy(assignments, (event) => event.structureId ?? event.details?.structureId ?? 'UNKNOWN')]
    .map(([structureId, values]) => ({
      structureId,
      assignmentCount: values.length,
      meleeCount: count(values, (event) => event.details?.band === 'MELEE'),
      rangedCount: count(values, (event) => event.details?.band === 'RANGED'),
      uniqueCandidates: unique(values.map(stationCandidateId).filter(Boolean)).sort(),
      squads: unique(values.map((event) => event.squadId).filter(Boolean)).sort(),
    }))
    .sort((left, right) => left.structureId.localeCompare(right.structureId));
}

function summarizeStationSnapshot(snapshot) {
  if (!snapshot) return null;
  const tasks = Array.isArray(snapshot.rally?.squadTasks) ? snapshot.rally.squadTasks : [];
  return {
    matchId: snapshot.matchId ?? null,
    tick: finite(snapshot.tick),
    timeSeconds: finite(snapshot.combatTimer?.elapsedSeconds) ?? finite(snapshot.phaseTimer?.elapsedSeconds),
    tasks: tasks.map((task) => ({
      squadId: task.squadId ?? null,
      structureId: task.structureId ?? null,
      stationId: task.stationId ?? null,
      station: clonePointOrNull(task.station),
      waitingForStation: task.waitingForStation ?? null,
    })),
  };
}

function compressMoves(events) {
  const result = [];
  for (const event of events) {
    const candidate = {
      ...eventPoint(event),
      source: event.details?.source ?? null,
      target: clonePointOrNull(event.details?.target),
      structureId: event.details?.structureId ?? null,
      stationId: event.details?.attackStationId ?? null,
      stationBand: event.details?.stationBand ?? null,
    };
    const prior = result.at(-1);
    if (prior
      && prior.source === candidate.source
      && prior.structureId === candidate.structureId
      && prior.stationId === candidate.stationId
      && pointsNear(prior.target, candidate.target, 0.001)) {
      prior.lastSequence = candidate.sequence;
      prior.lastTimeSeconds = candidate.timeSeconds;
      prior.repeatCount += 1;
    } else result.push({ ...candidate, lastSequence: candidate.sequence, lastTimeSeconds: candidate.timeSeconds, repeatCount: 1 });
  }
  return result;
}

function aggregatePresentedSquads(units) {
  const byId = new Map();
  for (const unit of Array.isArray(units) ? units : []) {
    if (!unit?.squadId) continue;
    const current = byId.get(unit.squadId);
    if (!current) {
      byId.set(unit.squadId, {
        squadId: unit.squadId,
        faction: unit.faction ?? factionOf(unit.squadId),
        role: unit.role ?? null,
        alive: unit.alive === true,
        hp: finite(unit.hp),
        maxHp: finite(unit.maxHp),
        hpRatio: finite(unit.hp) !== null && numeric(unit.maxHp) > 0
          ? round(numeric(unit.hp) / numeric(unit.maxHp))
          : null,
        presentationMemberCount: 1,
      });
    } else current.presentationMemberCount += 1;
  }
  return [...byId.values()].sort((left, right) =>
    String(left.faction).localeCompare(String(right.faction))
      || left.squadId.localeCompare(right.squadId));
}

function deploymentRecord(event) {
  return {
    ...eventPoint(event),
    squadId: event.squadId ?? event.details?.squadId ?? null,
    role: event.details?.role ?? null,
    zoneId: event.details?.zoneId ?? null,
    position: clonePointOrNull(event.details?.position),
    strategicTarget: event.details?.strategicTarget ?? null,
  };
}

function stationAssignmentRecord(event) {
  return {
    ...eventPoint(event),
    candidateId: stationCandidateId(event),
    structureId: event.structureId ?? event.details?.structureId ?? null,
    role: event.details?.role ?? null,
    band: event.details?.band ?? null,
    position: clonePointOrNull(event.details?.position),
    pathDistance: roundOrNull(finite(event.details?.pathDistance)),
  };
}

function stationReleaseRecord(event) {
  return {
    ...eventPoint(event),
    candidateId: stationCandidateId(event),
    structureId: event.structureId ?? event.details?.structureId ?? null,
    role: event.details?.role ?? null,
    band: event.details?.band ?? null,
    position: clonePointOrNull(event.details?.position),
    reason: event.details?.reason ?? null,
  };
}

function stationCandidateId(event) {
  return event.details?.candidateId ?? event.details?.attackStationId ?? null;
}

function deathRecord(event) {
  return { ...eventPoint(event), squadId: event.squadId ?? null };
}

function snapshotIdentity(snapshot) {
  return {
    modeId: snapshot.modeId ?? null,
    configId: snapshot.configId ?? null,
    configVersion: snapshot.configVersion ?? null,
    rulesBuildId: snapshot.rulesBuildId ?? null,
    rulesBuildHash: snapshot.rulesBuildHash ?? null,
    mapId: snapshot.mapId ?? null,
    layoutId: snapshot.layoutId ?? null,
    mapLayoutVersion: snapshot.mapLayoutVersion ?? null,
    mapHash: snapshot.mapHash ?? snapshot.contentHash ?? null,
    bundleId: snapshot.bundleId ?? null,
    bundleHash: snapshot.bundleHash ?? null,
  };
}

function analyzeEventIntegrity(events) {
  if (events.length === 0) return {
    eventCount: 0,
    firstSequence: null,
    lastSequence: null,
    missingSequenceRanges: [],
  };
  const sequences = unique(events.map((event) => numeric(event.sequence))).sort((a, b) => a - b);
  const missing = [];
  for (let index = 1; index < sequences.length; index += 1) {
    if (sequences[index] > sequences[index - 1] + 1) {
      missing.push({ from: sequences[index - 1] + 1, to: sequences[index] - 1 });
    }
  }
  return {
    eventCount: events.length,
    firstSequence: sequences[0],
    lastSequence: sequences.at(-1),
    missingSequenceRanges: missing,
  };
}

function renderMarkdown(report) {
  const lines = [];
  lines.push('# NO328 战斗正面与可读性修复：A/B/C 证据汇总');
  lines.push('');
  lines.push(`生成时间：${report.generatedAt}`);
  lines.push(`证据目录：\`${report.evidenceDirectory}\``);
  lines.push('');
  lines.push('> 本文件由只读分析器从 Windows Player 的最终快照、运行时事件和指针动作生成。它不是人工试玩结论，也不代替产品视觉/体验签核。');
  lines.push('');
  lines.push('## 1. 身份与完整性');
  lines.push('');
  const id = report.identity.common;
  lines.push('| 项目 | 值 |');
  lines.push('|---|---|');
  lines.push(`| Identity 一致 | ${report.identity.consistent ? '是' : '否'} |`);
  lines.push(`| 配置 | ${md(id.configId)} @ ${md(id.configVersion)} |`);
  lines.push(`| 规则 | ${md(id.rulesBuildId)} / ${md(id.rulesBuildHash)} |`);
  lines.push(`| 地图 | ${md(id.mapId)} / ${md(id.mapLayoutVersion)} / ${md(id.mapHash)} |`);
  lines.push(`| Gameplay bundle | ${md(id.bundleHash)} |`);
  lines.push(`| Fixed step | ${formatNumber(id.fixedStepSeconds)}s |`);
  lines.push(`| 唯一事件 / 原始事件 | ${report.integrity.uniqueEventRecords} / ${report.integrity.rawEventRecords} |`);
  lines.push(`| 站位并发完整性 | ${report.integrity.stationReservations.status} |`);
  lines.push(`| 指针验收 | ${md(report.provenance.acceptanceStatus)} / ${md(report.provenance.evidenceClassification)} |`);
  lines.push('');

  lines.push('## 2. A/B/C 结果');
  lines.push('');
  lines.push('| 路径 | 结果 | 用时 | 玩家/守军损失 | 玩家总受伤 | 塔命中/伤害 | 塔受击/伤害 | 核心首次受击 | 集结 |');
  lines.push('|---|---|---:|---:|---:|---:|---:|---:|---|');
  for (const match of report.matches) {
    lines.push(`| ${match.pathKey} | ${md(match.result.reason)} | ${formatSeconds(match.result.elapsedSeconds)} | ${formatNumber(match.squads.authoritativeLossCounts.player)} / ${formatNumber(match.squads.authoritativeLossCounts.defender)} | ${formatNumber(match.damage.receivedByPlayer.totalFromHitEvents)} | ${match.tower.offense.hitCount} / ${formatNumber(match.tower.offense.damageToPlayer)} | ${match.tower.damageTaken.hitCount} / ${formatNumber(match.tower.damageTaken.fromEvents)} | ${formatSeconds(match.core.firstHit?.timeSeconds)} | ${match.rally.used ? `是（${match.rally.count}）` : '否'} |`);
  }
  lines.push('');

  lines.push('## 3. 塔与核心时序');
  lines.push('');
  lines.push('| 路径 | 塔终态/HP | 开火区间 | 塔受攻击区间 | 交战包络 | 核心攻击区间 |');
  lines.push('|---|---|---|---|---|---|');
  for (const match of report.matches) {
    lines.push(`| ${match.pathKey} | ${md(match.tower.status)} / ${formatNumber(match.tower.finalHp)} | ${eventRange(match.tower.offense.firstLaunch, match.tower.offense.lastHit)} | ${eventRange(match.tower.damageTaken.firstHit, match.tower.damageTaken.lastHit)} | ${formatSeconds(match.tower.observedEngagementEnvelope?.seconds)} | ${eventRange(match.core.firstHit, match.core.lastHit)} |`);
  }
  lines.push('');

  lines.push('## 4. 存活小队 HP');
  lines.push('');
  for (const match of report.matches) {
    lines.push(`### ${match.pathKey}`);
    lines.push('');
    lines.push('| 小队 | 职业 | HP / Max |');
    lines.push('|---|---|---:|');
    const squads = match.squads.finalPresentedLiving.player;
    if (squads.length === 0) lines.push('| 无存活表现小队 | - | - |');
    for (const squad of squads) {
      lines.push(`| ${md(squad.squadId)} | ${md(squad.role)} | ${formatNumber(squad.hp)} / ${formatNumber(squad.maxHp)} |`);
    }
    lines.push('');
  }

  lines.push('## 5. 结构攻击站位与等待');
  lines.push('');
  for (const match of report.matches) {
    lines.push(`### ${match.pathKey}`);
    lines.push('');
    lines.push('| 小队 | 职业 | 投放区 | 站位序列（目标 / 前后排 / ID / 坐标 / pathDistance） | 等待 | 释放 |');
    lines.push('|---|---|---|---|---:|---:|');
    for (const squad of match.stations.perSquad) {
      const stationText = squad.assignments.length > 0
        ? squad.assignments.map((entry) => `${entry.structureId}/${entry.band}/${entry.candidateId}/${pointText(entry.position)}/${formatNumber(entry.pathDistance)}`).join('<br>')
        : '无事件';
      lines.push(`| ${md(squad.squadId)} | ${md(squad.role)} | ${md(squad.deployment?.zoneId)} | ${stationText} | ${squad.waitingCount} | ${squad.releases.length} |`);
    }
    lines.push('');
    lines.push(`- 站位事件：分配 ${match.stations.assignmentCount}，等待 ${match.stations.waitCount}，释放 ${match.stations.releaseCount}。`);
    lines.push('- 路径口径：仅报告运行时 station assignment 的 `pathDistance` 和事件目标；没有逐 tick 连续轨迹时不推断完整移动曲线。');
    lines.push('');
  }

  lines.push('## 6. B/C 公平输入复核');
  lines.push('');
  lines.push(`- 结果：\`${report.bcFairComparison.status}\``);
  lines.push(`- 投放结构相同：${yesNo(report.bcFairComparison.deploymentStructureMatch)}`);
  lines.push(`- 最大投放时序偏差：${formatSeconds(report.bcFairComparison.maximumAbsoluteDeploymentTimeDeltaSeconds)}`);
  lines.push(`- B/C 集结次数：${formatNumber(report.bcFairComparison.bRallyCount)} / ${formatNumber(report.bcFairComparison.cRallyCount)}`);
  lines.push('');
  lines.push('| # | 小队 | 职业同 | 区域同 | 坐标同 | C-B 时差 |');
  lines.push('|---:|---|---|---|---|---:|');
  for (const entry of report.bcFairComparison.entries ?? []) {
    lines.push(`| ${entry.index} | ${md(entry.b?.squadId ?? entry.c?.squadId)} | ${yesNo(entry.sameRole)} | ${yesNo(entry.sameZone)} | ${yesNo(entry.samePosition)} | ${formatSeconds(entry.timeDeltaSecondsCMinusB)} |`);
  }
  lines.push('');

  lines.push('## 7. 投放拒绝与屏幕输入证据');
  lines.push('');
  for (const match of report.matches) {
    const reasons = match.deployment.rejected.map((entry) => entry.reason).filter(Boolean);
    lines.push(`- ${match.pathKey}：成功投放 ${match.deployment.accepted.length}；拒绝 ${match.deployment.rejected.length}${reasons.length ? `（${reasons.join('、')}）` : ''}；记录的出兵区地面指针点击 ${match.deployment.pointerGroundClicks.length}。`);
  }
  lines.push('');

  lines.push('## 8. 分析边界与警告');
  lines.push('');
  for (const limit of report.interpretationLimits) lines.push(`- ${limit}`);
  if (report.integrity.warnings.length === 0) lines.push('- 未产生额外分析警告。');
  else for (const warning of report.integrity.warnings) lines.push(`- 警告：${warning}`);
  lines.push('');
  lines.push('该汇总只陈述捕获证据；`PRODUCT_VISUAL_REVIEW` 与真人 `PRODUCT_EXPERIENCE` 仍应由用户审核。');
  lines.push('');
  return `${lines.join('\n')}\n`;
}

function filterStructure(events, kind, structureId) {
  return events.filter((event) => event.kind === kind && event.structureId === structureId);
}

function eventPoint(event) {
  if (!event) return null;
  return {
    sequence: finite(event.sequence),
    tick: finite(event.tick),
    timeSeconds: roundOrNull(finite(event.timeSeconds)),
    squadId: event.squadId ?? null,
    targetSquadId: event.targetSquadId ?? null,
    attackId: event.attackId ?? null,
  };
}

function appliedDamage(event) {
  const before = finite(event?.details?.hpBefore);
  const after = finite(event?.details?.hpAfter);
  if (before !== null && after !== null) return Math.max(0, before - after);
  return Math.max(0, finite(event?.details?.damage) ?? finite(event?.details?.resolvedDamage) ?? 0);
}

function earliestEvent(events) {
  return events.filter(Boolean).sort((left, right) => eventTime(left) - eventTime(right))[0] ?? null;
}

function latestEvent(events) {
  return events.filter(Boolean).sort((left, right) => eventTime(right) - eventTime(left))[0] ?? null;
}

function duration(start, end) {
  if (!start || !end) return null;
  return round(Math.max(0, eventTime(end) - eventTime(start)));
}

function eventTime(event) {
  return finite(event?.timeSeconds) ?? 0;
}

function factionOf(squadId) {
  if (typeof squadId !== 'string') return null;
  if (squadId.startsWith('blue-')) return 'BLUE';
  if (squadId.startsWith('red-')) return 'RED';
  return null;
}

function pointsNear(left, right, epsilon) {
  if (!left || !right) return left === right;
  return Math.abs(numeric(left.x) - numeric(right.x)) <= epsilon
    && Math.abs(numeric(left.y) - numeric(right.y)) <= epsilon;
}

function clonePointOrNull(value) {
  if (!value || finite(value.x) === null || finite(value.y) === null) return null;
  return { x: round(numeric(value.x)), y: round(numeric(value.y)) };
}

function firstExisting(directory, names) {
  for (const name of names) {
    const path = join(directory, name);
    if (existsSync(path)) return path;
  }
  return null;
}

function optionalExisting(directory, name) {
  const path = join(directory, name);
  return existsSync(path) ? path : null;
}

function validateFinalSnapshot(snapshot, pathId, file) {
  requireText(snapshot.matchId, `${basename(file)}.matchId`);
  if (snapshot.phase !== 'RESULT') fail(`${basename(file)} for ${pathId} is not a RESULT snapshot.`);
  if (!snapshot.result || typeof snapshot.result !== 'object') {
    fail(`${basename(file)} for ${pathId} has no authoritative result.`);
  }
  if (!Array.isArray(snapshot.structures)) fail(`${basename(file)} has no structures array.`);
  if (!Array.isArray(snapshot.units)) fail(`${basename(file)} has no units array.`);
}

function unwrapSnapshot(value, file) {
  const snapshot = value?.snapshot ?? value;
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    fail(`Invalid snapshot object: ${file}`);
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
      fail(`Invalid JSONL ${path}:${index + 1}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return records;
}

function deduplicateEvents(events) {
  const byIdentity = new Map();
  for (const event of events) {
    const key = `${requireText(event.matchId, 'event.matchId')}:${numeric(event.sequence)}`;
    const prior = byIdentity.get(key);
    if (prior && JSON.stringify(prior) !== JSON.stringify(event)) {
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
  const result = { evidence: null, json: null, markdown: null, help: false };
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--help' || argument === '-h') result.help = true;
    else if (argument === '--evidence') result.evidence = requireArgumentValue(args, ++index, argument);
    else if (argument === '--json') result.json = requireArgumentValue(args, ++index, argument);
    else if (argument === '--markdown') result.markdown = requireArgumentValue(args, ++index, argument);
    else fail(`Unknown argument: ${argument}`);
  }
  return result;
}

function outputPath(argument, fallback) {
  return argument === '-' ? null : resolve(argument ?? fallback);
}

function writeOutput(path, value, label) {
  if (path) {
    writeFileSync(path, value, 'utf8');
    process.stdout.write(`${label}: ${path}\n`);
  } else process.stdout.write(value);
}

function requireArgumentValue(args, index, name) {
  if (index >= args.length || args[index].startsWith('--')) fail(`${name} requires a value.`);
  return args[index];
}

function printUsage() {
  process.stdout.write([
    'Usage:',
    '  node tools/analyze-no328-combat-frontage-repair-evidence.mjs --evidence <directory>',
    '    [--json <output.json|->] [--markdown <output.md|->]',
    '',
    'Defaults write JSON and Markdown summaries inside the evidence directory.',
    'Use explicit output paths when validating against preserved historical evidence.',
    '',
  ].join('\n'));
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

function unique(values) {
  return [...new Set(values)];
}

function first(values, predicate) {
  return values.find(predicate) ?? null;
}

function count(values, predicate) {
  return values.filter(predicate).length;
}

function sum(values, selector) {
  return values.reduce((total, value) => total + numeric(selector(value)), 0);
}

function finite(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function numeric(value) {
  return finite(value) ?? 0;
}

function round(value) {
  return Math.round(numeric(value) * 1000) / 1000;
}

function roundOrNull(value) {
  return value === null || value === undefined ? null : round(value);
}

function requireText(value, label) {
  if (typeof value !== 'string' || value.length === 0) fail(`Missing ${label}.`);
  return value;
}

function md(value) {
  return value === null || value === undefined || value === '' ? 'NOT_AVAILABLE' : `\`${String(value)}\``;
}

function formatNumber(value) {
  return finite(value) === null ? 'NOT_AVAILABLE' : String(round(value));
}

function formatSeconds(value) {
  return finite(value) === null ? 'NOT_AVAILABLE' : `${round(value)}s`;
}

function yesNo(value) {
  return value === true ? '是' : value === false ? '否' : 'NOT_AVAILABLE';
}

function pointText(point) {
  return point ? `(${formatNumber(point.x)}, ${formatNumber(point.y)})` : 'NOT_AVAILABLE';
}

function eventRange(start, end) {
  if (!start || !end) return 'NOT_AVAILABLE';
  return `${formatSeconds(start.timeSeconds)} → ${formatSeconds(end.timeSeconds)}（${formatSeconds(duration(start, end))}）`;
}

function fail(message) {
  process.stderr.write(`ERROR: ${message}\n`);
  process.exit(1);
}


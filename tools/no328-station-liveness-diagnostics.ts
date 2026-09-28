import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { G1_ROLE_DEFINITIONS } from '../src/game/g1/roleDefinitions';
import type { GameplayRole, Point } from '../src/game/g1/types';
import { NO328_BREAKTHROUGH_MAP } from '../src/game/breakthrough/BreakthroughMap';
import { BreakthroughRuntime } from '../src/game/breakthrough/BreakthroughRuntime';
import type { BreakthroughDeploymentZoneId } from '../src/game/breakthrough/types';

const output = resolve(process.argv[2] ?? '_tmp/NO328_STATION_LIVENESS_DIAGNOSTICS.json');
const scenario = process.argv[3] === 'A_NORMAL' ? 'A_NORMAL' : 'C_RALLY';
const runtime = new BreakthroughRuntime({ map: NO328_BREAKTHROUGH_MAP });
runtime.startEarly();

const deploymentPlan: readonly Readonly<{
  role: GameplayRole;
  zoneId: BreakthroughDeploymentZoneId;
  position: Point;
  ticksAfter: number;
}>[] = scenario === 'A_NORMAL'
  ? [
    { role: 'shield', zoneId: 'DEPLOY_MAIN', position: { x: 506.018, y: 202.05 }, ticksAfter: 20 },
    { role: 'archer', zoneId: 'DEPLOY_MAIN', position: { x: 535.631, y: 202.118 }, ticksAfter: 24 },
    { role: 'archer', zoneId: 'DEPLOY_MAIN', position: { x: 506.018, y: 202.05 }, ticksAfter: 20 },
    { role: 'infantry', zoneId: 'DEPLOY_MAIN', position: { x: 491.174, y: 227.829 }, ticksAfter: 20 },
    { role: 'spearman', zoneId: 'DEPLOY_MAIN', position: { x: 476.406, y: 201.982 }, ticksAfter: 20 },
    { role: 'infantry', zoneId: 'DEPLOY_MAIN', position: { x: 491.25, y: 176.202 }, ticksAfter: 24 },
  ]
  : [
    { role: 'shield', zoneId: 'DEPLOY_MAIN', position: { x: 500.8, y: 198.2 }, ticksAfter: 20 },
    { role: 'archer', zoneId: 'DEPLOY_MAIN', position: { x: 530.8, y: 198.2 }, ticksAfter: 20 },
    { role: 'infantry', zoneId: 'DEPLOY_MAIN', position: { x: 485.8, y: 224.181 }, ticksAfter: 20 },
    { role: 'spearman', zoneId: 'DEPLOY_FLANK', position: { x: 189.1, y: 611.9 }, ticksAfter: 20 },
    { role: 'archer', zoneId: 'DEPLOY_FLANK', position: { x: 219.1, y: 611.9 }, ticksAfter: 20 },
    { role: 'infantry', zoneId: 'DEPLOY_FLANK', position: { x: 204.1, y: 637.881 }, ticksAfter: 24 },
  ];

for (const [index, deployment] of deploymentPlan.entries()) {
  if (runtime.getSnapshot().selectedRole !== deployment.role) {
    const selection = runtime.selectDeploymentRole(deployment.role);
    if (!selection.accepted) throw new Error(`Selection failed at deployment ${index + 1}: ${selection.reason}`);
  }
  const deployed = runtime.deploySelectedAt(
    deployment.zoneId,
    deployment.position,
    `station-liveness:deploy:${index + 1}`,
  );
  if (!deployed.accepted) throw new Error(`Deployment ${index + 1} failed: ${deployed.reason}`);
  step(deployment.ticksAfter);
}

const rallyBegin = scenario === 'C_RALLY' ? runtime.beginRallySelection() : null;
const rallyCore = rallyBegin?.accepted ? runtime.chooseRallyTarget('CORE_01') : null;
if (scenario === 'C_RALLY' && !rallyCore?.accepted) {
  throw new Error(`Core rally failed: ${rallyCore?.reason ?? rallyBegin?.reason}`);
}

let defendersAllDeadTick: number | null = null;
let firstCoreHitTick: number | null = null;
let maxArrivedMelee = 0;
let maxArrivedRanged = 0;
let maximumConcurrentReservations = 0;
let stationOverlapViolations = 0;
const maximumContinuousWaitTicks = new Map<string, number>();

for (let index = 0; index < 3_001 && runtime.getSnapshot().phase !== 'RESULT'; index += 1) {
  runtime.step();
  const snapshot = runtime.getSnapshot();
  if (defendersAllDeadTick === null
    && snapshot.squads.every((squad) => squad.faction !== 'RED' || !squad.alive)) {
    defendersAllDeadTick = snapshot.tick;
  }
  if (firstCoreHitTick === null) {
    firstCoreHitTick = runtime.getEvents(0).events
      .find((event) => event.kind === 'STRUCTURE_HIT' && event.structureId === 'CORE_01')?.tick ?? null;
  }
  const arrived = snapshot.tasks.filter((task) => task.strategicTarget === 'CORE_01'
    && task.station
    && distance(task.actualPosition, task.station) <= 2.000001);
  maxArrivedMelee = Math.max(maxArrivedMelee,
    arrived.filter((task) => task.stationFormationLayer === 'MELEE_FRONT').length);
  maxArrivedRanged = Math.max(maxArrivedRanged,
    arrived.filter((task) => task.stationFormationLayer === 'RANGED_REAR').length);
  const reserved = snapshot.tasks.filter((task) => task.station !== null);
  maximumConcurrentReservations = Math.max(maximumConcurrentReservations, reserved.length);
  for (let left = 0; left < reserved.length; left += 1) {
    for (let right = left + 1; right < reserved.length; right += 1) {
      const leftSquad = snapshot.squads.find((squad) => squad.squadId === reserved[left].squadId);
      const rightSquad = snapshot.squads.find((squad) => squad.squadId === reserved[right].squadId);
      if (!leftSquad || !rightSquad || !reserved[left].station || !reserved[right].station) continue;
      const clearance = G1_ROLE_DEFINITIONS[leftSquad.role].radius
        + G1_ROLE_DEFINITIONS[rightSquad.role].radius + 4;
      if (distance(reserved[left].station!, reserved[right].station!) < clearance - 1e-6) {
        stationOverlapViolations += 1;
      }
    }
  }
  for (const task of snapshot.tasks) {
    if (task.waitingSinceTick === null) continue;
    maximumContinuousWaitTicks.set(task.squadId, Math.max(
      maximumContinuousWaitTicks.get(task.squadId) ?? 0,
      snapshot.tick - task.waitingSinceTick,
    ));
  }
}

const snapshot = runtime.getSnapshot();
const events = runtime.getEvents(0).events;
const structureHits = events.filter((event) => event.kind === 'STRUCTURE_HIT');
const coreHits = structureHits.filter((event) => event.structureId === 'CORE_01');
const coreAssignments = events.filter((event) =>
  event.kind === 'STRUCTURE_STATION_ASSIGNED' && event.structureId === 'CORE_01');
const result = {
  schemaVersion: 1,
  purpose: 'R5_FRONTAGE_CAPACITY_HEADLESS_REGRESSION_NOT_WINDOWS_ACCEPTANCE',
  scenario,
  identity: {
    rulesBuildId: snapshot.rulesBuildId,
    rulesBuildHash: snapshot.rulesBuildHash,
    mapLayoutVersion: snapshot.mapLayoutVersion,
    mapHash: snapshot.mapHash,
    configId: snapshot.configId,
    configVersion: snapshot.configVersion,
    fixedStepSeconds: snapshot.fixedStepSeconds,
  },
  input: {
    deploymentPlan,
    rally: { begin: rallyBegin, choose: rallyCore },
  },
  outcome: {
    phase: snapshot.phase,
    result: snapshot.result,
    defendersAllDeadTick,
    firstCoreHitTick,
    nonCombatGapAfterDefendersSeconds: defendersAllDeadTick === null || firstCoreHitTick === null
      ? null
      : Math.max(0, firstCoreHitTick - defendersAllDeadTick) * snapshot.fixedStepSeconds,
    maximumConcurrentReservations,
    maxArrivedMelee,
    maxArrivedRanged,
    stationOverlapViolations,
    coreContributorSquadIds: [...new Set(coreHits.map((event) => event.squadId))].sort(),
    coreHitCount: coreHits.length,
    rangedFallbackAssignmentCount: coreAssignments
      .filter((event) => event.details?.formationLayer === 'RANGED_FRONT_FALLBACK').length,
  },
  squads: snapshot.tasks.map((task) => ({
    ...task,
    maximumContinuousWaitSeconds: (maximumContinuousWaitTicks.get(task.squadId) ?? 0)
      * snapshot.fixedStepSeconds,
    towerHitCount: structureHits.filter((event) =>
      event.squadId === task.squadId && event.structureId === 'TOWER_01').length,
    coreHitCount: coreHits.filter((event) => event.squadId === task.squadId).length,
  })),
  stationEvents: events.filter((event) => event.kind.startsWith('STRUCTURE_STATION_')),
};

mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
process.stdout.write(`${JSON.stringify({ output, outcome: result.outcome }, null, 2)}\n`);

function step(count: number): void {
  for (let index = 0; index < count; index += 1) runtime.step();
}

function distance(left: Readonly<Point>, right: Readonly<Point>): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

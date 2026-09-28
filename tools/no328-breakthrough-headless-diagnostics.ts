import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { isGroundPointWalkable } from '../src/game/g1/groundNavigation';
import { G1_ROLE_DEFINITIONS } from '../src/game/g1/roleDefinitions';
import type { GameplayRole, Point } from '../src/game/g1/types';
import { NO328_BREAKTHROUGH_B0 } from '../src/game/breakthrough/BreakthroughB0Config';
import { NO328_BREAKTHROUGH_MAP } from '../src/game/breakthrough/BreakthroughMap';
import { BreakthroughRuntime } from '../src/game/breakthrough/BreakthroughRuntime';
import type {
  BreakthroughDeploymentZoneId,
  BreakthroughEvent,
  BreakthroughStructureId,
} from '../src/game/breakthrough/types';

interface DeploymentPlanEntry {
  readonly role: GameplayRole;
  readonly zoneId: BreakthroughDeploymentZoneId;
}

interface Scenario {
  readonly scenarioId: string;
  readonly description: string;
  readonly deployments: readonly DeploymentPlanEntry[];
  readonly rallyTarget?: BreakthroughStructureId;
}

const scenarios: readonly Scenario[] = [
  {
    scenarioId: 'PATH_A_MAIN_SHIELD_ARCHER_THEN_ALL',
    description: '主路先盾兵、弓兵，随后六队全部投入主路。',
    deployments: [
      { role: 'shield', zoneId: 'DEPLOY_MAIN' },
      { role: 'archer', zoneId: 'DEPLOY_MAIN' },
      { role: 'infantry', zoneId: 'DEPLOY_MAIN' },
      { role: 'spearman', zoneId: 'DEPLOY_MAIN' },
      { role: 'archer', zoneId: 'DEPLOY_MAIN' },
      { role: 'infantry', zoneId: 'DEPLOY_MAIN' },
    ],
  },
  {
    scenarioId: 'MAIN_AND_FLANK_COMBINED',
    description: '三队主路牵制，三队从侧向投入。',
    deployments: [
      { role: 'shield', zoneId: 'DEPLOY_MAIN' },
      { role: 'archer', zoneId: 'DEPLOY_MAIN' },
      { role: 'infantry', zoneId: 'DEPLOY_MAIN' },
      { role: 'spearman', zoneId: 'DEPLOY_FLANK' },
      { role: 'archer', zoneId: 'DEPLOY_FLANK' },
      { role: 'infantry', zoneId: 'DEPLOY_FLANK' },
    ],
  },
  {
    scenarioId: 'RALLY_DIRECT_CORE',
    description: '主路与侧向投入后，使用唯一一次集结直接指定核心。',
    deployments: [
      { role: 'shield', zoneId: 'DEPLOY_MAIN' },
      { role: 'archer', zoneId: 'DEPLOY_MAIN' },
      { role: 'infantry', zoneId: 'DEPLOY_MAIN' },
      { role: 'spearman', zoneId: 'DEPLOY_FLANK' },
      { role: 'archer', zoneId: 'DEPLOY_FLANK' },
      { role: 'infantry', zoneId: 'DEPLOY_FLANK' },
    ],
    rallyTarget: 'CORE_01',
  },
];

const output = resolve(
  process.cwd(),
  process.argv[2]
    ?? 'ProductionEvidence/NO328_BREAKTHROUGH_MAP_RULES_PROOF/NO328_BREAKTHROUGH_HEADLESS_DIAGNOSTICS.json',
);
const results = scenarios.map(runScenario);
const evidence = {
  schemaVersion: 1,
  purpose: 'DETERMINISTIC_HEADLESS_DIAGNOSTIC_NOT_BALANCE_TUNING',
  modeId: 'NO328_BREAKTHROUGH_PROTOTYPE_V0',
  mapLayoutVersion: NO328_BREAKTHROUGH_MAP.binding.mapLayoutVersion,
  mapContentHash: NO328_BREAKTHROUGH_MAP.binding.contentHash,
  configId: NO328_BREAKTHROUGH_B0.configId,
  configVersion: NO328_BREAKTHROUGH_B0.configVersion,
  configStatus: NO328_BREAKTHROUGH_B0.status,
  fixedStepSeconds: NO328_BREAKTHROUGH_B0.fixedStepSeconds,
  scenarios: results,
};
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
process.stdout.write(`${JSON.stringify({ output, scenarios: results }, null, 2)}\n`);

function runScenario(scenario: Scenario) {
  const runtime = new BreakthroughRuntime();
  if (!runtime.startEarly()) throw new Error(`${scenario.scenarioId}: combat did not start.`);
  const deployments = scenario.deployments.map((entry, index) => {
    const position = findDeploymentPosition(runtime, entry.role, entry.zoneId);
    if (runtime.getSnapshot().selectedRole !== entry.role) {
      const selection = runtime.selectDeploymentRole(entry.role);
      if (!selection.accepted) throw new Error(`${scenario.scenarioId}: role selection ${entry.role} failed.`);
    }
    const result = runtime.deploySelectedAt(entry.zoneId, position, `${scenario.scenarioId}:deploy:${index + 1}`);
    if (!result.accepted) {
      throw new Error(`${scenario.scenarioId}: ${entry.role} deployment failed: ${result.reason}.`);
    }
    return { ...entry, position, result };
  });
  const rally = scenario.rallyTarget
    ? useRally(runtime, scenario.rallyTarget)
    : null;
  const maximumTicks = Math.round(NO328_BREAKTHROUGH_B0.combatSeconds / NO328_BREAKTHROUGH_B0.fixedStepSeconds) + 1;
  while (runtime.getSnapshot().phase !== 'RESULT' && runtime.getSnapshot().tick < maximumTicks) runtime.step();
  const snapshot = runtime.getSnapshot();
  const events = runtime.getEvents(0).events;
  const towerDestroyedTick = firstEventTick(events, 'STRUCTURE_DESTROYED', 'TOWER_01');
  const coreFirstHitTick = firstEventTick(events, 'STRUCTURE_HIT', 'CORE_01');
  const towerLaunches = events.filter((event) => event.kind === 'TOWER_PROJECTILE_LAUNCHED');
  const towerHits = events.filter((event) => event.kind === 'TOWER_PROJECTILE_HIT');
  const structureHits = events.filter((event) => event.kind === 'STRUCTURE_HIT');
  const tower = snapshot.structures.find((structure) => structure.structureId === 'TOWER_01');
  const core = snapshot.structures.find((structure) => structure.structureId === 'CORE_01');
  return {
    scenarioId: scenario.scenarioId,
    description: scenario.description,
    deployments,
    rally,
    finalTick: snapshot.tick,
    elapsedSeconds: snapshot.combatElapsedSeconds,
    result: snapshot.result,
    tower: {
      status: tower?.status,
      remainingHp: tower?.hp,
      destroyedTick: towerDestroyedTick,
      projectileLaunchCount: towerLaunches.length,
      projectileHitCount: towerHits.length,
      launchesAfterDestroyed: towerDestroyedTick === null
        ? 0
        : towerLaunches.filter((event) => event.tick > towerDestroyedTick).length,
    },
    core: {
      status: core?.status,
      remainingHp: core?.hp,
      firstHitTick: coreFirstHitTick,
      hitCount: structureHits.filter((event) => event.structureId === 'CORE_01').length,
    },
    losses: snapshot.result
      ? {
        playerSquads: snapshot.result.playerSquadLosses,
        defenderSquads: snapshot.result.defenderSquadLosses,
      }
      : null,
  };
}

function useRally(runtime: BreakthroughRuntime, target: BreakthroughStructureId) {
  const begin = runtime.beginRallySelection();
  const choose = begin.accepted ? runtime.chooseRallyTarget(target) : null;
  return { begin, choose, remaining: runtime.getSnapshot().rallyRemaining };
}

function findDeploymentPosition(
  runtime: BreakthroughRuntime,
  role: GameplayRole,
  zoneId: BreakthroughDeploymentZoneId,
): Point {
  const zone = NO328_BREAKTHROUGH_MAP.binding.deploymentZones[zoneId];
  const roleDefinition = G1_ROLE_DEFINITIONS[role];
  const candidates: Point[] = [zone.center];
  for (const radius of [30, 38, 44]) {
    for (let index = 0; index < 24; index += 1) {
      const radians = (index / 24) * Math.PI * 2;
      candidates.push({
        x: zone.center.x + Math.cos(radians) * radius,
        y: zone.center.y + Math.sin(radians) * radius,
      });
    }
  }
  const occupied = runtime.getSnapshot().squads.filter((squad) => squad.alive);
  const candidate = candidates.find((point) =>
    pointDistance(point, zone.center) <= zone.radius - roleDefinition.radius
    && isGroundPointWalkable(NO328_BREAKTHROUGH_MAP.navigation, point, roleDefinition.radius)
    && occupied.every((squad) => pointDistance(point, squad.position)
      >= roleDefinition.radius + G1_ROLE_DEFINITIONS[squad.role].radius + 4));
  if (!candidate) throw new Error(`No legal deterministic ${role} deployment point in ${zoneId}.`);
  return { x: Number(candidate.x.toFixed(3)), y: Number(candidate.y.toFixed(3)) };
}

function firstEventTick(
  events: readonly Readonly<BreakthroughEvent>[],
  kind: BreakthroughEvent['kind'],
  structureId: BreakthroughStructureId,
): number | null {
  return events.find((event) => event.kind === kind && event.structureId === structureId)?.tick ?? null;
}

function pointDistance(left: Readonly<Point>, right: Readonly<Point>): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

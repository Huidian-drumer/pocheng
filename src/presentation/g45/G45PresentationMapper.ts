import type { Point, SquadState } from '../../game/g1/types';
import { FRONTIER_VILLAGE_MAP } from '../../game/g2/FrontierVillageMap';
import type { MapGameplayDefinition, ObjectiveObservationView } from '../../game/g2/types';
import type { DeploymentBattleState } from '../../game/g4/DeploymentBattleController';
import type { G4HalfSnapshot } from '../../game/g4/types';
import {
  G45_PRESENTATION_PROTOCOL_VERSION,
  type GameplayAnimationIntent,
  type GameplayPresentationSnapshot,
  type GameplayPresentationUnitSnapshot,
} from './GameplayPresentationContract';

export interface G45PresentationMapInput {
  readonly matchId: string;
  readonly snapshotSequence: number;
  readonly gameplay: Readonly<G4HalfSnapshot>;
  readonly observation: Readonly<ObjectiveObservationView>;
  readonly interaction: Readonly<DeploymentBattleState>;
}

/** Stateful only for render-facing continuity; no gameplay state is authored here. */
export class G45PresentationMapper {
  private readonly previousPositionBySquad = new Map<string, Point>();
  private readonly facingBySquad = new Map<string, number>();

  public constructor(
    private readonly mapDefinition: Readonly<MapGameplayDefinition> = FRONTIER_VILLAGE_MAP,
  ) {}

  public reset(): void {
    this.previousPositionBySquad.clear();
    this.facingBySquad.clear();
  }

  public map(input: Readonly<G45PresentationMapInput>): Readonly<GameplayPresentationSnapshot> {
    const taskBySquad = new Map(input.interaction.squadTasks
      .map((task) => [task.squadId, task.objectiveId] as const));
    const observedSquadById = new Map(input.observation.squads
      .map((squad) => [squad.squadId, squad] as const));
    const units = input.observation.squads.flatMap((squad) => {
      const facing = this.resolveFacing(squad, observedSquadById);
      return squad.memberIds.map((unitId, formationIndex): GameplayPresentationUnitSnapshot => ({
        unitId,
        squadId: squad.squadId,
        formationIndex,
        faction: squad.faction,
        role: squad.role,
        position2D: { ...squad.position },
        facing,
        alive: squad.alive,
        hp: squad.hp,
        maxHp: squad.maxHp,
        order: squad.order,
        state: squad.order,
        currentObjective: taskBySquad.get(squad.squadId) ?? null,
        visible: true,
        animationIntent: animationIntentFor(squad),
      }));
    });
    this.rememberPositions(input.observation);

    const objectives = input.observation.objectives.map((objective) => ({
      objectiveId: objective.id,
      kind: objective.kind,
      owner: objective.owner,
      captureProgress: objective.captureProgress,
      contested: objective.contested,
      capturingFaction: objective.capturingFaction,
      status: objective.status,
      position2D: { ...objective.position },
      radius: objective.radius,
    }));
    const activeDeploymentZones = input.gameplay.runtime.rallies
      .filter((rally) => rally.active)
      .map((rally) => {
        const definition = this.mapDefinition.rallies[rally.id];
        return {
          rallyId: rally.id,
          identity: rally.identity,
          center: { ...definition.deploymentZone.center },
          radius: definition.deploymentZone.radius,
        };
      });
    const remainingDeploymentRoster = input.gameplay.deploymentPool.entries
      .filter((entry) => entry.status === 'RESERVE')
      .map((entry) => ({ squadId: entry.squadId, role: entry.role }));
    const blueCommandPoints = input.gameplay.runtime.control.commandPoints.BLUE;

    return deepFreeze({
      protocolVersion: G45_PRESENTATION_PROTOCOL_VERSION,
      matchId: input.matchId,
      snapshotSequence: input.snapshotSequence,
      tick: input.gameplay.runtime.tick,
      fixedStepSeconds: 0.05 as const,
      mapId: this.mapDefinition.mapId,
      layoutId: this.mapDefinition.layoutId,
      layoutVersion: this.mapDefinition.layoutVersion,
      contentHash: this.mapDefinition.contentHash,
      coordinateContract: this.coordinateContract(),
      halfPhase: input.gameplay.phase,
      combatTimer: {
        elapsedSeconds: input.gameplay.combatElapsed,
        remainingSeconds: input.gameplay.remainingCombatTime,
      },
      playerFaction: 'BLUE' as const,
      aiFaction: 'RED' as const,
      rallyConfiguration: {
        primaryRally: input.gameplay.runtime.config.primaryRally,
        secondaryRally: input.gameplay.runtime.config.secondaryRally,
      },
      activeDeploymentZones,
      remainingDeploymentRoster,
      units,
      visibleEnemyUnits: units.filter((unit) => unit.faction === 'RED'),
      objectives,
      publicObjectiveState: objectives,
      commandPoints: {
        faction: 'BLUE' as const,
        current: blueCommandPoints.current,
        maximum: blueCommandPoints.max,
      },
      deployment: {
        mode: input.interaction.mode,
        selectedRole: input.interaction.selectedRole,
        roleAvailability: input.interaction.roles.map((role) => ({
          role: role.role,
          remaining: role.remaining,
          deployedAlive: role.deployedAlive,
          dead: role.dead,
        })),
      },
      rally: {
        remaining: input.interaction.rallyRemaining,
        selectableObjectives: objectives
          .filter((objective) => objective.owner !== 'BLUE')
          .map((objective) => objective.objectiveId),
        squadTasks: input.interaction.squadTasks.map((task) => ({ ...task })),
      },
      result: input.gameplay.result ? {
        reason: input.gameplay.result.reason,
        elapsedCombatTime: input.gameplay.result.elapsedCombatTime,
        remainingCombatTime: input.gameplay.result.remainingCombatTime,
        attackerScore: input.gameplay.result.attackerScore,
        defenderScore: input.gameplay.result.defenderScore,
      } : null,
    });
  }

  private coordinateContract() {
    const mapping = this.mapDefinition.coordinateMapping;
    return deepFreeze({
      gameplayPlane: 'XY' as const,
      worldPlane: 'XZ' as const,
      gameXMapsTo: 'WORLD_X' as const,
      gameYMapsTo: 'NEGATIVE_WORLD_Z' as const,
      north: mapping.north,
      facingUnit: 'DEGREES' as const,
      facingZero: 'MAP_NORTH_WORLD_POSITIVE_Z' as const,
      facingPositive: 'CLOCKWISE' as const,
      gameplayOrigin: { ...mapping.gameplayOrigin },
      worldOrigin: { ...mapping.worldOrigin },
      gameXWorldAxis: { ...mapping.gameXWorldAxis },
      gameYWorldAxis: { ...mapping.gameYWorldAxis },
      worldUnitsPerGameplayUnit: mapping.worldUnitsPerGameplayUnit,
      mappingAuthority: 'MAP_GAMEPLAY_DEFINITION' as const,
      sceneScaleAuthority: 'TUANJIE_SCENE_ADAPTER' as const,
    });
  }

  private resolveFacing(
    squad: Readonly<SquadState>,
    observedSquadById: ReadonlyMap<string, Readonly<SquadState>>,
  ): number {
    const previous = this.previousPositionBySquad.get(squad.squadId);
    if (previous) {
      const movement = vector(previous, squad.position);
      if (lengthSquared(movement) > 0.0001) {
        const facing = compassDegrees(movement);
        this.facingBySquad.set(squad.squadId, facing);
        return facing;
      }
    }
    if (squad.path.length > 0) {
      const direction = vector(squad.position, squad.path[0]);
      if (lengthSquared(direction) > 0.0001) {
        const facing = compassDegrees(direction);
        this.facingBySquad.set(squad.squadId, facing);
        return facing;
      }
    }
    if (squad.target) {
      const target = observedSquadById.get(squad.target.squadId);
      if (target) {
        const direction = vector(squad.position, target.position);
        if (lengthSquared(direction) > 0.0001) {
          const facing = compassDegrees(direction);
          this.facingBySquad.set(squad.squadId, facing);
          return facing;
        }
      }
    }
    return this.facingBySquad.get(squad.squadId) ?? (squad.faction === 'BLUE' ? 0 : 180);
  }

  private rememberPositions(observation: Readonly<ObjectiveObservationView>): void {
    const observedIds = new Set(observation.squads.map((squad) => squad.squadId));
    for (const id of this.previousPositionBySquad.keys()) {
      if (!observedIds.has(id)) this.previousPositionBySquad.delete(id);
    }
    for (const squad of observation.squads) {
      this.previousPositionBySquad.set(squad.squadId, { ...squad.position });
    }
  }
}

function animationIntentFor(squad: Readonly<SquadState>): GameplayAnimationIntent {
  if (!squad.alive || squad.order === 'DEAD') return 'DEATH';
  if (squad.order === 'ATTACKING') return 'ATTACK';
  if (squad.order === 'MOVING' || squad.order === 'RETREATING') return 'MOVE';
  if (squad.order === 'HOLDING') return 'HOLD';
  return 'IDLE';
}

function vector(from: Readonly<Point>, to: Readonly<Point>): Point {
  return { x: to.x - from.x, y: to.y - from.y };
}

function lengthSquared(point: Readonly<Point>): number {
  return point.x * point.x + point.y * point.y;
}

function compassDegrees(direction: Readonly<Point>): number {
  const degrees = Math.atan2(direction.x, -direction.y) * 180 / Math.PI;
  return (degrees + 360) % 360;
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}

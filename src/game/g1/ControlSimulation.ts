import {
  createVillageControlState,
  VILLAGE_CONTROL_FIXTURE,
  type ControlSimulationFixture,
} from './VillageControlFixture';
import { findGroundPath, hasGroundLineOfSight, isGroundPointWalkable } from './groundNavigation';
import { G1_ROLE_DEFINITIONS } from './roleDefinitions';
import { resolveOrdinaryDamage } from './OrdinaryDamage';
import type {
  ActorBinding,
  CommandEnvelope,
  CommandReasonCode,
  CommandResult,
  ControlFaction,
  GameplayCommand,
  Point,
  SquadState,
  VillageControlState,
} from './types';

const MAX_QUEUED_COMMANDS = 256;
const MAX_PROCESSED_COMMAND_IDS = 4096;
const MAX_PENDING_RESULTS = 512;
const ARRIVAL_EPSILON = 0.75;

export interface ActorBoundCommandPort {
  readonly actorId: string;
  readonly faction: ControlFaction;
  getCurrentTick(): number;
  issue(commandId: string, command: GameplayCommand, issuedTick?: number): CommandResult | null;
}

export interface ControlSimulationOptions {
  /** Applied identically to BLUE and RED ordinary combat damage. */
  combatDamageMultiplier?: number;
}

export interface SystemOrdinaryDamageResult {
  readonly applied: boolean;
  readonly targetSquadId: string;
  readonly baseDamage: number;
  readonly multiplier: number;
  readonly resolvedDamage: number;
  readonly hpBefore: number;
  readonly hpAfter: number;
  readonly killed: boolean;
}

/**
 * G1-only, engine-independent control simulation. It intentionally has no
 * knowledge of the historical Gate/Wall/Ladder feature set.
 */
export class ControlSimulation {
  private readonly fixture: ControlSimulationFixture;
  private readonly actorRegistry = new Map<string, ControlFaction>();
  private readonly commandQueue: CommandEnvelope[] = [];
  private readonly queuedCommandIds = new Set<string>();
  private readonly processedCommandIds = new Map<string, CommandResult>();
  private readonly commandResults: CommandResult[] = [];
  private readonly deadSquadIds = new Set<string>();
  private readonly state: VillageControlState;
  private readonly combatDamageMultiplier: number;

  public constructor(
    fixture: ControlSimulationFixture = VILLAGE_CONTROL_FIXTURE,
    options: Readonly<ControlSimulationOptions> = {},
  ) {
    this.fixture = fixture;
    const multiplier = options.combatDamageMultiplier ?? 1;
    if (!Number.isFinite(multiplier) || multiplier <= 0) {
      throw new RangeError('Combat damage multiplier must be finite and greater than zero.');
    }
    this.combatDamageMultiplier = multiplier;
    this.state = createVillageControlState(fixture);
    for (const actor of fixture.actors) this.registerActor(actor);
    for (const squad of this.state.squads) if (!squad.alive) this.deadSquadIds.add(squad.squadId);
  }

  public registerActor(binding: ActorBinding): void {
    const existing = this.actorRegistry.get(binding.actorId);
    if (existing && existing !== binding.faction) {
      throw new Error(`Actor ${binding.actorId} is already bound to ${existing}.`);
    }
    this.actorRegistry.set(binding.actorId, binding.faction);
  }

  public createCommandPort(actorId: string): ActorBoundCommandPort {
    const faction = this.actorRegistry.get(actorId);
    if (!faction) throw new Error(`Actor ${actorId} is not registered.`);
    return Object.freeze({
      actorId,
      faction,
      getCurrentTick: (): number => this.state.tick,
      issue: (commandId: string, command: GameplayCommand, issuedTick = this.state.tick): CommandResult | null => this.enqueue({
        commandId,
        actorId,
        faction,
        issuedTick,
        command: cloneCommand(command),
      }),
    });
  }

  /** Raw envelopes are accepted only at this authority boundary and revalidated on the fixed step. */
  public enqueue(envelope: CommandEnvelope): CommandResult | null {
    if (this.queuedCommandIds.has(envelope.commandId) || this.processedCommandIds.has(envelope.commandId)) {
      return this.emitImmediateRejection(envelope.commandId, 'DUPLICATE_COMMAND', 'Command id has already been queued or processed.');
    }
    if (this.commandQueue.length >= MAX_QUEUED_COMMANDS) {
      return this.emitImmediateRejection(envelope.commandId, 'COMMAND_NOT_ALLOWED', 'Command queue capacity has been reached.');
    }
    if (this.processedCommandIds.size >= MAX_PROCESSED_COMMAND_IDS) {
      return this.emitImmediateRejection(envelope.commandId, 'COMMAND_NOT_ALLOWED', 'Processed command ledger capacity has been reached.');
    }
    this.commandQueue.push(cloneEnvelope(envelope));
    this.queuedCommandIds.add(envelope.commandId);
    return null;
  }

  public step(dt = this.state.fixedStepSeconds): void {
    if (Math.abs(dt - this.state.fixedStepSeconds) > Number.EPSILON) {
      throw new RangeError(`ControlSimulation requires a fixed ${this.state.fixedStepSeconds * 1000}ms step.`);
    }
    this.state.tick += 1;
    this.processQueuedCommands();
    this.updateSquads(dt);
  }

  public getSnapshot(): Readonly<VillageControlState> {
    return deepFreeze(structuredClone(this.state));
  }

  public getCombatDamageMultiplier(): number {
    return this.combatDamageMultiplier;
  }

  /**
   * Simulation-system attack entry for non-squad attackers such as the B0
   * defense tower. It shares the ordinary damage resolver with squad combat.
   */
  public systemApplyOrdinaryDamage(
    targetSquadId: string,
    baseDamage: number,
  ): Readonly<SystemOrdinaryDamageResult> {
    const resolution = resolveOrdinaryDamage(baseDamage, this.combatDamageMultiplier);
    const target = this.state.squads.find((candidate) => candidate.squadId === targetSquadId);
    const hpBefore = target?.hp ?? 0;
    if (!target?.alive || target.order === 'DEAD') {
      return Object.freeze({
        applied: false,
        targetSquadId,
        ...resolution,
        hpBefore,
        hpAfter: hpBefore,
        killed: false,
      });
    }
    target.hp = Math.max(0, target.hp - resolution.resolvedDamage);
    if (target.hp <= 0) this.killSquad(target);
    return Object.freeze({
      applied: true,
      targetSquadId,
      ...resolution,
      hpBefore,
      hpAfter: target.hp,
      killed: !target.alive,
    });
  }

  /**
   * Simulation-system authority used by later Gates for deterministic resource
   * rules. Actor command ports never expose this mutation surface.
   */
  public systemRegenerateCommandPoints(faction: ControlFaction, amount: number): void {
    if (!Number.isFinite(amount) || amount < 0) throw new RangeError('Command-point regeneration must be finite and non-negative.');
    const points = this.state.commandPoints[faction];
    points.current = Math.min(points.max, points.current + amount);
  }

  /** Simulation-system authority; an unsuccessful spend is atomic and changes nothing. */
  public systemTrySpendCommandPoints(faction: ControlFaction, amount: number): boolean {
    if (!Number.isFinite(amount) || amount < 0) throw new RangeError('Command-point cost must be finite and non-negative.');
    const points = this.state.commandPoints[faction];
    if (points.current + Number.EPSILON < amount) return false;
    points.current = Math.max(0, points.current - amount);
    return true;
  }

  /**
   * Simulation-system authority for validated runtime reinforcements. The
   * caller must perform Gate-specific pool/cooldown/supply checks first.
   */
  public systemSpawnSquad(squad: SquadState): boolean {
    if (!this.canSystemSpawnSquad(squad)) return false;
    this.state.squads.push(cloneSquad(squad));
    return true;
  }

  /** Simulation-owned atomic resource/spawn transaction for later-Gate reinforcements. */
  public systemTrySpendAndSpawn(
    faction: ControlFaction,
    amount: number,
    squad: SquadState,
  ): 'OK' | 'NOT_ENOUGH_RESOURCE' | 'SPAWN_REJECTED' {
    if (!Number.isFinite(amount) || amount < 0) throw new RangeError('Command-point cost must be finite and non-negative.');
    if (squad.faction !== faction || !this.canSystemSpawnSquad(squad)) return 'SPAWN_REJECTED';
    const points = this.state.commandPoints[faction];
    if (points.current + Number.EPSILON < amount) return 'NOT_ENOUGH_RESOURCE';
    points.current = Math.max(0, points.current - amount);
    this.state.squads.push(cloneSquad(squad));
    return 'OK';
  }

  public drainCommandResults(): CommandResult[] {
    return this.commandResults.splice(0, this.commandResults.length).map((result) => ({
      ...result,
      affectedEntityIds: result.affectedEntityIds ? [...result.affectedEntityIds] : undefined,
    }));
  }

  private processQueuedCommands(): void {
    while (this.commandQueue.length > 0) {
      const envelope = this.commandQueue.shift();
      if (!envelope) continue;
      this.queuedCommandIds.delete(envelope.commandId);
      if (this.processedCommandIds.has(envelope.commandId)) {
        this.pushResult(this.result(envelope.commandId, false, 'DUPLICATE_COMMAND', 'Command id has already been processed.'));
        continue;
      }
      const result = this.execute(envelope);
      this.processedCommandIds.set(envelope.commandId, result);
      this.pushResult(result);
    }
  }

  private execute(envelope: CommandEnvelope): CommandResult {
    const boundFaction = this.actorRegistry.get(envelope.actorId);
    if (!boundFaction) return this.result(envelope.commandId, false, 'INVALID_ACTOR', 'Unknown command actor.');
    if (boundFaction !== envelope.faction) return this.result(envelope.commandId, false, 'WRONG_FACTION', 'Envelope faction does not match the actor binding.');

    const squad = this.state.squads.find((candidate) => candidate.squadId === envelope.command.squadId);
    if (!squad) {
      const reason: CommandReasonCode = this.deadSquadIds.has(envelope.command.squadId) ? 'UNIT_DEAD' : 'UNIT_NOT_FOUND';
      return this.result(envelope.commandId, false, reason, `Squad ${envelope.command.squadId} is unavailable.`);
    }
    if (!squad.alive || squad.order === 'DEAD') return this.result(envelope.commandId, false, 'UNIT_DEAD', 'Dead squads cannot receive commands.');
    if (squad.faction !== boundFaction) return this.result(envelope.commandId, false, 'WRONG_FACTION', 'Actor cannot command another faction.');

    switch (envelope.command.kind) {
      case 'SELECT':
        return this.result(envelope.commandId, true, 'OK', 'Squad is selectable.', [squad.squadId, ...squad.memberIds]);
      case 'MOVE':
        return this.applyMove(envelope.commandId, squad, envelope.command.target);
      case 'ATTACK':
        return this.applyAttackIntent(envelope.commandId, squad, envelope.command.targetSquadId);
      case 'HOLD':
        return this.applyHold(envelope.commandId, squad);
      case 'RETREAT':
        return this.applyRetreat(envelope.commandId, squad);
    }
  }

  private applyMove(commandId: string, squad: SquadState, target: Point): CommandResult {
    if (!isFinitePoint(target) || !isGroundPointWalkable(this.fixture.map, target, G1_ROLE_DEFINITIONS[squad.role].radius)) {
      return this.result(commandId, false, 'INVALID_POSITION', 'Move target is outside legal ground.');
    }
    const path = this.pathFor(squad, target);
    if (path.length === 0) return this.result(commandId, false, 'UNREACHABLE', 'No ground path reaches the move target.');
    squad.order = 'MOVING';
    squad.path = path;
    squad.target = null;
    squad.holdAnchor = null;
    return this.result(commandId, true, 'OK', 'Move intent accepted.', [squad.squadId]);
  }

  private applyAttackIntent(commandId: string, squad: SquadState, targetSquadId: string): CommandResult {
    const target = this.state.squads.find((candidate) => candidate.squadId === targetSquadId);
    if (!target) {
      const reason: CommandReasonCode = this.deadSquadIds.has(targetSquadId) ? 'UNIT_DEAD' : 'INVALID_TARGET';
      return this.result(commandId, false, reason, 'Attack target does not exist or is no longer available.');
    }
    if (!target.alive || target.order === 'DEAD') return this.result(commandId, false, 'UNIT_DEAD', 'Attack target is dead.');
    if (target.faction === squad.faction) return this.result(commandId, false, 'INVALID_TARGET', 'Friendly squads are not legal attack targets.');

    const definition = G1_ROLE_DEFINITIONS[squad.role];
    const targetDefinition = G1_ROLE_DEFINITIONS[target.role];
    const inRange = distance(squad.position, target.position) <= definition.attackRange + targetDefinition.radius;
    const path = inRange ? [] : this.pathFor(squad, target.position);
    if (!inRange && path.length === 0) return this.result(commandId, false, 'UNREACHABLE', 'No ground path reaches the attack target.');
    squad.order = 'ATTACKING';
    squad.path = path;
    squad.target = { kind: 'SQUAD', squadId: target.squadId };
    squad.holdAnchor = null;
    return this.result(commandId, true, 'OK', 'Attack intent accepted; damage remains fixed-step driven.', [squad.squadId, target.squadId]);
  }

  private applyHold(commandId: string, squad: SquadState): CommandResult {
    squad.order = 'HOLDING';
    squad.path = [];
    squad.target = null;
    squad.holdAnchor = { ...squad.position };
    return this.result(commandId, true, 'OK', 'Hold anchor recorded.', [squad.squadId]);
  }

  private applyRetreat(commandId: string, squad: SquadState): CommandResult {
    if (!isGroundPointWalkable(this.fixture.map, squad.rally, G1_ROLE_DEFINITIONS[squad.role].radius)) {
      return this.result(commandId, false, 'INVALID_POSITION', 'The faction rally point is not legal ground.');
    }
    const path = this.pathFor(squad, squad.rally);
    if (path.length === 0) return this.result(commandId, false, 'UNREACHABLE', 'No ground path reaches the faction rally point.');
    squad.order = 'RETREATING';
    squad.path = path;
    squad.target = null;
    squad.holdAnchor = null;
    return this.result(commandId, true, 'OK', 'Retreat intent accepted.', [squad.squadId]);
  }

  private updateSquads(dt: number): void {
    const squads = [...this.state.squads].sort((left, right) => left.squadId.localeCompare(right.squadId));
    for (const squad of squads) {
      if (!squad.alive || squad.order === 'DEAD') continue;
      squad.cooldown = Math.max(0, squad.cooldown - dt);
      if (squad.order === 'MOVING' || squad.order === 'RETREATING') {
        this.advance(squad, dt);
      } else if (squad.order === 'ATTACKING') {
        this.updateAttackOrder(squad, dt);
      } else if (squad.order === 'HOLDING') {
        this.updateHoldOrder(squad);
      }
    }
  }

  private updateAttackOrder(squad: SquadState, dt: number): void {
    const targetId = squad.target?.squadId;
    const target = targetId ? this.state.squads.find((candidate) => candidate.squadId === targetId) : undefined;
    if (!target?.alive || target.order === 'DEAD' || target.faction === squad.faction) {
      this.setIdle(squad);
      return;
    }
    if (this.canAttack(squad, target)) {
      squad.path = [];
      this.dealDamageIfReady(squad, target);
      return;
    }

    const finalWaypoint = squad.path.at(-1);
    if (!finalWaypoint || distance(finalWaypoint, target.position) > this.fixture.map.gridSize) {
      squad.path = this.pathFor(squad, target.position);
    }
    if (squad.path.length === 0) {
      this.setIdle(squad);
      return;
    }
    this.advance(squad, dt, false);
  }

  private updateHoldOrder(squad: SquadState): void {
    const anchor = squad.holdAnchor;
    if (!anchor) {
      squad.holdAnchor = { ...squad.position };
      return;
    }
    squad.path = [];
    const target = this.state.squads
      .filter((candidate) => candidate.alive && candidate.faction !== squad.faction && this.canAttack(squad, candidate))
      .sort((left, right) => distance(squad.position, left.position) - distance(squad.position, right.position)
        || left.squadId.localeCompare(right.squadId))[0];
    squad.target = target ? { kind: 'SQUAD', squadId: target.squadId } : null;
    if (target) this.dealDamageIfReady(squad, target);
  }

  private advance(squad: SquadState, dt: number, completeOrder = true): void {
    const waypoint = squad.path[0];
    if (!waypoint) {
      if (completeOrder) this.setIdle(squad);
      return;
    }
    const remaining = distance(squad.position, waypoint);
    if (remaining <= ARRIVAL_EPSILON) {
      squad.position = { ...waypoint };
      squad.path.shift();
      if (completeOrder && squad.path.length === 0) this.setIdle(squad);
      return;
    }
    const travel = Math.min(remaining, G1_ROLE_DEFINITIONS[squad.role].moveSpeed * dt);
    squad.position = {
      x: squad.position.x + ((waypoint.x - squad.position.x) / remaining) * travel,
      y: squad.position.y + ((waypoint.y - squad.position.y) / remaining) * travel,
    };
  }

  private canAttack(source: SquadState, target: SquadState): boolean {
    const sourceDefinition = G1_ROLE_DEFINITIONS[source.role];
    const targetDefinition = G1_ROLE_DEFINITIONS[target.role];
    return distance(source.position, target.position) <= sourceDefinition.attackRange + targetDefinition.radius
      && hasGroundLineOfSight(this.fixture.map, source.position, target.position, Math.min(3, sourceDefinition.radius / 3));
  }

  private dealDamageIfReady(source: SquadState, target: SquadState): void {
    if (source.cooldown > 0 || !source.alive || !target.alive) return;
    const definition = G1_ROLE_DEFINITIONS[source.role];
    const damage = resolveOrdinaryDamage(definition.baseDamage, this.combatDamageMultiplier);
    target.hp = Math.max(0, target.hp - damage.resolvedDamage);
    source.cooldown = definition.attackInterval;
    if (target.hp <= 0) this.killSquad(target);
  }

  private killSquad(squad: SquadState): void {
    squad.hp = 0;
    squad.alive = false;
    squad.order = 'DEAD';
    squad.path = [];
    squad.target = null;
    squad.holdAnchor = null;
    squad.cooldown = 0;
    this.deadSquadIds.add(squad.squadId);
  }

  private setIdle(squad: SquadState): void {
    squad.order = 'IDLE';
    squad.path = [];
    squad.target = null;
    squad.holdAnchor = null;
  }

  private pathFor(squad: SquadState, target: Point): Point[] {
    return findGroundPath(this.fixture.map, squad.position, target, G1_ROLE_DEFINITIONS[squad.role].radius)
      .map((point) => ({ ...point }));
  }

  private canSystemSpawnSquad(squad: Readonly<SquadState>): boolean {
    return !this.state.squads.some((candidate) => candidate.squadId === squad.squadId)
      && !this.deadSquadIds.has(squad.squadId)
      && squad.alive
      && squad.order !== 'DEAD'
      && isGroundPointWalkable(this.fixture.map, squad.position, G1_ROLE_DEFINITIONS[squad.role].radius);
  }

  private result(
    commandId: string,
    accepted: boolean,
    reasonCode: CommandReasonCode,
    debugMessage: string,
    affectedEntityIds?: string[],
  ): CommandResult {
    return { accepted, commandId, reasonCode, debugMessage, appliedTick: this.state.tick, affectedEntityIds };
  }

  private emitImmediateRejection(commandId: string, reasonCode: CommandReasonCode, message: string): CommandResult {
    const result = this.result(commandId, false, reasonCode, message);
    this.pushResult(result);
    return result;
  }

  private pushResult(result: CommandResult): void {
    if (this.commandResults.length >= MAX_PENDING_RESULTS) this.commandResults.shift();
    this.commandResults.push(result);
  }
}

function cloneEnvelope(envelope: CommandEnvelope): CommandEnvelope {
  return { ...envelope, command: cloneCommand(envelope.command) };
}

function cloneCommand(command: GameplayCommand): GameplayCommand {
  return command.kind === 'MOVE' ? { ...command, target: { ...command.target } } : { ...command };
}

function cloneSquad(squad: Readonly<SquadState>): SquadState {
  return {
    ...squad,
    memberIds: [...squad.memberIds],
    position: { ...squad.position },
    path: squad.path.map((point) => ({ ...point })),
    target: squad.target ? { ...squad.target } : null,
    holdAnchor: squad.holdAnchor ? { ...squad.holdAnchor } : null,
    rally: { ...squad.rally },
  };
}

function isFinitePoint(point: Point): boolean {
  return Number.isFinite(point.x) && Number.isFinite(point.y);
}

function distance(left: Point, right: Point): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}

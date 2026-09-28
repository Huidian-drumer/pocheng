import { describe, expect, it } from 'vitest';
import type { FrontierVillageSnapshot, ObjectiveId, RallyId } from '../src/game/g2/types';
import { G3_DEFAULT_NORTH_WEST_CONFIG, G3_EAST_SOUTH_CONFIG } from '../src/game/g3/G3DefenseConfig';
import { G3DefenseRuntime } from '../src/game/g3/G3DefenseRuntime';
import {
  calculateG4Score,
  G4_DEV_FAST_MATCH_TIMING,
  G4_RELEASE_TIMING,
} from '../src/game/g4/G4FirstPlayableConfig';
import { G4HalfRuntime } from '../src/game/g4/G4HalfRuntime';
import { G4PlaythroughDriver } from '../src/game/g4/G4PlaythroughDriver';

const FIXED_STEP = 0.05;

describe('G4 Release and DEV_FAST_MATCH timing profiles', () => {
  it('freezes Release timing at 30s preparation and 420s combat', () => {
    expect(G4_RELEASE_TIMING).toMatchObject({
      id: 'RELEASE', preparationSeconds: 30, combatSeconds: 420, releaseRecordEligible: true,
    });
    expect(Object.isFrozen(G4_RELEASE_TIMING)).toBe(true);
  });

  it('freezes DEV_FAST_MATCH at 5s preparation and 180s combat', () => {
    expect(G4_DEV_FAST_MATCH_TIMING).toMatchObject({
      id: 'DEV_FAST_MATCH', preparationSeconds: 5, combatSeconds: 180, releaseRecordEligible: false,
    });
    expect(Object.isFrozen(G4_DEV_FAST_MATCH_TIMING)).toBe(true);
  });

  it('keeps DEV results out of formal Release match records', () => {
    const runtime = runtimeFor('DEV_FAST_MATCH', false);
    runtime.startEarly();
    stepUntilResult(runtime);
    expect(runtime.getSnapshot().result?.releaseRecordEligible).toBe(false);
    expect(runtime.getReleaseMatchRecord()).toBeNull();
  }, 30_000);

  it('does not let DEV construction mutate Release timing', () => {
    runtimeFor('DEV_FAST_MATCH');
    expect(G4_RELEASE_TIMING.preparationSeconds).toBe(30);
    expect(G4_RELEASE_TIMING.combatSeconds).toBe(420);
  });
});

describe('G4 preparation, Rally, and Early Start', () => {
  it.each([
    ['NORTH_RALLY', 'WEST_RALLY'],
    ['EAST_RALLY', 'SOUTH_RALLY'],
  ] as const)('runs the approved %s Primary + %s Secondary config', (primaryRally, secondaryRally) => {
    const runtime = new G4HalfRuntime({
      config: { attackerFaction: 'BLUE', defenderFaction: 'RED', primaryRally, secondaryRally },
      timingProfile: 'DEV_FAST_MATCH',
    });
    expect(runtime.getSnapshot().runtime.pairPolicy).toBe('ADJACENT_APPROVED');
  });

  it('starts in PREPARATION and automatically enters combat after 5 DEV seconds', () => {
    const runtime = runtimeFor('DEV_FAST_MATCH');
    expect(runtime.getPhase()).toBe('PREPARATION');
    step(runtime, 99);
    expect(runtime.getPhase()).toBe('PREPARATION');
    runtime.step();
    expect(runtime.getPhase()).toBe('COMBAT');
    expect(runtime.getSnapshot().remainingCombatTime).toBe(180);
  });

  it('keeps Release preparation active until exactly 30 seconds', () => {
    const runtime = runtimeFor('RELEASE');
    step(runtime, 599);
    expect(runtime.getPhase()).toBe('PREPARATION');
    runtime.step();
    expect(runtime.getPhase()).toBe('COMBAT');
    expect(runtime.getSnapshot().remainingCombatTime).toBe(420);
  });

  it('deploys the six-squad roster at either active Rally', () => {
    const runtime = runtimeFor('DEV_FAST_MATCH');
    const roster = runtime.getSnapshot().deployments;
    roster.forEach((entry, index) => {
      const rally = index % 2 === 0 ? 'NORTH_RALLY' : 'WEST_RALLY';
      expect(runtime.deploySquad(entry.squadId, rally).reasonCode).toBe('OK');
    });
    expect(runtime.getSnapshot().deployments.every((entry) => entry.rallyId !== null)).toBe(true);
  });

  it.each(['EAST_RALLY', 'SOUTH_RALLY'] as RallyId[])('rejects inactive Rally %s', (rallyId) => {
    const runtime = runtimeFor('DEV_FAST_MATCH');
    const squadId = runtime.getSnapshot().deployments[0]!.squadId;
    const before = runtime.getSnapshot();
    expect(runtime.deploySquad(squadId, rallyId)).toMatchObject({ accepted: false, reasonCode: 'INACTIVE_RALLY' });
    expect(runtime.getSnapshot().runtime.control.squads.length).toBe(before.runtime.control.squads.length);
    expect(runtime.getSnapshot().deployments[0]!.rallyId).toBeNull();
  });

  it('Early Start preserves full combat time, CP, defender roster, and score rules', () => {
    const runtime = runtimeFor('DEV_FAST_MATCH');
    const before = runtime.getSnapshot().runtime;
    step(runtime, 20);
    expect(runtime.startEarly()).toBe(true);
    const after = runtime.getSnapshot();
    expect(after.remainingCombatTime).toBe(180);
    expect(after.runtime.control.commandPoints.BLUE.current).toBe(before.control.commandPoints.BLUE.current);
    expect(after.runtime.control.commandPoints.RED.current).toBe(before.control.commandPoints.RED.current);
    expect(after.runtime.control.squads.filter((squad) => squad.faction === 'RED')).toHaveLength(7);
    expect(calculateG4Score('CORE_SUCCESS', after.runtime, 90, 180).attackerScore).toBe(900);
  });

  it('rejects gameplay commands during Preparation', () => {
    const runtime = runtimeFor('DEV_FAST_MATCH');
    const squadId = runtime.getSnapshot().deployments[0]!.squadId;
    const result = runtime.createPlayerCommandPort().issue('prep-command', { kind: 'SELECT', squadId });
    expect(result).toMatchObject({ accepted: false, reasonCode: 'COMMAND_NOT_ALLOWED' });
  });
});

describe('G4 scoring authority', () => {
  it.each([
    [0, 1_000],
    [210, 900],
    [420, 800],
  ])('scores CORE_SUCCESS at elapsed %s as %s', (elapsed, expected) => {
    const snapshot = mutableSnapshot();
    const score = calculateG4Score('CORE_SUCCESS', snapshot, elapsed, 420);
    expect(score).toEqual({ attackerScore: expected, defenderScore: 1_000 - expected });
  });

  it('always keeps CORE_SUCCESS above TIMEOUT', () => {
    const snapshot = mutableSnapshot();
    own(snapshot, 'BARRACKS', 'BLUE');
    own(snapshot, 'WORKSHOP', 'BLUE');
    own(snapshot, 'GRANARY', 'BLUE');
    progress(snapshot, 1);
    expect(calculateG4Score('TIMEOUT', snapshot, 420, 420).attackerScore).toBe(700);
    expect(calculateG4Score('CORE_SUCCESS', snapshot, 420, 420).attackerScore).toBe(800);
  });

  it.each([
    [0, 0, 0],
    [1, 0, 100],
    [2, 0.5, 400],
    [3, 1, 700],
  ])('scores %s current Secondaries and %s current Command progress as %s', (secondaryCount, commandProgress, expected) => {
    const snapshot = mutableSnapshot();
    (['BARRACKS', 'WORKSHOP', 'GRANARY'] as ObjectiveId[]).slice(0, secondaryCount)
      .forEach((id) => own(snapshot, id, 'BLUE'));
    progress(snapshot, commandProgress);
    const score = calculateG4Score('TIMEOUT', snapshot, 420, 420);
    expect(score.attackerScore).toBe(expected);
    expect(score.attackerScore + score.defenderScore).toBe(1_000);
  });

  it('uses only current ownership and current progress, not historical captures or kills', () => {
    const snapshot = mutableSnapshot();
    snapshot.control.squads.forEach((squad) => { if (squad.faction === 'RED') squad.alive = false; });
    own(snapshot, 'BARRACKS', 'RED');
    progress(snapshot, 0);
    expect(calculateG4Score('TIMEOUT', snapshot, 420, 420).attackerScore).toBe(0);
  });

  it('floors Command progress score and caps TIMEOUT at 700', () => {
    const snapshot = mutableSnapshot();
    own(snapshot, 'BARRACKS', 'BLUE');
    own(snapshot, 'WORKSHOP', 'BLUE');
    own(snapshot, 'GRANARY', 'BLUE');
    progress(snapshot, 0.999);
    expect(calculateG4Score('TIMEOUT', snapshot, 420, 420).attackerScore).toBe(699);
    progress(snapshot, 1);
    expect(calculateG4Score('TIMEOUT', snapshot, 420, 420).attackerScore).toBe(700);
  });
});

describe('G4 terminal state and Half Result', () => {
  it('reaches a deterministic TIMEOUT with no player orders', () => {
    const runtime = runtimeFor('DEV_FAST_MATCH', false);
    runtime.startEarly();
    stepUntilResult(runtime);
    const result = runtime.getSnapshot().result;
    expect(result).toMatchObject({ reason: 'TIMEOUT', elapsedCombatTime: 180, remainingCombatTime: 0 });
    expect(result!.attackerScore + result!.defenderScore).toBe(1_000);
  }, 30_000);

  it('stops Simulation, AI trace, CP, and cooldown progression after result', () => {
    const runtime = runtimeFor('DEV_FAST_MATCH', false);
    runtime.startEarly();
    stepUntilResult(runtime);
    const before = runtime.getSnapshot();
    const traceBefore = runtime.getFullTrace();
    step(runtime, 200);
    expect(runtime.getSnapshot()).toEqual(before);
    expect(runtime.getFullTrace()).toEqual(traceBefore);
  }, 30_000);

  it('rejects all five player commands after Half Result', () => {
    const runtime = runtimeFor('DEV_FAST_MATCH', false);
    runtime.startEarly();
    stepUntilResult(runtime);
    const snapshot = runtime.getSnapshot().runtime;
    const squadId = snapshot.control.squads.find((squad) => squad.faction === 'BLUE')!.squadId;
    const port = runtime.createPlayerCommandPort();
    for (const kind of ['SELECT', 'MOVE', 'ATTACK', 'HOLD', 'RETREAT'] as const) {
      const command = commandFor(kind, squadId, snapshot);
      expect(port.issue(`after-${kind}`, command)).toMatchObject({
        accepted: false,
        reasonCode: 'COMMAND_NOT_ALLOWED',
      });
    }
  }, 30_000);

  it('runs a complete public-command playthrough to CORE_SUCCESS', () => {
    const driver = new G4PlaythroughDriver({
      route: 'DIRECT_COMMAND_RUSH',
      config: G3_DEFAULT_NORTH_WEST_CONFIG,
    });
    const summary = driver.runToCompletion();
    expect(summary.reason).toBe('CORE_SUCCESS');
    expect(summary.finalScore).toBeGreaterThanOrEqual(800);
    expect(summary.acceptedPlayerCommands).toBeGreaterThan(0);
    expect(driver.getRuntime().getSnapshot().result?.commandProgress).toBe(1);
  }, 30_000);

  it('records the complete required Half Result contract', () => {
    const runtime = runtimeFor('DEV_FAST_MATCH', false);
    runtime.startEarly();
    stepUntilResult(runtime);
    expect(runtime.getSnapshot().result).toEqual(expect.objectContaining({
      reason: 'TIMEOUT',
      timingProfile: 'DEV_FAST_MATCH',
      releaseRecordEligible: false,
      elapsedCombatTime: 180,
      remainingCombatTime: 0,
      attackerScore: expect.any(Number),
      defenderScore: expect.any(Number),
      barracksOwner: expect.any(String),
      workshopOwner: expect.any(String),
      granaryOwner: expect.any(String),
      commandProgress: expect.any(Number),
      attackerLosses: expect.any(Number),
      defenderLosses: expect.any(Number),
      reinforcementCount: expect.any(Number),
      aiReserveResponses: expect.any(Number),
    }));
  }, 30_000);
});

describe('G4 Secondary-first and command-value coverage', () => {
  it.each([
    ['BARRACKS_FIRST', G3_DEFAULT_NORTH_WEST_CONFIG, 'BARRACKS'],
    ['WORKSHOP_FIRST', G3_EAST_SOUTH_CONFIG, 'WORKSHOP'],
    ['GRANARY_FIRST', G3_DEFAULT_NORTH_WEST_CONFIG, 'GRANARY'],
  ] as const)('%s captures its named Secondary before Command', (route, config, objectiveId) => {
    const summary = new G4PlaythroughDriver({ route, config }).runToCompletion();
    expect(summary.reason).toBe('CORE_SUCCESS');
    expect(summary.secondaryCaptureOrder[0]).toBe(objectiveId);
    expect(summary.usedHold).toBe(true);
  }, 30_000);

  it('FEINT_SWITCH uses both RETREAT and HOLD before completing', () => {
    const summary = new G4PlaythroughDriver({
      route: 'FEINT_SWITCH',
      config: G3_EAST_SOUTH_CONFIG,
    }).runToCompletion();
    expect(summary.reason).toBe('CORE_SUCCESS');
    expect(summary.usedRetreat).toBe(true);
    expect(summary.usedHold).toBe(true);
    expect(summary.secondaryCaptureOrder).toContain('GRANARY');
  }, 30_000);

  it('does not label a Secondary-first route as Command final fight before the Secondary is owned', () => {
    const driver = new G4PlaythroughDriver({
      route: 'BARRACKS_FIRST',
      config: G3_DEFAULT_NORTH_WEST_CONFIG,
    });
    expect(driver.runUntil('COMMAND_FINAL_FIGHT')).toBe(true);
    const barracks = driver.getRuntime().getSnapshot().runtime.objectives
      .find((objective) => objective.id === 'BARRACKS');
    expect(barracks?.owner).toBe('BLUE');
  }, 30_000);
});

function runtimeFor(timingProfile: 'RELEASE' | 'DEV_FAST_MATCH', aiEnabled = true): G4HalfRuntime {
  return new G4HalfRuntime({ config: G3_DEFAULT_NORTH_WEST_CONFIG, timingProfile, aiEnabled });
}

function step(runtime: G4HalfRuntime, ticks: number): void {
  for (let index = 0; index < ticks; index += 1) runtime.step(FIXED_STEP);
}

function stepUntilResult(runtime: G4HalfRuntime): void {
  const maxTicks = Math.ceil(runtime.getSnapshot().timing.combatSeconds / FIXED_STEP) + 2;
  step(runtime, maxTicks);
  expect(runtime.getPhase()).toBe('RESULT');
}

function mutableSnapshot(): FrontierVillageSnapshot {
  return structuredClone(new G3DefenseRuntime({ aiEnabled: false }).getSnapshot()) as FrontierVillageSnapshot;
}

function own(snapshot: FrontierVillageSnapshot, id: ObjectiveId, owner: 'BLUE' | 'RED'): void {
  snapshot.objectives.find((candidate) => candidate.id === id)!.owner = owner;
}

function progress(snapshot: FrontierVillageSnapshot, value: number): void {
  const objective = snapshot.objectives.find((candidate) => candidate.id === 'COMMAND')!;
  objective.captureProgress = value;
  objective.capturingFaction = value > 0 ? 'BLUE' : null;
}

function commandFor(
  kind: 'SELECT' | 'MOVE' | 'ATTACK' | 'HOLD' | 'RETREAT',
  squadId: string,
  snapshot: FrontierVillageSnapshot,
) {
  if (kind === 'MOVE') return { kind, squadId, target: { x: 500, y: 300 } } as const;
  if (kind === 'ATTACK') {
    const target = snapshot.control.squads.find((squad) => squad.faction === 'RED')!;
    return { kind, squadId, targetSquadId: target.squadId } as const;
  }
  return { kind, squadId } as const;
}

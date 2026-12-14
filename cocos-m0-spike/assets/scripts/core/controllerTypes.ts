import type { FortificationType, GameCommand, ObservationView, Point } from './types';

export interface ObservationController {
  update(observation: Readonly<ObservationView>, dispatch: (command: GameCommand) => void): void;
}

export interface FortificationBuildPlan {
  type: FortificationType;
  position: Point;
  rotation?: number;
}

export interface BuilderController {
  propose(observation: Readonly<ObservationView>): FortificationBuildPlan | null;
}

export interface EngineerController {
  evaluateRepairTarget(observation: Readonly<ObservationView>): string | null;
}

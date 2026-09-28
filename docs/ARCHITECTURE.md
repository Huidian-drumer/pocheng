# Architecture

## Authority boundary

```text
Input
  -> semantic Command
  -> TypeScript Simulation (50 ms fixed step)
  -> immutable Snapshot + presentation Events
  -> Canvas / DOM / Tuanjie presentation
```

Simulation owns positions, HP, orders, combat, death, objectives, ownership, AI, timers, scoring and final results. Presentation code owns models, animation, camera, UI, VFX and interpolation.

Presentation events such as `UNIT_SPAWNED`, `HIT`, `UNIT_DIED`, `RALLY_USED` and `CORE_SUCCESS` are feedback only. Dropping or replaying a presentation event must not change the authoritative result; a fresh Snapshot restores the visible state.

## Main modules

- `src/game/`: rules, navigation, visibility and simulations;
- `src/game/breakthrough/`: the current breakthrough prototype, B0 config and deterministic structure stations;
- `src/input/`: platform-neutral input boundary and browser adapter;
- `src/presentation/`: read-only presentation contracts and event buffering;
- `src/render/`: Canvas and world renderers;
- `src/deployment-battle-zh/`: Chinese deployment UI prototype;
- `tools/no328-breakthrough-gameplay-host.ts`: localhost bridge used by the 3D client;
- `integrations/tuanjie/`: C# consumers for Snapshot and event presentation.

## Determinism

- Logic advances in 50 ms fixed steps.
- Rendering and animation interpolate between logic states.
- Station allocation uses stable squad and candidate identifiers.
- The map definition and rules configuration are content-hashed.
- Tests assert navigation, combat, capture, command handling and bridge contracts.

## 3D bridge

The Tuanjie client never becomes the gameplay authority. It reads snapshots from the local bridge, maps game X/Y to world X/Z, interpolates transforms, and plays animations/VFX from presentation events. Collider and Animator callbacks do not apply damage or complete objectives.

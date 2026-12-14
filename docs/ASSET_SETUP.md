# 3D asset setup

For the latest original-road combat integration, see [Restore current version](RESTORE_CURRENT_VERSION.md). The breakthrough instructions below refer to the older reference mode.

This repository intentionally does not contain the commercial assets used by the private 3D prototype.

## Compatible reference environment

- Tuanjie Engine `1.10.3`
- Editor `2022.3.62t15`
- Universal Render Pipeline `14.2.0-t1`
- Node.js `20+` for the authoritative local Gameplay Bridge

The adapter source is under `integrations/tuanjie/Assets/StrategyDefense/`.

## What you must supply yourself

1. A lawful copy of the environment and character assets you plan to use.
2. Your own Tuanjie project and its engine/package licenses.
3. Scene objects or prefabs bound to the IDs in the public map configuration.
4. Materials compatible with your render pipeline.

Do not copy assets from another contributor's project or from a compiled Player.

## Required logical bindings

The current breakthrough prototype expects these public IDs:

- deployment zones: `DEPLOY_MAIN`, `DEPLOY_FLANK`;
- structures: `TOWER_01`, `CORE_01`;
- roles: infantry, spearman, archer, shield;
- map definition: `config/maps/NO328_CORE_VISIBLE_STATION_LIVENESS_FIX_V1.json`.

Asset filenames and hierarchy paths are not gameplay authority. You may bind different lawful models as long as the logical coordinates, collision, line of sight, attack range and map topology remain consistent.

## Run the authority process

```bash
npm ci
npm run start:breakthrough-bridge
```

The default endpoint is `http://127.0.0.1:4320`. Keep it local. The Tuanjie adapter consumes snapshots and sends player commands; it must not calculate a second set of combat results.

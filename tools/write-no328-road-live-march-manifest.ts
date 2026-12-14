import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  ROAD_LIVE_MARCH_BUNDLE_ID,
  ROAD_LIVE_MARCH_RULES_BUILD_HASH,
  ROAD_LIVE_MARCH_RULES_BUILD_ID,
} from '../src/game/no328-road-live-march/NO328OriginalRoadLiveMarchBuildIdentity';
import { ROAD_LIVE_MARCH_MODE_ID } from '../src/game/no328-road-live-march/types';

const outputDirectory = resolve('dist-road-live-march-bridge');
const bundleFileName = 'no328-original-road-live-march-host.mjs';
const bundlePath = resolve(outputDirectory, bundleFileName);
const bundleFileSha256 = createHash('sha256').update(readFileSync(bundlePath)).digest('hex');
const manifest = {
  schemaVersion: 1,
  generatedAtUtc: new Date().toISOString(),
  service: 'strategy-defense-no328-original-road-live-march-bridge',
  protocolVersion: 1,
  host: '127.0.0.1',
  defaultPort: 4322,
  fixedStepMs: 50,
  modeId: ROAD_LIVE_MARCH_MODE_ID,
  mapId: 'MAP01_FRONTIER_VILLAGE',
  layoutId: ROAD_LIVE_MARCH_MODE_ID,
  mapLayoutVersion: 'NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1@1.1.0',
  contentHash: 'sha256:5c3c597db5afd79e0c557dd77f11f305f1f7d44bc4322a390b7fae6f232cd967',
  mapHash: 'sha256:5c3c597db5afd79e0c557dd77f11f305f1f7d44bc4322a390b7fae6f232cd967',
  contractId: 'NO328_ORIGINAL_ENVIRONMENT_ROAD_CORRIDOR_V1',
  contractVersion: '1.1.0',
  contractHash: 'sha256:5c3c597db5afd79e0c557dd77f11f305f1f7d44bc4322a390b7fae6f232cd967',
  configId: 'NO328_ORIGINAL_ROAD_LIVE_MARCH_CONFIG_V1',
  configVersion: '1.1.0',
  rulesBuildId: ROAD_LIVE_MARCH_RULES_BUILD_ID,
  rulesBuildHash: ROAD_LIVE_MARCH_RULES_BUILD_HASH,
  bundleId: ROAD_LIVE_MARCH_BUNDLE_ID,
  bundleFileName,
  bundleFileSha256,
  bundleHash: `sha256:${bundleFileSha256}`,
  routeMapping: { MAIN: 'BLUE', FLANK: 'YELLOW' },
  endpoints: {
    health: '/health',
    snapshot: '/snapshot',
    events: '/events?after={sequence}',
    start: '/start',
    restart: '/restart',
    selectRole: '/select-role',
    selectRoute: '/select-route',
    sortie: '/sortie',
    rally: '/rally',
  },
  scope: { ai: true, damage: true, scoring: false, result: true },
};

writeFileSync(
  resolve(outputDirectory, 'no328-original-road-live-march-identity.json'),
  `${JSON.stringify(manifest, null, 2)}\n`,
  'utf8',
);

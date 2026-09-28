import type { Point } from '../g1/types';
import type {
  MapGameplayDefinition,
  ObjectiveId,
  RallyId,
  WorldPoint3,
} from './types';

export const MAP_GAMEPLAY_DEFINITION_SCHEMA_VERSION = 1 as const;

const SHA256_PREFIX = 'sha256:';
const CANONICAL_NUMBER_PRECISION = 10_000;
const SHA256_CONSTANTS = Object.freeze([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const REQUIRED_RALLIES: readonly RallyId[] = Object.freeze([
  'NORTH_RALLY',
  'EAST_RALLY',
  'SOUTH_RALLY',
  'WEST_RALLY',
]);

const REQUIRED_OBJECTIVES: readonly ObjectiveId[] = Object.freeze([
  'COMMAND',
  'BARRACKS',
  'WORKSHOP',
  'GRANARY',
]);

/**
 * Clones, validates and deeply freezes scene-exported gameplay data before it can
 * enter Simulation. The returned object is the only supported runtime form.
 */
export function validateMapGameplayDefinition(
  candidate: Readonly<MapGameplayDefinition>,
): Readonly<MapGameplayDefinition> {
  const definition = structuredClone(candidate) as MapGameplayDefinition;
  if (definition.schemaVersion !== MAP_GAMEPLAY_DEFINITION_SCHEMA_VERSION) {
    throw new RangeError(`Unsupported MapGameplayDefinition schemaVersion: ${definition.schemaVersion}.`);
  }
  if (definition.mapId !== 'MAP01_FRONTIER_VILLAGE') {
    throw new RangeError(`Unsupported mapId: ${definition.mapId}.`);
  }
  requireText(definition.layoutId, 'layoutId');
  requireText(definition.layoutVersion, 'layoutVersion');
  requireText(definition.contentHash, 'contentHash');
  if (!/^sha256:[0-9a-f]{64}$/.test(definition.contentHash)) {
    throw new RangeError('contentHash must be a lowercase canonical SHA256 value.');
  }
  const computedHash = computeMapGameplayContentHash(definition);
  if (definition.contentHash !== computedHash) {
    throw new RangeError(`contentHash mismatch: expected ${computedHash}.`);
  }
  if (definition.orientationKey !== 'FIXED_WORLD_NORTH') {
    throw new RangeError(`Unsupported orientationKey: ${definition.orientationKey}.`);
  }
  requirePositive(definition.world.width, 'world.width');
  requirePositive(definition.world.height, 'world.height');
  if (definition.groundNavigation.bounds.width !== definition.world.width
    || definition.groundNavigation.bounds.height !== definition.world.height) {
    throw new RangeError('groundNavigation.bounds must exactly match world dimensions.');
  }
  requirePositive(definition.groundNavigation.gridSize, 'groundNavigation.gridSize');
  requirePolygon(definition.groundNavigation.playableArea, 'groundNavigation.playableArea');
  requirePolygon(definition.villageDefenseArea, 'villageDefenseArea');
  for (const obstacle of definition.groundNavigation.obstacles) {
    requireText(obstacle.id, 'groundNavigation.obstacles[].id');
    requirePolygon(obstacle.points, `groundNavigation.obstacles.${obstacle.id}.points`);
  }

  requirePoint(definition.coordinateMapping.gameplayOrigin, 'coordinateMapping.gameplayOrigin');
  requireWorldPoint(definition.coordinateMapping.worldOrigin, 'coordinateMapping.worldOrigin');
  requireWorldAxis(definition.coordinateMapping.gameXWorldAxis, 'coordinateMapping.gameXWorldAxis');
  requireWorldAxis(definition.coordinateMapping.gameYWorldAxis, 'coordinateMapping.gameYWorldAxis');
  requirePositive(
    definition.coordinateMapping.worldUnitsPerGameplayUnit,
    'coordinateMapping.worldUnitsPerGameplayUnit',
  );
  if (definition.coordinateMapping.north !== 'NEGATIVE_GAME_Y') {
    throw new RangeError(`Unsupported coordinateMapping.north: ${definition.coordinateMapping.north}.`);
  }

  requireFinite(definition.cameraBounds.minX, 'cameraBounds.minX');
  requireFinite(definition.cameraBounds.maxX, 'cameraBounds.maxX');
  requireFinite(definition.cameraBounds.minY, 'cameraBounds.minY');
  requireFinite(definition.cameraBounds.maxY, 'cameraBounds.maxY');
  if (definition.cameraBounds.minX < 0
    || definition.cameraBounds.minY < 0
    || definition.cameraBounds.maxX > definition.world.width
    || definition.cameraBounds.maxY > definition.world.height
    || definition.cameraBounds.minX >= definition.cameraBounds.maxX
    || definition.cameraBounds.minY >= definition.cameraBounds.maxY) {
    throw new RangeError('cameraBounds must form a non-empty rectangle inside world bounds.');
  }
  requirePointInWorld(definition.cameraBounds.defaultFocus, definition, 'cameraBounds.defaultFocus');
  requirePointInWorld(definition.cameraBounds.overviewFocus, definition, 'cameraBounds.overviewFocus');

  for (const id of REQUIRED_RALLIES) {
    const rally = definition.rallies[id];
    if (!rally || rally.id !== id) throw new RangeError(`Missing or mismatched Rally definition: ${id}.`);
    requireText(rally.label, `rallies.${id}.label`);
    requirePointInWorld(rally.anchor, definition, `rallies.${id}.anchor`);
    requireCircularZone(rally.deploymentZone, definition, `rallies.${id}.deploymentZone`);
    requireCircularZone(rally.protectedZone, definition, `rallies.${id}.protectedZone`);
    requirePositive(rally.localVisionRadius, `rallies.${id}.localVisionRadius`);
    if (!REQUIRED_OBJECTIVES.includes(rally.initialObjectiveId)) {
      throw new RangeError(`rallies.${id}.initialObjectiveId is invalid.`);
    }
    if (rally.approachWaypoints.length !== 2) {
      throw new RangeError(`rallies.${id}.approachWaypoints must contain exactly two points.`);
    }
    rally.approachWaypoints.forEach((point, index) => {
      requirePointInWorld(point, definition, `rallies.${id}.approachWaypoints[${index}]`);
    });
  }

  for (const id of REQUIRED_OBJECTIVES) {
    const objective = definition.objectives[id];
    if (!objective || objective.id !== id) {
      throw new RangeError(`Missing or mismatched Objective definition: ${id}.`);
    }
    requireText(objective.label, `objectives.${id}.label`);
    if ((id === 'COMMAND') !== (objective.kind === 'PRIMARY')) {
      throw new RangeError(`objectives.${id}.kind does not match the frozen objective role.`);
    }
    requirePointInWorld(objective.position, definition, `objectives.${id}.position`);
    requirePositive(objective.radius, `objectives.${id}.radius`);
    requirePositive(objective.captureSeconds, `objectives.${id}.captureSeconds`);
  }

  const anchors = definition.defense.garrisonAnchors;
  for (const [name, point] of Object.entries(anchors)) {
    requirePointInWorld(point, definition, `defense.garrisonAnchors.${name}`);
  }
  requirePointInWorld(definition.defense.reserveAnchor, definition, 'defense.reserveAnchor');
  requireCircularZone(definition.defense.supplyArea, definition, 'defense.supplyArea');
  if (definition.defense.reinforcementSpawnPoints.length === 0) {
    throw new RangeError('defense.reinforcementSpawnPoints must not be empty.');
  }
  definition.defense.reinforcementSpawnPoints.forEach((point, index) => {
    requirePointInWorld(point, definition, `defense.reinforcementSpawnPoints[${index}]`);
  });
  requirePointInWorld(definition.defense.commandDefenseAnchor, definition, 'defense.commandDefenseAnchor');

  return deepFreeze(definition);
}

/** Canonical SHA256 excludes only the root contentHash field and sorts every object key. */
export function computeMapGameplayContentHash(
  candidate: Readonly<MapGameplayDefinition>,
): string {
  const root = structuredClone(candidate) as unknown as Record<string, unknown>;
  delete root.contentHash;
  return computeCanonicalContentHash(root);
}

/** Stable cross-runtime identity for JSON-compatible gameplay contracts. */
export function computeCanonicalContentHash(candidate: unknown): string {
  return `${SHA256_PREFIX}${sha256Hex(canonicalJson(candidate))}`;
}

export function canonicalizeMapGameplayDefinition(
  candidate: Readonly<MapGameplayDefinition>,
): string {
  const root = structuredClone(candidate) as unknown as Record<string, unknown>;
  delete root.contentHash;
  return canonicalJson(root);
}

/** A small in-process registry; it stores only validated immutable definitions. */
export class MapGameplayDefinitionRegistry {
  private readonly definitions = new Map<string, Readonly<MapGameplayDefinition>>();

  public register(candidate: Readonly<MapGameplayDefinition>): Readonly<MapGameplayDefinition> {
    const definition = validateMapGameplayDefinition(candidate);
    if (this.definitions.has(definition.layoutId)) {
      throw new RangeError(`MapGameplayDefinition layoutId is already registered: ${definition.layoutId}.`);
    }
    this.definitions.set(definition.layoutId, definition);
    return definition;
  }

  public get(layoutId: string): Readonly<MapGameplayDefinition> {
    const definition = this.definitions.get(layoutId);
    if (!definition) throw new RangeError(`Unknown MapGameplayDefinition layoutId: ${layoutId}.`);
    return definition;
  }

  public has(layoutId: string): boolean {
    return this.definitions.has(layoutId);
  }

  public list(): readonly Readonly<MapGameplayDefinition>[] {
    return Object.freeze([...this.definitions.values()]);
  }
}

function requireText(value: string, path: string): void {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new RangeError(`${path} must be a non-empty string.`);
  }
}

function requirePositive(value: number, path: string): void {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${path} must be finite and greater than zero.`);
}

function requireFinite(value: number, path: string): void {
  if (!Number.isFinite(value)) throw new RangeError(`${path} must be finite.`);
}

function requirePoint(point: Point, path: string): void {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new RangeError(`${path} must contain finite x/y coordinates.`);
  }
}

function requireWorldPoint(point: WorldPoint3, path: string): void {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)) {
    throw new RangeError(`${path} must contain finite x/y/z coordinates.`);
  }
}

function requireWorldAxis(point: WorldPoint3, path: string): void {
  requireWorldPoint(point, path);
  if (Math.hypot(point.x, point.y, point.z) <= Number.EPSILON) {
    throw new RangeError(`${path} must not be a zero vector.`);
  }
}

function requirePointInWorld(
  point: Point,
  definition: Readonly<MapGameplayDefinition>,
  path: string,
): void {
  requirePoint(point, path);
  if (point.x < 0 || point.y < 0 || point.x > definition.world.width || point.y > definition.world.height) {
    throw new RangeError(`${path} must be inside world bounds.`);
  }
}

function requireCircularZone(
  zone: { center: Point; radius: number },
  definition: Readonly<MapGameplayDefinition>,
  path: string,
): void {
  if (!zone) throw new RangeError(`${path} is required.`);
  requirePointInWorld(zone.center, definition, `${path}.center`);
  requirePositive(zone.radius, `${path}.radius`);
}

function requirePolygon(points: readonly Point[], path: string): void {
  if (!Array.isArray(points) || points.length < 3) throw new RangeError(`${path} must contain at least three points.`);
  points.forEach((point, index) => requirePoint(point, `${path}[${index}]`));
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
  return Object.freeze(value);
}

function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new RangeError('Canonical JSON cannot contain a non-finite number.');
    return JSON.stringify(normalizeCanonicalNumber(value));
  }
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`;
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const entries = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort(compareCanonicalKeys)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
    return `{${entries.join(',')}}`;
  }
  throw new RangeError(`Canonical JSON cannot contain ${typeof value}.`);
}

function normalizeCanonicalNumber(value: number): number {
  const normalized = Math.round(value * CANONICAL_NUMBER_PRECISION) / CANONICAL_NUMBER_PRECISION;
  return Object.is(normalized, -0) ? 0 : normalized;
}

function sha256Hex(input: string): string {
  const source = new TextEncoder().encode(input);
  const paddedLength = Math.ceil((source.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(source);
  padded[source.length] = 0x80;
  const view = new DataView(padded.buffer);
  const bitLength = source.length * 8;
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x1_0000_0000), false);
  view.setUint32(paddedLength - 4, bitLength >>> 0, false);

  const hash = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const words = new Uint32Array(64);
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let index = 0; index < 16; index += 1) words[index] = view.getUint32(offset + index * 4, false);
    for (let index = 16; index < 64; index += 1) {
      const left = words[index - 15];
      const right = words[index - 2];
      const sigma0 = rotateRight(left, 7) ^ rotateRight(left, 18) ^ (left >>> 3);
      const sigma1 = rotateRight(right, 17) ^ rotateRight(right, 19) ^ (right >>> 10);
      words[index] = (words[index - 16] + sigma0 + words[index - 7] + sigma1) >>> 0;
    }

    let a = hash[0];
    let b = hash[1];
    let c = hash[2];
    let d = hash[3];
    let e = hash[4];
    let f = hash[5];
    let g = hash[6];
    let h = hash[7];
    for (let index = 0; index < 64; index += 1) {
      const sum1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
      const choice = (e & f) ^ (~e & g);
      const temporary1 = (h + sum1 + choice + SHA256_CONSTANTS[index] + words[index]) >>> 0;
      const sum0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      const temporary2 = (sum0 + majority) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temporary1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temporary1 + temporary2) >>> 0;
    }
    hash[0] = (hash[0] + a) >>> 0;
    hash[1] = (hash[1] + b) >>> 0;
    hash[2] = (hash[2] + c) >>> 0;
    hash[3] = (hash[3] + d) >>> 0;
    hash[4] = (hash[4] + e) >>> 0;
    hash[5] = (hash[5] + f) >>> 0;
    hash[6] = (hash[6] + g) >>> 0;
    hash[7] = (hash[7] + h) >>> 0;
  }
  return [...hash].map((value) => value.toString(16).padStart(8, '0')).join('');
}

function rotateRight(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

function compareCanonicalKeys(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SHA256_PREFIX = 'sha256:';
const CANONICAL_NUMBER_PRECISION = 10_000;

/**
 * Recursively sorts object keys and emits whitespace-free UTF-8 canonical JSON.
 * Scene floats are quantized to four decimals so C# float serialization noise
 * cannot create a different layout handshake for identical marker geometry.
 */
export function canonicalJson(value) {
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new RangeError('Canonical JSON cannot contain a non-finite number.');
    return JSON.stringify(normalizeCanonicalNumber(value));
  }
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`;
  if (typeof value === 'object') {
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort(compareCanonicalKeys)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(',')}}`;
  }
  throw new RangeError(`Canonical JSON cannot contain ${typeof value}.`);
}

function normalizeCanonicalNumber(value) {
  const normalized = Math.round(value * CANONICAL_NUMBER_PRECISION) / CANONICAL_NUMBER_PRECISION;
  return Object.is(normalized, -0) ? 0 : normalized;
}

/** Hash contract shared with MapGameplayDefinition.ts: root contentHash is excluded. */
export function computeContentHash(definition) {
  const withoutHash = structuredClone(definition);
  delete withoutHash.contentHash;
  return `${SHA256_PREFIX}${createHash('sha256').update(canonicalJson(withoutHash), 'utf8').digest('hex')}`;
}

/** Returns the exact bytes that must be copied unchanged into StreamingAssets. */
export function buildCanonicalMapGameplayDefinition(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new RangeError('Map marker manifest must be a JSON object.');
  }
  const definition = structuredClone(manifest);
  definition.contentHash = computeContentHash(definition);
  return `${canonicalJson(definition)}\n`;
}

function main(argv) {
  const options = parseArguments(argv);
  const manifest = JSON.parse(readFileSync(options.input, 'utf8'));
  const expected = buildCanonicalMapGameplayDefinition(manifest);
  if (options.check) {
    const actual = readFileSync(options.output, 'utf8');
    if (actual !== expected) {
      process.stderr.write(`MapGameplayDefinition canonical check failed: ${options.output}\n`);
      process.exitCode = 1;
      return;
    }
    process.stdout.write(`${computeContentHash(manifest)}\n`);
    return;
  }
  if (options.output) writeFileSync(options.output, expected, 'utf8');
  else process.stdout.write(expected);
  process.stderr.write(`${computeContentHash(manifest)}\n`);
}

function parseArguments(argv) {
  let input = '';
  let output = '';
  let check = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--input') input = argv[++index] ?? '';
    else if (argument === '--output') output = argv[++index] ?? '';
    else if (argument === '--check') check = true;
    else throw new RangeError(`Unknown argument: ${argument}`);
  }
  if (!input) throw new RangeError('--input is required.');
  if (check && !output) throw new RangeError('--check requires --output.');
  return { input, output, check };
}

function compareCanonicalKeys(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}

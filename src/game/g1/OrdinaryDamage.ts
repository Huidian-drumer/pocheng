export interface OrdinaryDamageResolution {
  readonly baseDamage: number;
  readonly multiplier: number;
  readonly resolvedDamage: number;
}

/**
 * Shared ordinary-damage pipeline for squad attacks and later gameplay systems.
 * Callers pass the unmodified role/building base damage; the symmetric match
 * multiplier is applied exactly once here.
 */
export function resolveOrdinaryDamage(
  baseDamage: number,
  multiplier: number,
): Readonly<OrdinaryDamageResolution> {
  if (!Number.isFinite(baseDamage) || baseDamage < 0) {
    throw new RangeError('Ordinary base damage must be finite and non-negative.');
  }
  if (!Number.isFinite(multiplier) || multiplier <= 0) {
    throw new RangeError('Ordinary damage multiplier must be finite and greater than zero.');
  }
  return Object.freeze({
    baseDamage,
    multiplier,
    resolvedDamage: baseDamage * multiplier,
  });
}

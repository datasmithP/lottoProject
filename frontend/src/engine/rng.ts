/**
 * Seeded and cryptographically seeded PRNG helpers for browser/Vitest analytics.
 */

export interface Rng {
  /** Uniform float in (0, 1). */
  next(): number;
  /** Uniform unsigned 32-bit integer. */
  nextUint32(): number;
}

export function cryptoRandomSeed(): number {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    return buf[0] >>> 0;
  }
  return Math.floor(Math.random() * 0xffffffff) >>> 0;
}

/**
 * Mulberry32 deterministic PRNG — fast, high-quality 32-bit generator suitable for Monte Carlo sampling.
 */
export function createRng(seed?: number | null): Rng {
  let state = (seed === undefined || seed === null ? cryptoRandomSeed() : Math.trunc(seed)) >>> 0;
  if (state === 0) {
    state = 0x9e3779b9;
  }

  const nextUint32 = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  };

  const next = (): number => {
    // Map to strictly open interval (1e-12, 1.0) so Math.log(u) is always finite.
    const u = (nextUint32() + 0.5) / 4294967296;
    return u < 1e-12 ? 1e-12 : u >= 1.0 ? 1.0 - 1e-12 : u;
  };

  return { next, nextUint32 };
}

export function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

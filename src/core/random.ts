/** Returns a number in [0, 1). */
export type Rng = () => number;

/** 32-bit string hash (xmur3) used to turn any seed into PRNG state. */
function hashSeed(seed: string | number): number {
  const text = String(seed);
  let h = 1779033703 ^ text.length;
  for (let i = 0; i < text.length; i += 1) {
    h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * A seeded generator (mulberry32) when a seed is given, `Math.random` otherwise.
 *
 * This only decides the ORDER of on-device prompts. It is not cryptographic:
 * when the order has to be unpredictable to an attacker who controls the
 * device, issue the sequence from your server instead (`randomize: false`).
 */
export function createRng(seed?: string | number): Rng {
  if (seed === undefined) return Math.random;
  let state = hashSeed(seed);
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher–Yates shuffle into a new array. */
export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const a = out[i] as T;
    out[i] = out[j] as T;
    out[j] = a;
  }
  return out;
}

/** One random element, or undefined for an empty list. */
export function pick<T>(items: readonly T[], rng: Rng): T | undefined {
  if (items.length === 0) return undefined;
  return items[Math.floor(rng() * items.length)];
}

/** A locally generated session id. Prefer an id issued by your server. */
export function createSessionId(rng: Rng, now: number): string {
  const tail = Math.floor(rng() * 0xffffffff)
    .toString(36)
    .padStart(7, '0');
  return `fs_${now.toString(36)}_${tail}`;
}

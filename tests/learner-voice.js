// A small, seeded generator of learner-like voices for tests: syllables with
// a Mandarin tone contour, a little jitter and shimmer, noisy gaps for
// voiceless consonants and a quieter voiced bridge for m, n, l, r, y, w.
// Problems a learner might have can be switched on one at a time.
//
// These are contract tests of the app's behaviour, not accuracy evidence:
// accuracy is measured on real voices with `npm run simulate`.
import { targetSyllables } from "../pronunciation.js";

export const RATE = 48000;

// Tone contours in semitones above or below the speaker's middle pitch
// (Chao tone letters 55, 35, 214 / 21, 51).
const CONTOURS = {
  0: () => -1,
  1: () => 3,
  2: t => -1.5 + 5 * t,
  3: t => -3 - 3 * Math.sin(Math.PI * Math.min(1, t * 1.3)),
  "3-final": t => (t < 0.55 ? -2 - 4 * t / 0.55 : -6 + 6 * (t - 0.55) / 0.45),
  4: t => 4.5 - 8 * t
};
export const WRONG_TONE = { 1: 4, 2: 4, 3: 1, 4: 1 };
const VOICED_INITIALS = new Set(["m", "n", "l", "r", "y", "w", ""]);

// Deterministic random numbers (mulberry32).
export function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// problem: null, "wrong-tone", "monotone", "narrow-range", "too-fast",
// "too-quiet", "noisy", "clipping" or "missing-syllable".
// Returns { samples, target, syllable } (syllable: the one made wrong).
// pace: syllable length relative to a careful learner (1); native speakers
// talk at about 0.4 (0.13 s per voiced syllable, the median of the native
// test recordings).
export function learnerVoice(word, { problem = null, base = 190, seed = 1, syllable = null, pace = 1 } = {}) {
  const rand = random(seed);
  const target = targetSyllables(word);
  const tones = target.map((s, i) => (s.tone === 3 && target[i + 1]?.tone === 3 ? 2 : s.tone));
  let wrongAt = null;
  if (problem === "wrong-tone") {
    wrongAt = syllable ?? tones.findIndex(tone => tone);
    tones[wrongAt] = WRONG_TONE[target[wrongAt].tone];
  }
  // "Too fast" is well beyond the fastest native voices (about 12 syllables
  // a second), so it is clearly a problem rather than fluent speech.
  const speed = problem === "too-fast" ? 0.2 : pace;
  const parts = [silence(0.4, rand)];
  const count = problem === "missing-syllable" ? target.length - 1 : target.length;
  let phase = 0;
  for (let i = 0; i < count; i++) {
    const tone = tones[i];
    let contour = tone === 3 && i === target.length - 1 ? CONTOURS["3-final"] : CONTOURS[tone];
    if (problem === "monotone") contour = () => 0;
    const scale = problem === "narrow-range" ? 0.25 : 1;
    if (i > 0 || target[i].initial) {
      parts.push(VOICED_INITIALS.has(target[i].initial) && i > 0
        ? voiced(0.05 * speed, contour(0) * scale, base, 0.22, rand, () => phase, p => { phase = p; })
        : consonant(0.07 * speed, rand));
    }
    const seconds = (tone === 0 ? 0.18 : 0.32) * speed;
    parts.push(voiced(seconds, null, base, 1, rand, () => phase, p => { phase = p; }, t => contour(t) * scale));
  }
  parts.push(silence(0.4, rand));
  let samples = join(parts);
  if (problem === "too-quiet") samples = samples.map(value => value * 0.003);
  if (problem === "clipping") samples = samples.map(value => Math.max(-1, Math.min(1, value * 25)));
  if (problem === "noisy") {
    const noise = random(seed + 99);
    samples = samples.map(value => value + (noise() - 0.5) * 0.4);
  }
  return { samples, target, syllable: wrongAt };
}

function voiced(seconds, fixed, base, gain, rand, getPhase, setPhase, shape) {
  const out = new Float32Array(Math.round(RATE * seconds));
  let phase = getPhase();
  for (let i = 0; i < out.length; i++) {
    const t = i / out.length;
    const semitones = shape ? shape(t) : fixed;
    const jitter = 1 + (rand() - 0.5) * 0.01;
    const f0 = base * 2 ** (semitones / 12) * jitter;
    phase += 2 * Math.PI * f0 / RATE;
    const envelope = Math.min(1, t * 12, (1 - t) * 12) * (1 + (rand() - 0.5) * 0.05);
    out[i] = gain * envelope * 0.25 * (Math.sin(phase) + 0.6 * Math.sin(2 * phase) + 0.3 * Math.sin(3 * phase) + 0.15 * Math.sin(4 * phase));
  }
  setPhase(phase);
  return out;
}

const consonant = (seconds, rand) => Float32Array.from({ length: Math.round(RATE * seconds) }, () => (rand() - 0.5) * 0.02);
const silence = (seconds, rand) => Float32Array.from({ length: Math.round(RATE * seconds) }, () => (rand() - 0.5) * 0.001);

function join(parts) {
  const out = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  parts.forEach(part => { out.set(part, offset); offset += part.length; });
  return out;
}

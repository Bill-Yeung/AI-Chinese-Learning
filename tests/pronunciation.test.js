import assert from "node:assert/strict";
import { test } from "node:test";
import { pinyin } from "pinyin-pro";
import { alignSyllables, detectTones, heardSyllables, scorePronunciation, targetSyllables } from "../pronunciation.js";
import { vocabulary } from "../vocabulary.js";

const RATE = 48000;

// A voice-like sound (a few harmonics) whose pitch follows `shape`, a function
// from 0–1 through the syllable to semitones above `base` Hz.
function syllable(shape, seconds = 0.35, base = 180) {
  const samples = new Float32Array(Math.round(RATE * seconds));
  let phase = 0;
  for (let i = 0; i < samples.length; i++) {
    const t = i / samples.length;
    const f0 = base * 2 ** (shape(t) / 12);
    phase += 2 * Math.PI * f0 / RATE;
    const envelope = Math.min(1, t * 20, (1 - t) * 20);
    samples[i] = envelope * 0.3 * (Math.sin(phase) + 0.5 * Math.sin(2 * phase) + 0.25 * Math.sin(3 * phase));
  }
  return samples;
}

// Voiceless gap (a consonant like b or z) with a little noise.
function gap(seconds = 0.08) {
  return Float32Array.from({ length: Math.round(RATE * seconds) }, () => (Math.random() - 0.5) * 0.002);
}

// The tone each syllable was heard as, checking that it also fits that tone.
const heardTones = ({ tones }) => tones.map(pitch => pitch && pitch.fits.includes(pitch.heard) ? pitch.heard : null);

const join = parts => {
  const out = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  parts.forEach(part => { out.set(part, offset); offset += part.length; });
  return out;
};

const SHAPES = {
  1: () => 4,
  2: t => 0 + 6 * t,
  3: t => t < 0.5 ? -5 * t / 0.5 : -5 + 8 * (t - 0.5) / 0.5,
  4: t => 7 - 10 * t
};

test("every vocabulary word has one syllable per character", () => {
  for (const word of Object.values(vocabulary)) {
    const target = targetSyllables(word);
    const bases = pinyin(word.hanzi, { toneType: "none", type: "array" });
    assert.equal(target.length, [...word.hanzi].length, word.hanzi);
    target.forEach((syllable, i) => assert.equal(syllable.base, bases[i], `${word.hanzi} ${word.pinyin}`));
  }
});

test("target syllables keep neutral tones and split initials", () => {
  const [bei, zi] = targetSyllables(vocabulary.cup);
  assert.deepEqual([bei.initial, bei.final, bei.tone], ["b", "ei", 1]);
  assert.deepEqual([zi.initial, zi.final, zi.tone], ["z", "i", 0]);
});

test("single tones are classified from pitch", () => {
  for (const tone of [1, 2, 3, 4]) {
    const audio = join([gap(0.2), syllable(SHAPES[tone], 0.45), gap(0.2)]);
    assert.deepEqual(heardTones(detectTones(audio, RATE, 1)), [tone], `tone ${tone}`);
  }
});

test("tones in a two-syllable word are found per syllable", () => {
  const cases = [[1, 4], [2, 3], [4, 1], [3, 4], [2, 2]];
  for (const [a, b] of cases) {
    const audio = join([gap(0.15), syllable(SHAPES[a]), gap(0.07), syllable(SHAPES[b]), gap(0.15)]);
    assert.deepEqual(heardTones(detectTones(audio, RATE, 2)), [a, b], `${a}+${b}`);
  }
});

test("syllables that run together are still split", () => {
  // No voiceless gap between them, only a quieter stretch (like the m in sānmíng).
  const first = syllable(SHAPES[1], 0.3);
  const nasal = syllable(() => 3, 0.06).map(value => value * 0.25);
  const second = syllable(SHAPES[2], 0.3);
  const audio = join([gap(0.15), first, nasal, second, gap(0.15)]);
  assert.deepEqual(heardTones(detectTones(audio, RATE, 2)), [1, 2]);
});

test("alignment copes with a dropped character", () => {
  const target = targetSyllables(vocabulary.microwave); // 微波炉
  const matched = alignSyllables(target, heardSyllables("微炉"));
  assert.deepEqual(matched.map(item => item?.char ?? null), ["微", null, "炉"]);
});

test("score shows where the mistakes are", () => {
  const target = targetSyllables(vocabulary.book); // 书 shū
  const wrongSound = scorePronunciation(target, "苏", [1]); // sū: s instead of sh
  assert.equal(wrongSound.syllables[0].initial.ok, false);
  assert.equal(wrongSound.syllables[0].final.ok, true);
  assert.equal(wrongSound.syllables[0].tone.ok, true);
  assert.equal(wrongSound.percent, 67);

  const wrongTone = scorePronunciation(target, "书", [4]);
  assert.equal(wrongTone.syllables[0].tone.ok, false);
  assert.equal(wrongTone.percent, 67);

  assert.equal(scorePronunciation(target, "书", [1]).percent, 100);
});

test("only checked parts count", () => {
  const target = targetSyllables(vocabulary.cup); // 杯子 bēizi, zi neutral
  const tonesOnly = scorePronunciation(target, null, [1, 3]);
  assert.equal(tonesOnly.soundsChecked, false);
  assert.equal(tonesOnly.checked, 1); // neutral zi is not checked
  assert.equal(tonesOnly.percent, 100);
  assert.equal(scorePronunciation(target, null, [null, null]).percent, null);
});

test("third tone before a third tone may be said as a second tone", () => {
  const target = targetSyllables(vocabulary.umbrella); // 雨伞 yǔsǎn
  assert.equal(scorePronunciation(target, "雨伞", [2, 3]).percent, 100);
});

test("tones work for low and high voices with background noise", () => {
  const noisy = audio => audio.map(value => value + (Math.random() - 0.5) * 0.02);
  for (const base of [110, 260]) {
    for (const [a, b] of [[1, 4], [2, 3], [4, 2]]) {
      const audio = noisy(join([gap(0.15), syllable(SHAPES[a], 0.35, base), gap(0.07), syllable(SHAPES[b], 0.35, base), gap(0.15)]));
      assert.deepEqual(heardTones(detectTones(audio, RATE, 2)), [a, b], `${base} Hz ${a}+${b}`);
    }
  }
});

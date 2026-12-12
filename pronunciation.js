// Pronunciation checking for a target word, split into its syllables.
//
// Each syllable is checked in three parts:
// - initial (b, zh, x…) and final (ei, ang, ü…) come from the browser's speech
//   recogniser: what it heard is turned back into pinyin and lined up with
//   the target syllables;
// - the tone comes from the pitch of the recording, measured on the device.
//   The recogniser can't be used for tones: it snaps what it hears to real
//   words, so a wrong tone often still comes back as the right word.
//
// Only the parts that could actually be checked count towards the percentage.
// Nothing here touches the DOM, so it can be tested in Node.

import { pinyin } from "pinyin-pro";
import { TONE_MODEL } from "./tone-model.js";

const INITIALS = ["zh", "ch", "sh", "b", "p", "m", "f", "d", "t", "n", "l", "g", "k", "h", "j", "q", "x", "r", "z", "c", "s", "y", "w"];
const TONE_MARKS = {
  ā: ["a", 1], á: ["a", 2], ǎ: ["a", 3], à: ["a", 4],
  ē: ["e", 1], é: ["e", 2], ě: ["e", 3], è: ["e", 4],
  ī: ["i", 1], í: ["i", 2], ǐ: ["i", 3], ì: ["i", 4],
  ō: ["o", 1], ó: ["o", 2], ǒ: ["o", 3], ò: ["o", 4],
  ū: ["u", 1], ú: ["u", 2], ǔ: ["u", 3], ù: ["u", 4],
  ǖ: ["ü", 1], ǘ: ["ü", 2], ǚ: ["ü", 3], ǜ: ["ü", 4]
};
export const TONE_NAMES = { 0: "neutral", 1: "high level ˉ", 2: "rising ˊ", 3: "dipping ˇ", 4: "falling ˋ" };

// Common mix-ups, with a tip on how to fix them. Keyed "expected>heard".
const SOUND_TIPS = {
  "zh>z": "curl the tongue tip back for zh", "ch>c": "curl the tongue tip back for ch", "sh>s": "curl the tongue tip back for sh",
  "z>zh": "keep the tongue flat behind the teeth for z", "c>ch": "keep the tongue flat behind the teeth for c", "s>sh": "keep the tongue flat behind the teeth for s",
  "n>l": "let air out through the nose for n", "l>n": "lift the tongue sides and let air pass them for l",
  "r>l": "curl the tongue back without touching the roof for r", "f>h": "touch the upper teeth to the lower lip for f", "h>f": "breathe out from the throat for h",
  "b>p": "no puff of air for b", "p>b": "add a puff of air for p", "d>t": "no puff of air for d", "t>d": "add a puff of air for t",
  "g>k": "no puff of air for g", "k>g": "add a puff of air for k", "j>q": "no puff of air for j", "q>j": "add a puff of air for q",
  "ang>an": "end at the back of the mouth (-ng)", "eng>en": "end at the back of the mouth (-ng)", "ing>in": "end at the back of the mouth (-ng)",
  "an>ang": "end with the tongue tip up (-n)", "en>eng": "end with the tongue tip up (-n)", "in>ing": "end with the tongue tip up (-n)",
  "ü>u": "round the lips but say i (ü)", "u>ü": "round the lips and pull the tongue back (u)"
};

// ---------- Pinyin ----------

function stripTone(text) {
  let tone = 0;
  const plain = [...text].map(char => {
    const mark = TONE_MARKS[char];
    if (!mark) return char;
    tone = mark[1];
    return mark[0];
  }).join("");
  return { plain, tone };
}

export function splitSyllable(base) {
  const initial = INITIALS.find(prefix => base.startsWith(prefix)) || "";
  return { initial, final: base.slice(initial.length) };
}

// The word's syllables, one per character. Tones are taken from the
// vocabulary's own pinyin (so neutral tones like the zi in 杯子 stay neutral),
// using pinyin-pro only to know where each syllable ends.
export function targetSyllables({ hanzi, pinyin: marked }) {
  const chars = [...hanzi];
  const bases = pinyin(hanzi, { toneType: "none", type: "array" });
  let rest = marked.replace(/\s+/g, "");
  return chars.map((char, i) => {
    const chunk = rest.slice(0, bases[i].length);
    rest = rest.slice(bases[i].length);
    const { plain, tone } = stripTone(chunk);
    return { char, pinyin: chunk, base: plain, tone, ...splitSyllable(plain) };
  });
}

// What the recogniser heard, as toneless syllables (Chinese characters only).
export function heardSyllables(transcript) {
  const chars = [...(transcript || "")].filter(char => /\p{Script=Han}/u.test(char));
  if (!chars.length) return [];
  const bases = pinyin(chars.join(""), { toneType: "none", type: "array" });
  return chars.map((char, i) => ({ char, base: bases[i], ...splitSyllable(bases[i]) }));
}

// Lines heard syllables up with the target ones (edit distance), because the
// recogniser can drop or add characters. Returns, for each target syllable,
// the heard syllable it lines up with, or null when it was missed.
export function alignSyllables(target, heard) {
  const cost = (a, b) => a.base === b.base ? 0 : a.initial === b.initial || a.final === b.final ? 0.5 : 1;
  const rows = target.length + 1;
  const cols = heard.length + 1;
  const table = Array.from({ length: rows }, (_, i) => Array.from({ length: cols }, (_, j) => i + j));
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      table[i][j] = Math.min(table[i - 1][j] + 1, table[i][j - 1] + 1, table[i - 1][j - 1] + cost(target[i - 1], heard[j - 1]));
    }
  }
  const matched = new Array(target.length).fill(null);
  let i = target.length;
  let j = heard.length;
  while (i > 0 && j > 0) {
    if (table[i][j] === table[i - 1][j - 1] + cost(target[i - 1], heard[j - 1])) {
      matched[i - 1] = heard[j - 1];
      i--;
      j--;
    } else if (table[i][j] === table[i - 1][j] + 1) {
      i--;
    } else {
      j--;
    }
  }
  return matched;
}

// ---------- Pitch ----------

const PITCH_RATE = 16000;
const HOP_SECONDS = 0.01;
const WINDOW_SECONDS = 0.025;
const MIN_F0 = 70;
const MAX_F0 = 500;
const YIN_THRESHOLD = 0.15;
const YIN_FALLBACK = 0.35;

// Pitch (Hz, 0 when unvoiced) and loudness every 10 ms, using YIN on audio
// cut down to about 16 kHz. Runs once after recording, so it costs a few tens
// of milliseconds instead of running continuously.
export function trackPitch(samples, sampleRate) {
  const factor = Math.max(1, Math.round(sampleRate / PITCH_RATE));
  const rate = sampleRate / factor;
  const audio = new Float32Array(Math.floor(samples.length / factor));
  for (let i = 0; i < audio.length; i++) {
    let sum = 0;
    for (let k = 0; k < factor; k++) sum += samples[i * factor + k];
    audio[i] = sum / factor;
  }

  const hop = Math.round(rate * HOP_SECONDS);
  const size = Math.round(rate * WINDOW_SECONDS);
  const minLag = Math.floor(rate / MAX_F0);
  const maxLag = Math.ceil(rate / MIN_F0);
  const diff = new Float32Array(maxLag + 1);
  const frames = [];
  for (let start = 0; start + size + maxLag < audio.length; start += hop) {
    let energy = 0;
    let change = 0;
    for (let j = 0; j < size; j++) {
      energy += audio[start + j] ** 2;
      if (j) change += (audio[start + j] - audio[start + j - 1]) ** 2;
    }
    const rms = Math.sqrt(energy / size);
    // Brightness: how much the waveform changes sample to sample, a cheap
    // stand-in for the vowel's sound colour.
    const bright = energy ? Math.sqrt(change / energy) : 0;

    for (let lag = 1; lag <= maxLag; lag++) {
      let sum = 0;
      for (let j = 0; j < size; j++) {
        const delta = audio[start + j] - audio[start + j + lag];
        sum += delta * delta;
      }
      diff[lag] = sum;
    }
    // Cumulative mean normalised difference; take the first dip below the threshold.
    let running = 0;
    for (let lag = 1; lag <= maxLag; lag++) {
      running += diff[lag];
      diff[lag] = running ? diff[lag] * lag / running : 1;
    }
    let lagFound = -1;
    let best = minLag;
    for (let lag = minLag; lag <= maxLag; lag++) {
      if (diff[lag] < YIN_THRESHOLD) {
        while (lag + 1 <= maxLag && diff[lag + 1] < diff[lag]) lag++;
        lagFound = lag;
        break;
      }
      if (diff[lag] < diff[best]) best = lag;
    }
    // No clear dip: still take the best one if it is fairly periodic.
    if (lagFound < 0 && diff[best] < YIN_FALLBACK) lagFound = best;
    let f0 = 0;
    if (lagFound > 0 && lagFound < maxLag) {
      const [a, b, c] = [diff[lagFound - 1], diff[lagFound], diff[lagFound + 1]];
      const shift = (a - c) / (2 * (a - 2 * b + c) || 1);
      f0 = rate / (lagFound + (Math.abs(shift) < 1 ? shift : 0));
    }
    frames.push({ f0, rms, bright });
  }
  return frames;
}

// Splits the voiced parts of the recording into `count` syllables. Voiceless
// consonants (b, z, x…) leave gaps between syllables; where two syllables
// run together (sān-míng), the longest part is cut at its quietest point.
// When fewer voiced stretches are found than the word has syllables, one is
// only cut in two if it looks like two syllables: long enough (in 10 ms
// frames, or compared with the other syllables) or with a deep loudness dip.
// Otherwise a missing syllable would be "found" by cutting the remaining one
// in half. Tuned on native and faked recordings (tools/).
export const SPLIT_RULE = { dip: 0.3, frames: 16, relative: 1.8 };

export function segmentSyllables(frames, count, rule = SPLIT_RULE) {
  const peak = Math.max(0, ...frames.map(frame => frame.rms));
  if (!peak) return [];
  const quiet = [...frames.map(frame => frame.rms)].sort((a, b) => a - b)[Math.floor(frames.length * 0.2)] || 0;
  const floor = Math.max(peak * 0.08, quiet * 2.5);
  const voiced = frames.map(frame => frame.f0 > 0 && frame.rms > floor);

  let runs = [];
  let start = -1;
  let gap = 0;
  voiced.forEach((on, i) => {
    if (on) {
      if (start < 0) start = i;
      gap = 0;
    } else if (start >= 0 && ++gap > 2) {
      runs.push([start, i - gap + 1]);
      start = -1;
      gap = 0;
    }
  });
  if (start >= 0) runs.push([start, voiced.length - gap]);
  const loudness = ([a, b]) => frames.slice(a, b).reduce((sum, frame) => sum + frame.rms, 0) / (b - a);
  runs = runs.filter(run => run[1] - run[0] >= 4 && loudness(run) > peak * 0.2);

  while (runs.length > count) {
    // Merge the two runs closest together.
    let best = 1;
    for (let i = 2; i < runs.length; i++) {
      if (runs[i][0] - runs[i - 1][1] < runs[best][0] - runs[best - 1][1]) best = i;
    }
    runs.splice(best - 1, 2, [runs[best - 1][0], runs[best][1]]);
  }
  while (runs.length && runs.length < count) {
    let longest = 0;
    runs.forEach((run, i) => { if (run[1] - run[0] > runs[longest][1] - runs[longest][0]) longest = i; });
    const [a, b] = runs[longest];
    if (b - a < 8) break;
    let cut = -1;
    let lowest = Infinity;
    for (let i = a + Math.floor((b - a) * 0.25); i < b - Math.floor((b - a) * 0.25); i++) {
      const level = (frames[i - 1].rms + frames[i].rms + frames[i + 1].rms) / 3;
      if (level < lowest) {
        lowest = level;
        cut = i;
      }
    }
    const peak = (from, to) => Math.max(...frames.slice(from, to).map(frame => frame.rms));
    const others = runs.filter((_, i) => i !== longest).map(([from, to]) => to - from);
    const looksDouble = b - a >= rule.frames
      || (others.length && b - a >= rule.relative * mean(others))
      || lowest <= rule.dip * Math.min(peak(a, cut), peak(cut, b));
    if (!looksDouble) break;
    runs.splice(longest, 1, [a, cut], [cut, b]);
  }
  return runs;
}

// Tone thresholds, in semitones, fitted on recordings of every vocabulary
// word by two Mandarin voices. In normal speech tones move only 2–4
// semitones, and a third tone inside a word is mostly just low.
// TONE_RULES name the most likely tone (shown as "sounded like…").
export const TONE_RULES = { dipFall: 0.5, dipRise: 0.5, fall: 1.5, rise: 1.5, lowStart: 0, lowLevel: -1.5 };
// Fraction of each syllable's pitch ignored at the start and at the end.
const CONTOUR_TRIM = [0.15, 0.05];
// Semitones a one-syllable third tone must move at least.
const ALONE_THIRD_MOVE = 1;
// Edge frames quieter than this share of the syllable's peak are left out.
const EDGE_LEVEL = 0.4;

const semitones = (f0, reference) => 12 * Math.log2(f0 / reference);
const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

// Pitch shape of one syllable, in semitones relative to the speaker's own
// middle pitch (so it works for any voice). null when too little was voiced.
export function pitchContour(frames, [a, b], reference, trim = CONTOUR_TRIM) {
  // Leave out the quiet edges (consonants like n, m, l and the glide into the
  // next syllable): their pitch belongs to the transition, not the tone.
  const peak = Math.max(...frames.slice(a, b).map(frame => frame.rms));
  while (a < b && frames[a].rms < peak * EDGE_LEVEL) a++;
  while (b > a && frames[b - 1].rms < peak * EDGE_LEVEL) b--;
  let values = frames.slice(a, b).filter(frame => frame.f0 > 0).map(frame => semitones(frame.f0, reference));
  if (values.length < 5) return null;
  // Drop octave jumps, then smooth with a running median.
  const middle = median(values);
  values = values.filter(value => Math.abs(value - middle) < 8);
  values = values.map((_, i) => median(values.slice(Math.max(0, i - 2), i + 3)));
  // The very start and end of a syllable are the least reliable.
  const trimmed = values.slice(Math.floor(values.length * trim[0]), Math.ceil(values.length * (1 - trim[1])));
  return trimmed.length >= 4 ? trimmed : null;
}

// Tone 1–4 from a pitch contour. `alone` is true for a one-syllable word,
// where the pitch level can't be compared with other syllables.
function shape(contour) {
  const n = contour.length;
  const part = Math.max(2, Math.floor(n / 4));
  let minIndex = 0;
  contour.forEach((value, i) => { if (value < contour[minIndex]) minIndex = i; });
  return {
    start: mean(contour.slice(0, part)),
    end: mean(contour.slice(-part)),
    low: contour[minIndex],
    high: Math.max(...contour),
    level: mean(contour),
    minAt: minIndex / (n - 1)
  };
}

export function classifyTone(contour, alone = false, rules = TONE_RULES) {
  const { start, end, low, level, minAt } = shape(contour);

  // Falls, then rises again: a full third tone.
  if (minAt > 0.2 && minAt < 0.8 && start - low >= rules.dipFall && end - low >= rules.dipRise) return 3;
  // Falls: a fourth tone, unless it starts low (the low half of a third tone).
  if (start - end >= rules.fall) return !alone && start < rules.lowStart ? 3 : 4;
  if (end - start >= rules.rise) return 2;
  // Level: high is a first tone, low (inside a word) is a third tone.
  return !alone && level < rules.lowLevel ? 3 : 1;
}

// The numbers the tone check looks at: where the pitch starts, sits in the
// middle and ends, its lowest and highest points and where they fall, all in
// semitones from the speaker's own middle pitch.
export function toneFeatures(contour, alone, last) {
  const { start, end, low, high, level, minAt } = shape(contour);
  const n = contour.length;
  const middle = mean(contour.slice(Math.floor(n / 3), Math.ceil(2 * n / 3)));
  const maxAt = contour.indexOf(Math.max(...contour)) / (n - 1);
  return [start, middle, end, low, high, alone ? 0 : level, end - start, end - low, start - low, minAt, maxAt, alone ? 1 : 0, last ? 1 : 0];
}

// Whether a pitch contour is a plausible way of saying `tone`. Decided by a
// tiny model per tone (tone-model.js, made by tools/train-tone-check.mjs),
// trained on native voices and on the same voices with wrong tones put in.
// It is forgiving on purpose: in real words tones blend into their
// neighbours, and 95% of native syllables pass.
export function toneFits(contour, tone, alone = false, last = true) {
  if (isTextbookTone(contour, tone, alone, last)) return true;
  // Said on its own, a third tone must move (dip or fall); a dead-level
  // pitch is a first tone, however low the speaker's voice is.
  if (alone && tone === 3) {
    const { high, low } = shape(contour);
    if (high - low < ALONE_THIRD_MOVE) return false;
  }
  const model = (alone && TONE_MODEL[`${tone}-alone`]) || TONE_MODEL[tone];
  const x = toneFeatures(contour, alone, last);
  const sum = model.w[x.length] + x.reduce((total, value, j) => total + (value - model.mu[j]) / model.sd[j] * model.w[j], 0);
  return 1 / (1 + Math.exp(-sum)) <= model.threshold;
}

// A clear, careful tone as textbooks teach it is always right, even where
// native speakers in fast speech usually say less (the full dipping-rising
// third tone at the end of a word, for example).
export function isTextbookTone(contour, tone, alone = false, last = true) {
  const { start, end, low, high, level, minAt } = shape(contour);
  const rise = end - start;
  if (tone === 1) return high - low < 1.5 && (alone || level > 0);
  if (tone === 2) return rise >= 2.5 && minAt < 0.35 && start - low < 1;
  if (tone === 3) {
    const dip = minAt > 0.25 && minAt < 0.8 && start - low >= 1.5 && end - low >= 2;
    return dip || (!last && !alone && level <= -2 && end - start <= 0.5);
  }
  return -rise >= 3 && (alone || start > 0) && minAt > 0.7;
}

// Tones accepted for each target syllable. A third tone before another third
// tone is said as a second tone; a third tone in the middle of a word is often
// only the low part (handled in classifyTone). Neutral tones aren't checked.
function acceptedTones(target, i) {
  const { tone } = target[i];
  if (!tone) return null;
  if (tone === 3 && target[i + 1]?.tone === 3) return [2, 3];
  return [tone];
}

// For each target syllable: { heard: most likely tone 1–4, fits: tones the
// pitch fits, shape: start / end / low / high / level in semitones,
// seconds }, or null when the pitch was unclear. Also measures the voice as a
// whole (see measureVoice) for coaching.
export function detectTones(samples, sampleRate, count) {
  const frames = trackPitch(samples, sampleRate);
  const runs = segmentSyllables(frames, count);
  const voice = measureVoice(samples, frames, runs, count);
  if (runs.length !== count) return { tones: new Array(count).fill(null), voiced: runs.length > 0, voice };
  const voicedPitch = runs.flatMap(([a, b]) => frames.slice(a, b).filter(frame => frame.f0 > 0).map(frame => frame.f0));
  const reference = median(voicedPitch);
  const contours = runs.map(run => pitchContour(frames, run, reference));
  const tones = contours.map((contour, i) => {
    if (!contour) return null;
    const alone = count === 1;
    const last = i === count - 1;
    return {
      heard: classifyTone(contour, alone),
      fits: [1, 2, 3, 4].filter(tone => toneFits(contour, tone, alone, last)),
      shape: shape(contour),
      seconds: (runs[i][1] - runs[i][0]) * HOP_SECONDS
    };
  });
  // Pitch range of the whole word: the spread between its highest and lowest
  // pitch, ignoring the extreme 10% at each end.
  const all = contours.filter(Boolean).flat().sort((a, b) => a - b);
  if (all.length >= 8) voice.range = all[Math.floor(all.length * 0.9)] - all[Math.floor(all.length * 0.1)];
  return { tones, voiced: true, voice };
}

// Loudness, background noise, clipping and speed of one recording.
// Phones often turn up quiet speech and remove noise before the app hears it,
// so the loudness and noise checks mostly catch the worst cases.
export function measureVoice(samples, frames, runs, count = runs.length) {
  let clipped = 0;
  for (const value of samples) if (Math.abs(value) >= 0.99) clipped++;
  const levels = frames.map(frame => frame.rms).sort((a, b) => a - b);
  const voiced = runs.flatMap(([a, b]) => frames.slice(a, b).filter(frame => frame.f0 > 0).map(frame => frame.rms));
  const speech = voiced.length ? median(voiced) : 0;
  const noise = levels.length ? Math.max(levels[Math.floor(levels.length * 0.1)], 1e-5) : 1e-5;
  const decibels = value => 20 * Math.log10(Math.max(value, 1e-6));
  // Speed: the word's syllables over the time from the first to the last
  // voiced sound. Uses the expected count, so it still works when fast
  // syllables run together.
  const span = runs.length ? (runs[runs.length - 1][1] - runs[0][0]) * HOP_SECONDS : 0;
  return {
    loudness: decibels(speech),
    snr: decibels(speech) - decibels(noise),
    clipped: clipped / Math.max(1, samples.length),
    syllables: runs.length,
    rate: count > 1 && span > 0 ? count / span : null,
    syllableSeconds: runs.length ? mean(runs.map(([a, b]) => (b - a) * HOP_SECONDS)) : null,
    range: null
  };
}

// ---------- Scoring and coaching ----------

// Voice checks. Each limit sits outside what native speakers did on the test
// recordings (tools/fake_learner_voices.py), so a native voice is rarely told
// to change; see the README for how often each problem is caught.
export const VOICE_LIMITS = {
  quietDb: -45, // speech level, dB below full scale
  clipped: 0.002, // share of samples at the microphone's limit
  snrDb: 15, // speech above background noise
  fastRate: 12, // syllables per second (native voices: about 5)
  narrowRange: 2.5, // semitones between the word's high and low pitch
  nativeRange: 7 // typical native range, quoted in the advice
};

// target: from targetSyllables(). transcript: recogniser text, or null when
// speech recognition was unavailable. tones: from detectTones(); a plain
// number stands for a pitch that fits only that tone. voice: from
// detectTones(), for advice on the voice as a whole.
//
// Returns the percentage of checked parts that were right, each syllable's
// parts, `voiceOk` (one more part: pace, volume and pitch range, when a
// recording was measured) and `advice`: what to change, most important first.
export function scorePronunciation(target, transcript, tones, voice = null) {
  const soundsChecked = transcript != null;
  const matched = soundsChecked ? alignSyllables(target, heardSyllables(transcript)) : [];
  let right = 0;
  let checked = 0;
  const count = ok => {
    if (ok == null) return ok;
    checked++;
    if (ok) right++;
    return ok;
  };

  const syllables = target.map((syllable, i) => {
    const heard = soundsChecked ? matched[i] : undefined;
    const initial = {
      expected: syllable.initial,
      heard: heard?.initial ?? null,
      ok: count(soundsChecked ? Boolean(heard) && heard.initial === syllable.initial : null)
    };
    const final = {
      expected: syllable.final,
      heard: heard?.final ?? null,
      ok: count(soundsChecked ? Boolean(heard) && heard.final === syllable.final : null)
    };
    const accepted = acceptedTones(target, i);
    const pitch = typeof tones[i] === "number" ? { heard: tones[i], fits: [tones[i]] } : tones[i];
    const ok = accepted && pitch ? accepted.some(tone => pitch.fits.includes(tone)) : null;
    // When wrong, name a tone it does sound like, if there is a clear one.
    const wrong = ok === false ? pitch.fits.filter(tone => !accepted.includes(tone)) : [];
    const sounded = ok !== false ? pitch?.heard ?? null
      : wrong.includes(pitch.heard) ? pitch.heard
        : wrong[0] ?? (accepted.includes(pitch.heard) ? null : pitch.heard);
    const tone = { expected: syllable.tone, heard: sounded, ok: count(ok), shape: pitch?.shape ?? null };
    const advice = [
      ...soundAdvice(syllable, heard),
      ...(ok === false ? [toneAdvice(syllable, tone, i === target.length - 1, target.length === 1, accepted.includes(2) && syllable.tone === 3)] : [])
    ].map(item => ({ ...item, syllable: i }));
    return { ...syllable, missed: soundsChecked && !heard, heardChar: heard?.char ?? null, initial, final, tone, advice, tips: advice.map(item => item.text) };
  });

  // If the recogniser heard every character, syllables that ran together
  // aren't missing; their tones are just left unchecked.
  const heardAll = soundsChecked && syllables.every(syllable => !syllable.missed);
  const forVoice = voiceAdvice(target, voice, heardAll);
  const voiceOk = count(voice && voice.syllables > 0 ? forVoice.length === 0 : null);
  const advice = [...forVoice, ...syllables.flatMap(syllable => syllable.advice)].sort((a, b) => a.priority - b.priority);

  return {
    percent: checked ? Math.round(right / checked * 100) : null,
    right,
    checked,
    soundsChecked,
    tonesChecked: syllables.some(syllable => syllable.tone.ok != null),
    syllables,
    voice,
    voiceOk,
    advice
  };
}

// Advice priorities: problems that stop the check from working come first,
// then tones and pitch, then individual sounds.
const BLOCKING = 1;
const PITCH = 2;
const SOUND = 3;

function soundAdvice(syllable, heard) {
  const label = `${syllable.char} ${syllable.pinyin}:`;
  if (heard === null) return [{ code: "missed", priority: SOUND, text: `${label} this syllable was not heard. Say every syllable clearly.` }];
  if (!heard) return [];
  const advice = [];
  if (heard.initial !== syllable.initial) {
    const tip = SOUND_TIPS[`${syllable.initial}>${heard.initial}`];
    advice.push({ code: "initial", priority: SOUND, text: `${label} the start sounded like “${heard.initial || "–"}”, not “${syllable.initial || "–"}”${tip ? ` — ${tip}` : ""}.` });
  }
  if (heard.final !== syllable.final) {
    const tip = SOUND_TIPS[`${syllable.final}>${heard.final}`];
    advice.push({ code: "final", priority: SOUND, text: `${label} the vowel part sounded like “${heard.final}”, not “${syllable.final}”${tip ? ` — ${tip}` : ""}.` });
  }
  return advice;
}

// What to change in the pitch, from the shape that was measured. It says what
// the pitch did (rose 0.4 semitones…) rather than guessing which tone was
// meant, because naming the tone is the least reliable part.
function toneAdvice(syllable, tone, last, alone, beforeThird) {
  const label = `${syllable.char} ${syllable.pinyin}:`;
  const advice = text => ({ code: "tone", priority: PITCH, text: `${label} ${text}` });
  if (!tone.shape) {
    return advice(tone.heard
      ? `the tone sounded ${TONE_NAMES[tone.heard]} (${tone.heard}); it should be ${TONE_NAMES[tone.expected]} (${tone.expected}).`
      : `the tone didn't sound ${TONE_NAMES[tone.expected]} (${tone.expected}). Listen again and copy the pitch.`);
  }
  const { start, end, level } = tone.shape;
  const rise = end - start;
  const amount = value => `${Math.abs(value).toFixed(1)} semitones`;
  const moved = rise >= 0.5 ? `rose ${amount(rise)}` : rise <= -0.5 ? `fell ${amount(rise)}` : "stayed flat";
  const height = level > 0.5 ? "high" : level < -1.5 ? "low" : "in the middle";
  switch (tone.expected) {
    case 1:
      return Math.abs(rise) >= 1.5 || alone
        ? advice(`tone 1 stays high and level, but your pitch ${moved}. Hold it steady at the top of your voice, like singing one long note.`)
        : advice(`tone 1 sits at the top of your voice, but this syllable was ${height}. Start it higher and keep it level.`);
    case 2:
      return advice(`tone 2 rises from the middle to the top, like asking “huh?”, but your pitch ${moved}. Start lower and push it up to the end.`);
    case 3:
      if (beforeThird) {
        return advice(`before another third tone, this one is said as a rising second tone, but your pitch ${moved}. Start in the middle and rise, like asking “huh?”.`);
      }
      return last || alone
        ? advice(`tone 3 dips low, then may come back up, but your pitch ${moved} and stayed ${height}. Drop your voice low and relaxed first.`)
        : advice(`inside a word tone 3 is just low, but this syllable stayed ${height}. Drop your voice low and keep it short.`);
    default:
      return advice(`tone 4 drops sharply from high to low, like a firm “No!”, but your pitch ${moved}. Start high and fall about 3 semitones.`);
  }
}

function voiceAdvice(target, voice, heardAll) {
  if (!voice) return [];
  const advice = [];
  const add = (code, priority, text) => advice.push({ code, priority, text });
  if (voice.loudness < VOICE_LIMITS.quietDb) {
    add("too-quiet", BLOCKING, "Your voice was very quiet. Hold the phone about 20 cm from your mouth and speak up.");
  } else if (voice.clipped > VOICE_LIMITS.clipped) {
    add("clipping", BLOCKING, "Your voice was too loud for the microphone, so it distorted. Hold the phone a little further away.");
  }
  if (voice.snr < VOICE_LIMITS.snrDb && voice.loudness >= VOICE_LIMITS.quietDb) {
    add("noisy", BLOCKING, `There was a lot of background noise (your voice was only ${Math.round(voice.snr)} dB above it). Try a quieter place.`);
  }
  if (voice.syllables > 0 && voice.syllables < target.length && !heardAll) {
    add("missing-syllable", BLOCKING, `I could only make out ${voice.syllables} of ${target.length} syllables. Say every syllable — ${target.map(syllable => syllable.pinyin).join(" · ")} — with a tiny break between them.`);
  }
  if (voice.rate > VOICE_LIMITS.fastRate) {
    add("too-fast", BLOCKING, `You spoke at about ${voice.rate.toFixed(0)} syllables a second. Slow down to about 4, so every tone has time to rise or fall.`);
  }
  // Words of only first tones are meant to stay level.
  const moving = target.length > 1 && target.some(syllable => syllable.tone > 1);
  if (moving && voice.range != null && voice.range < VOICE_LIMITS.narrowRange) {
    add("narrow-range", PITCH, `Your pitch only moved ${voice.range.toFixed(1)} semitones across the word; native speakers use about ${VOICE_LIMITS.nativeRange}. Make high tones higher and low tones lower — exaggerate at first.`);
  }
  return advice;
}

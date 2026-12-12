// Runs the pronunciation check on native and faked learner recordings and
// reports, for each problem, the average score and how often the learner is
// given the right advice. Recordings come from tools/fake_learner_voices.py.
//
//   npm run simulate              table for the terminal / README
//   npm run simulate -- --json    also writes .cache/simulation.json
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pinyin } from "pinyin-pro";
import { detectTones, scorePronunciation, splitSyllable, targetSyllables } from "../pronunciation.js";
import { vocabulary } from "../vocabulary.js";

const DIR = new URL("../.cache/voices/", import.meta.url);
if (!existsSync(new URL("manifest.json", DIR))) {
  console.error("No recordings yet. See tools/fake_learner_voices.py for how to make them.");
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(new URL("manifest.json", DIR)));

// The advice that fixes each faked problem. Any of these counts as caught.
const EXPECTED = {
  "wrong-tone": ["tone"],
  monotone: ["narrow-range", "tone"],
  "narrow-range": ["narrow-range", "tone"],
  "too-fast": ["too-fast", "missing-syllable"],
  "too-quiet": ["too-quiet"],
  noisy: ["noisy"],
  clipping: ["clipping"],
  "missing-syllable": ["missing-syllable", "missed"]
};

// Sounds learners often mix up: [said instead, expected].
const SOUND_SWAPS = [
  ["initial", "zh", "z"], ["initial", "ch", "c"], ["initial", "sh", "s"], ["initial", "z", "zh"], ["initial", "s", "sh"],
  ["initial", "n", "l"], ["initial", "l", "n"], ["initial", "r", "l"], ["initial", "b", "p"], ["initial", "d", "t"],
  ["initial", "g", "k"], ["initial", "j", "q"], ["initial", "f", "h"], ["initial", "h", "f"],
  ["final", "ang", "an"], ["final", "an", "ang"], ["final", "eng", "en"], ["final", "en", "eng"], ["final", "ing", "in"], ["final", "in", "ing"]
];

// One common character for each toneless syllable, to fake what a speech
// recogniser would write for a mispronounced syllable.
const charFor = new Map();
for (let code = 0x4e00; code <= 0x9fa5; code++) {
  const char = String.fromCodePoint(code);
  const base = pinyin(char, { toneType: "none" });
  if (!charFor.has(base)) charFor.set(base, char);
}

const rows = {};
const record = (problem, result, caught, example) => {
  const row = rows[problem] ??= { count: 0, scoreSum: 0, scored: 0, caught: 0, adviceAny: 0, examples: [], codes: {} };
  row.count++;
  if (result.percent != null) {
    row.scoreSum += result.percent;
    row.scored++;
  }
  if (caught) row.caught++;
  if (result.advice.length) row.adviceAny++;
  result.advice.forEach(item => { row.codes[item.code] = (row.codes[item.code] || 0) + 1; });
  if (example && row.examples.length < 3) row.examples.push(example);
};

const nativeAudio = new Map();
for (const item of manifest) {
  const buffer = readFileSync(new URL(item.file, DIR));
  const samples = new Float32Array(buffer.buffer, buffer.byteOffset, buffer.length / 4);
  const word = vocabulary[item.word];
  const target = targetSyllables(word);
  const { tones, voice } = detectTones(samples, item.rate, target.length);
  // Sounds are taken as right here, so only the voice problem is measured.
  // A syllable that wasn't said is also missing from the recogniser's text.
  const transcript = item.problem === "missing-syllable" ? [...word.hanzi].slice(0, -1).join("") : word.hanzi;
  const result = scorePronunciation(target, transcript, tones, voice);
  if (item.problem === "textbook-tone") {
    // A clear, textbook tone is right: it should get no tone advice.
    const flagged = result.advice.find(advice => advice.code === "tone" && advice.syllable === item.syllable);
    record("textbook tone (should pass)", result, !flagged, flagged?.text);
    continue;
  }
  if (item.problem === "native") {
    nativeAudio.set(`${item.voice}/${item.word}`, { tones, voice });
    record("native", result, result.advice.length === 0, result.advice[0]?.text);
    continue;
  }
  const expected = EXPECTED[item.problem];
  const relevant = result.advice.filter(advice => expected.includes(advice.code)
    && (item.syllable == null || advice.syllable == null || advice.syllable === item.syllable));
  const name = item.problem === "wrong-tone" ? `wrong tone: ${target[item.syllable].tone} said as ${item.tone}` : item.problem;
  record(name, result, relevant.length > 0, relevant[0]?.text);
  if (item.problem === "wrong-tone") record("wrong tone (all)", result, relevant.length > 0, relevant[0]?.text);
  if (item.problem === "missing-syllable") {
    // Without a recogniser (e.g. Firefox), only the audio can tell.
    const audioOnly = scorePronunciation(target, null, tones, voice);
    const found = audioOnly.advice.find(advice => advice.code === "missing-syllable");
    record("missing-syllable (no recogniser)", audioOnly, Boolean(found), found?.text);
  }
}

// Recogniser mistakes, on the native recordings' pitch.
for (const [key, { tones, voice }] of nativeAudio) {
  const word = vocabulary[key.split("/")[1]];
  const target = targetSyllables(word);
  const chars = [...word.hanzi];
  for (const [part, expected, said] of SOUND_SWAPS) {
    const i = target.findIndex(syllable => syllable[part] === expected);
    if (i < 0) continue;
    const syllable = target[i];
    const base = part === "initial" ? said + syllable.final : syllable.initial + said;
    const char = charFor.get(base);
    if (!char || splitSyllable(base)[part] !== said) continue;
    const transcript = chars.map((c, j) => j === i ? char : c).join("");
    const result = scorePronunciation(target, transcript, tones, voice);
    const caught = result.advice.some(advice => advice.code === part && advice.syllable === i);
    record(`sound: ${expected} said as ${said}`, result, caught, caught ? result.advice.find(a => a.code === part).text : null);
  }
  const dropped = chars.slice(0, -1).join("");
  if (chars.length > 1) {
    const result = scorePronunciation(target, dropped, tones, voice);
    record("sound: dropped character", result, result.advice.some(a => a.code === "missed"), result.advice.find(a => a.code === "missed")?.text);
  }
  const extra = scorePronunciation(target, `${word.hanzi}啊`, tones, voice);
  record("sound: extra character", extra, extra.syllables.every(s => s.initial.ok && s.final.ok), null);
  const empty = scorePronunciation(target, null, tones, voice);
  record("sound: recogniser gave nothing", empty, !empty.soundsChecked && empty.percent != null, null);
  const english = scorePronunciation(target, "hello", tones, voice);
  record("sound: recogniser gave English", english, english.advice.some(a => a.code === "missed"), null);
}

const percent = (a, b) => b ? `${Math.round(a / b * 100)}%` : "–";
const lines = [
  "| Problem | Tries | Average score | Caught (right advice) | Example advice |",
  "|---|---:|---:|---:|---|"
];
for (const [problem, row] of Object.entries(rows)) {
  const caughtLabel = problem === "native" ? `${percent(row.caught, row.count)} got no advice`
    : problem.startsWith("textbook") ? `${percent(row.caught, row.count)} passed` : percent(row.caught, row.count);
  lines.push(`| ${problem} | ${row.count} | ${row.scored ? Math.round(row.scoreSum / row.scored) + "%" : "–"} | ${caughtLabel} | ${(row.examples[0] || "").replace(/\|/g, "/")} |`);
}
console.log(lines.join("\n"));
console.log("\nNative recordings: advice given, by kind:", JSON.stringify(rows.native.codes));
if (process.argv.includes("--json")) {
  writeFileSync(new URL("../.cache/simulation.json", import.meta.url), JSON.stringify(rows, null, 1));
}

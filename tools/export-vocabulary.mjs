// Prints words as JSON, with each syllable's tone, for
// tools/fake_learner_voices.py.
//
//   node tools/export-vocabulary.mjs              the app's vocabulary
//   node tools/export-vocabulary.mjs --training   tools/training-words.txt
//                                                 (minus vocabulary words)
import { readFileSync } from "node:fs";
import { pinyin } from "pinyin-pro";
import { targetSyllables } from "../pronunciation.js";
import { vocabulary } from "../vocabulary.js";

let words = vocabulary;
if (process.argv.includes("--training")) {
  const known = new Set(Object.values(vocabulary).map(word => word.hanzi));
  const list = readFileSync(new URL("training-words.txt", import.meta.url), "utf8")
    .split("\n").filter(line => !line.startsWith("#")).join(" ").split(/\s+/).filter(Boolean);
  words = Object.fromEntries([...new Set(list)].filter(hanzi => !known.has(hanzi))
    .map(hanzi => [hanzi, { hanzi, pinyin: pinyin(hanzi, { type: "array" }).join("") }]));
}
console.log(JSON.stringify(Object.fromEntries(Object.entries(words).map(([key, word]) => [
  key,
  { hanzi: word.hanzi, pinyin: word.pinyin, tones: targetSyllables(word).map(syllable => syllable.tone) }
]))));

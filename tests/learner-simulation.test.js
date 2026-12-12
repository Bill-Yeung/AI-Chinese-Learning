// Simulated learners: each common problem must give a lower score and the
// advice that fixes it, and a good voice must get none. See learner-voice.js.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { detectTones, scorePronunciation } from "../pronunciation.js";
import { vocabulary } from "../vocabulary.js";
import { RATE, learnerVoice } from "./learner-voice.js";

const WORDS = ["cup", "laptop", "apple", "refrigerator", "microwave", "book", "umbrella", "tv", "bowl"];
const VOICES = [{ base: 120, seed: 3 }, { base: 220, seed: 8 }];

// Checks one try, as the app does: pitch from the recording, sounds from the
// recogniser's text (the word itself unless given).
function check(key, options = {}, transcript = vocabulary[key].hanzi) {
  const { samples, target, syllable } = learnerVoice(vocabulary[key], options);
  const { tones, voice } = detectTones(samples, RATE, target.length);
  return { ...scorePronunciation(target, transcript, tones, voice), syllable };
}

const codes = result => result.advice.map(advice => advice.code);
const label = (key, voice) => `${vocabulary[key].hanzi} at ${voice.base} Hz`;

describe("a good voice", () => {
  for (const key of WORDS) {
    for (const voice of VOICES) {
      test(`${label(key, voice)} scores 100% with no advice`, () => {
        const result = check(key, voice);
        assert.deepEqual(result.advice.map(advice => advice.text), []);
        assert.equal(result.percent, 100);
        assert.equal(result.voiceOk, true);
      });
    }
  }
});

describe("voice problems are found and explained", () => {
  const cases = [
    { problem: "wrong-tone", expect: ["tone"] },
    { problem: "monotone", expect: ["narrow-range", "tone"], words: ["laptop", "apple", "microwave", "umbrella", "tv"] },
    { problem: "narrow-range", expect: ["narrow-range", "tone"], words: ["laptop", "apple", "microwave", "tv"] },
    { problem: "too-fast", expect: ["too-fast", "missing-syllable"], words: ["laptop", "apple", "microwave", "refrigerator", "tv"] },
    { problem: "too-quiet", expect: ["too-quiet"] },
    { problem: "noisy", expect: ["noisy"] },
    { problem: "clipping", expect: ["clipping"] },
    // A recogniser would also miss the syllable that wasn't said.
    { problem: "missing-syllable", expect: ["missing-syllable", "missed"], words: ["cup", "laptop", "apple", "microwave", "tv", "umbrella"], transcript: hanzi => hanzi.slice(0, -1) },
    // Without a recogniser, only the audio can tell. That works at a fluent
    // pace; in slow speech one long syllable looks just like two that ran
    // together, so it can't be told (see README, Limitations).
    { problem: "missing-syllable", expect: ["missing-syllable"], words: ["cup", "laptop", "apple", "microwave", "tv", "umbrella"], transcript: () => null, name: "missing-syllable (no recogniser, fluent pace)", pace: 0.4 }
  ];
  for (const { problem, expect, words = WORDS, transcript = hanzi => hanzi, name = problem, pace = 1 } of cases) {
    for (const key of words) {
      for (const voice of VOICES) {
        test(`${name}: ${label(key, voice)}`, () => {
          const said = transcript(vocabulary[key].hanzi);
          const good = check(key, { ...voice, pace }, said === null ? null : vocabulary[key].hanzi);
          const result = check(key, { ...voice, problem, pace }, said);
          assert.ok(codes(result).some(code => expect.includes(code)), `expected ${expect.join(" or ")}, got ${JSON.stringify(codes(result))}`);
          assert.ok(result.percent < good.percent, `score ${result.percent} should be below ${good.percent}`);
          if (problem === "wrong-tone") {
            assert.ok(result.advice.some(advice => advice.code === "tone" && advice.syllable === result.syllable), "advice names the wrong syllable");
          }
        });
      }
    }
  }
});

describe("advice tells the learner how to change their voice", () => {
  test("a falling first tone: hold it level, with the measured fall", () => {
    const result = check("book", { problem: "wrong-tone", base: 200 }); // 书 shū said falling
    const tip = result.advice.find(advice => advice.code === "tone").text;
    assert.match(tip, /书 shū: tone 1 stays high and level, but your pitch fell \d+\.\d semitones/);
    assert.match(tip, /Hold it steady/);
  });

  test("a level fourth tone: start high and fall", () => {
    const result = check("tv", { problem: "wrong-tone", base: 200, syllable: 0 }); // 电 diàn said level
    const tip = result.advice.find(advice => advice.code === "tone").text;
    assert.match(tip, /电 diàn: tone 4 drops sharply/);
    assert.match(tip, /Start high and fall about 3 semitones/);
  });

  test("a narrow range says how wide to go", () => {
    const result = check("laptop", { problem: "monotone", base: 150 });
    const tip = result.advice.find(advice => advice.code === "narrow-range")?.text ?? "";
    assert.match(tip, /Your pitch only moved \d+\.\d semitones across the word; native speakers use about 7/);
  });

  test("problems that stop the check come first", () => {
    const result = check("laptop", { problem: "too-quiet", base: 150 });
    assert.equal(result.advice[0].code, "too-quiet");
  });

  test("sound mistakes get a mouth tip", () => {
    const result = check("book", { base: 150 }, "苏"); // shū heard as sū
    const tip = result.advice.find(advice => advice.code === "initial").text;
    assert.match(tip, /sounded like “s”, not “sh” — curl the tongue tip back for sh/);
    assert.equal(result.percent, 75); // 3 of 4 parts: start sound wrong
  });

  test("a dropped character is pointed out", () => {
    const result = check("microwave", { base: 150 }, "微炉");
    assert.ok(result.advice.some(advice => advice.code === "missed" && advice.syllable === 1));
  });

  test("silence gives no score rather than a wrong one", () => {
    const target = scorePronunciation([], null, []);
    assert.equal(target.percent, null);
  });
});

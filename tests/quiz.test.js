import assert from "node:assert/strict";
import { test } from "node:test";
import { vocabulary } from "../vocabulary.js";
import {
  QUESTION_TYPES, answerXp, buildLesson, checkAnswer, dayStreak, makeQuestion, seededRandom, toneVariants
} from "../quiz.js";

const labels = Object.keys(vocabulary);

test("tone variants keep the sounds and change only tones", () => {
  const strip = text => text.normalize("NFD").replace(/[̀-ͯ]/g, "");
  for (const label of labels) {
    const { pinyin } = vocabulary[label];
    const variants = toneVariants(pinyin, 3, seededRandom(label.length));
    assert.equal(variants.length, 3, label);
    assert.equal(new Set(variants).size, 3, label);
    for (const variant of variants) {
      assert.notEqual(variant, pinyin, label);
      assert.equal(strip(variant), strip(pinyin), `${label}: ${variant}`);
    }
  }
});

test("every question type can be made for every word that suits it", () => {
  const random = seededRandom(7);
  for (const label of labels) {
    for (const type of QUESTION_TYPES) {
      if (type === "build" && [...vocabulary[label].hanzi].length < 2) continue;
      const question = makeQuestion(type, label, vocabulary, ["cup"], random);
      if (question.options) {
        assert.equal(question.options.length, 4, `${type} ${label}`);
        assert.equal(new Set(question.options).size, 4, `${type} ${label} has duplicate options`);
        assert.ok(question.options.includes(question.answer), `${type} ${label}`);
        assert.ok(checkAnswer(question, question.answer));
      }
      if (type === "build") {
        assert.ok([...question.answer].every(char => question.tiles.includes(char)));
        assert.ok(question.tiles.length > [...question.answer].length);
      }
      if (type === "match") {
        assert.equal(question.pairs.length, 4);
        assert.equal(new Set(question.pairs.map(pair => pair.meaning)).size, 4);
      }
      if (type === "write") assert.equal(question.answer, [...vocabulary[label].hanzi][question.charIndex]);
    }
  }
});

test("hanzi options have the same length as the answer when possible", () => {
  const question = makeQuestion("hanzi", "cup", vocabulary, [], seededRandom(3));
  assert.ok(question.options.every(option => [...option].length === 2));
});

test("a lesson uses every saved word and starts with weak ones", () => {
  const saved = ["cup", "book", "laptop", "apple"];
  const lesson = buildLesson(vocabulary, saved, { random: seededRandom(11), weak: ["apple"] });
  assert.equal(lesson.length, 10);
  assert.equal(lesson[0].label, "apple");
  assert.deepEqual(new Set(lesson.map(question => question.label)), new Set(saved));
  assert.ok(new Set(lesson.map(question => question.type)).size >= 6, "a lesson mixes question kinds");
});

test("a lesson respects what the device and learner allow", () => {
  const lesson = buildLesson(vocabulary, ["book"], {
    random: seededRandom(5), canListen: false, canSpeak: false, canWrite: false
  });
  const types = new Set(lesson.map(question => question.type));
  for (const type of ["listen", "speak", "write", "build"]) assert.ok(!types.has(type), type);
  assert.deepEqual(buildLesson(vocabulary, []), []);
  const only = buildLesson(vocabulary, ["cup"], { types: ["write"], length: 3, random: seededRandom(1) });
  assert.deepEqual(only.map(question => question.type), ["write", "write", "write"]);
});

test("XP and day streaks", () => {
  assert.equal(answerXp(true, false), 10);
  assert.equal(answerXp(true, true), 5);
  assert.equal(answerXp(false, false), 0);
  const today = new Date(2026, 11, 3);
  assert.equal(dayStreak(["2026-12-01", "2026-12-02", "2026-12-03"], today), 3);
  assert.equal(dayStreak(["2026-12-01", "2026-12-02"], today), 2, "yesterday still counts");
  assert.equal(dayStreak(["2026-11-30"], today), 0);
});

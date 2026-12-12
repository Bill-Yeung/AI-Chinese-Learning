// Builds a short lesson from the learner's saved words, in the style of a
// Duolingo lesson: recognise the word first (meaning, character, sound, tone),
// then produce it (build, say, write). Every saved word can come up, and the
// wrong answers come from the whole vocabulary, so a lesson works even with
// one saved word. Pure functions only, so they can be tested in Node.

export const QUESTION_TYPES = ["meaning", "hanzi", "listen", "tone", "match", "build", "speak", "write"];

// Wrong answers on these come back at the end of the lesson until they are
// right. Say and Write are long, so a miss counts and the lesson moves on.
export const REQUEUED = new Set(["meaning", "hanzi", "listen", "tone", "build"]);

// Recognition first, production last, with variety in between.
const ORDER = ["meaning", "hanzi", "listen", "tone", "match", "build", "speak", "listen", "write", "hanzi"];
const FALLBACK = { listen: "meaning", build: "hanzi", speak: "tone", write: "build", match: "meaning", tone: "hanzi" };

const TONE_MARKS = {
  a: "āáǎà", e: "ēéěè", i: "īíǐì", o: "ōóǒò", u: "ūúǔù", ü: "ǖǘǚǜ"
};
const MARKED = Object.fromEntries(Object.entries(TONE_MARKS).flatMap(([base, marks]) =>
  [...marks].map((mark, i) => [mark, { base, tone: i + 1 }])));

// Small seeded generator, so a lesson can be replayed in tests.
export function seededRandom(seed = Date.now()) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(items, random = Math.random) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// The same pinyin with one (sometimes two) tones changed, e.g. bēizi →
// béizi, bèizi, běizi. These are the answers a learner who knows the sounds
// but not the tones would pick.
export function toneVariants(pinyin, count = 3, random = Math.random) {
  const chars = [...pinyin];
  const marked = chars.flatMap((char, i) => (MARKED[char] ? [i] : []));
  const swap = (list, index, tone) => {
    const copy = [...list];
    copy[index] = TONE_MARKS[MARKED[list[index]].base][tone - 1];
    return copy;
  };
  const otherTones = index => [1, 2, 3, 4].filter(tone => tone !== MARKED[chars[index]].tone);
  const single = marked.flatMap(index => otherTones(index).map(tone => swap(chars, index, tone).join("")));
  const double = marked.length < 2 ? [] : marked.flatMap((a, i) => marked.slice(i + 1).flatMap(b =>
    otherTones(a).flatMap(toneA => otherTones(b).map(toneB => swap(swap(chars, a, toneA), b, toneB).join("")))));
  const picks = shuffle(single, random).slice(0, double.length ? count - 1 : count);
  const extra = shuffle(double, random).slice(0, count - picks.length);
  return shuffle([...new Set([...picks, ...extra])], random).slice(0, count);
}

function others(vocabulary, label, test = () => true) {
  const word = vocabulary[label];
  return Object.keys(vocabulary).filter(key => key !== label && vocabulary[key].hanzi !== word.hanzi &&
    vocabulary[key].meaning !== word.meaning && test(vocabulary[key]));
}

// Wrong answers: saved words first (they are the ones the learner could mix
// up), then words of the same length, so the length does not give it away.
function distractors(vocabulary, label, saved, count, random) {
  const length = [...vocabulary[label].hanzi].length;
  const sameLength = word => [...word.hanzi].length === length;
  const ranked = [
    ...shuffle(others(vocabulary, label, sameLength).filter(key => saved.includes(key)), random),
    ...shuffle(others(vocabulary, label, sameLength).filter(key => !saved.includes(key)), random),
    ...shuffle(others(vocabulary, label, word => !sameLength(word)), random)
  ];
  return [...new Set(ranked)].slice(0, count);
}

function choiceQuestion(type, label, vocabulary, saved, random) {
  const field = type === "meaning" ? "meaning" : "hanzi";
  const options = shuffle([label, ...distractors(vocabulary, label, saved, 3, random)], random)
    .map(key => vocabulary[key][field]);
  return { type, label, options, answer: vocabulary[label][field] };
}

export function makeQuestion(type, label, vocabulary, saved = [], random = Math.random) {
  const word = vocabulary[label];
  const chars = [...word.hanzi];
  switch (type) {
    case "meaning":
    case "hanzi":
    case "listen":
      return choiceQuestion(type, label, vocabulary, saved, random);
    case "tone": {
      const options = shuffle([word.pinyin, ...toneVariants(word.pinyin, 3, random)], random);
      return { type, label, options, answer: word.pinyin };
    }
    case "build": {
      const pool = [...new Set(distractors(vocabulary, label, saved, 12, random)
        .flatMap(key => [...vocabulary[key].hanzi]).filter(char => !chars.includes(char)))];
      const tiles = shuffle([...chars, ...shuffle(pool, random).slice(0, chars.length > 3 ? 2 : 3)], random);
      return { type, label, tiles, answer: word.hanzi };
    }
    case "match": {
      const labels = shuffle([label, ...distractors(vocabulary, label, saved, 3, random)], random);
      return {
        type, label,
        pairs: labels.map(key => ({ label: key, hanzi: vocabulary[key].hanzi, meaning: vocabulary[key].meaning })),
        left: shuffle(labels, random),
        right: shuffle(labels, random)
      };
    }
    case "speak":
      return { type, label, answer: word.hanzi };
    case "write": {
      // One character of the word, shown as a gap in the word.
      const charIndex = Math.floor(random() * chars.length);
      return { type, label, charIndex, answer: chars[charIndex] };
    }
    default:
      throw new Error(`Unknown question type ${type}`);
  }
}

function usable(type, label, vocabulary, { canListen, canSpeak, canWrite }) {
  if (type === "listen") return canListen;
  if (type === "speak") return canSpeak;
  if (type === "write") return canWrite;
  if (type === "build") return [...vocabulary[label].hanzi].length > 1;
  return true;
}

// Picks the questions for one lesson. Weak words (missed last time) and words
// with practice steps left come first, and every saved word is used before
// any word repeats.
export function buildLesson(vocabulary, savedLabels, {
  length = ORDER.length, random = Math.random, canListen = true, canSpeak = true, canWrite = true,
  weak = [], incomplete = [], types = null
} = {}) {
  const saved = savedLabels.filter(label => vocabulary[label]);
  if (!saved.length) return [];
  const priority = label => (weak.includes(label) ? 0 : incomplete.includes(label) ? 1 : 2);
  const ordered = shuffle(saved, random).sort((a, b) => priority(a) - priority(b));
  const options = { canListen, canSpeak, canWrite };
  const template = types?.length ? types : ORDER;
  const questions = [];
  for (let i = 0; i < length; i++) {
    const label = ordered[i % ordered.length];
    let type = template[i % template.length];
    for (let guard = 0; guard < 4 && !usable(type, label, vocabulary, options); guard++) type = FALLBACK[type];
    if (!usable(type, label, vocabulary, options)) type = "meaning";
    questions.push({ id: i, ...makeQuestion(type, label, vocabulary, saved, random) });
  }
  return questions;
}

// True when the learner's response is right. `response` is the option text
// for choice questions and the joined tile characters for build.
export function checkAnswer(question, response) {
  return response != null && response === question.answer;
}

// XP for one answer: full marks first time, half on a retry.
export function answerXp(correct, retry) {
  return correct ? (retry ? 5 : 10) : 0;
}

// Consecutive days with a finished lesson, counting today or yesterday.
export function dayStreak(days, today = new Date()) {
  const set = new Set(days);
  const key = date => date.toISOString().slice(0, 10);
  const cursor = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
  if (!set.has(key(cursor))) cursor.setUTCDate(cursor.getUTCDate() - 1);
  let streak = 0;
  while (set.has(key(cursor))) {
    streak++;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return streak;
}

export function localDay(date = new Date()) {
  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())).toISOString().slice(0, 10);
}

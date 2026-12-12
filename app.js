import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";
import { createYoloSession, runYoloInference } from "./yolo.js";
import { vocabulary } from "./vocabulary.js";
import { REQUEUED, answerXp, buildLesson, checkAnswer, dayStreak, localDay } from "./quiz.js";
import { canRecognizeSpeech, recordAttempt } from "./speech.js";
import {
  MIN_STROKE_LENGTH, OneEuroFilter, checkStroke, classifyHand, drawWriting, loadCharacter, pathLength, scoreCharacter,
  strokeOffset, trimStroke
} from "./writing.js";

// Relative to the site root, which is a sub-path on GitHub Pages.
const YOLO_MODEL_URL = `${import.meta.env.BASE_URL}models/yolo11n.onnx`;
const HAND_MODEL_URL = `${import.meta.env.BASE_URL}models/hand_landmarker.task`;
// Keep detail on small objects and scan at a desktop-friendly cadence.
// Inference stays serial when a frame takes longer than the interval.
const YOLO_INPUT_SIZE = 640;
const OBJECT_CONFIDENCE = 0.45;
const OBJECT_INFERENCE_INTERVAL_MS = 300;
const SCAN_WAIT_MS = 15000;
const STROKE_WAIT_MS = 30000;
// Questions in one lesson. Wrong answers on quick questions come back at the end.
const LESSON_LENGTH = 10;
// A written character with at most this many wrong tries counts as right.
const QUIZ_WRITE_PASS = 70;
// The hand cursor only clicks buttons while scanning, so it can be slower;
// writing needs the faster rate for smooth strokes.
const HAND_INFERENCE_INTERVAL_MS = 100;
const WRITING_HAND_INTERVAL_MS = 25;
const NMS_IOU_THRESHOLD = 0.45;
// A new object must win this many detections in a row before the card
// switches to it, so similar objects (杯子 / 瓶子) don't make the card flicker.
const LABEL_CONFIRM_DETECTIONS = 3;
// Thumb–index gap relative to palm size (wrist → middle knuckle).
const PINCH_DOWN_THRESHOLD = 0.3;
const PINCH_UP_THRESHOLD = 0.45;
const PINCH_DEBOUNCE_MS = 500;
// One Euro filter for the fingertip: lower minCutoff = steadier but laggier,
// higher beta = less lag on fast strokes.
const POINTER_FILTER = { minCutoff: 1.0, beta: 3.0 };
const GESTURE_STABLE_FRAMES = 2;
const MIN_POINT_GAP = 0.006;
// The grid sits a little above centre: with the hand below the fingertip,
// writing near the bottom edge would push the wrist out of view and lose tracking.
const WRITING_BOX_RATIO = 0.72;
const WRITING_BOX_RAISE = 0.05;
const HINT_ANIMATION_MS = 1100;
// A wrong stroke stays on screen in red this long, so you can see what was drawn.
const REJECT_FLASH_MS = 900;
// Wrong tries on the same stroke before its hint plays by itself, and before
// the stroke is filled in for you so you never get stuck on it.
const AUTO_HINT_MISSES = 2;
const AUTO_FILL_MISSES = 3;
// Table mode: hold the fingertip still this long to put the pen down / lift it.
// Lifting waits longer, so tracing slowly is not mistaken for a pause.
const DWELL_MS = 350;
const DWELL_END_MS = 650;
// How far (in grid units) the fingertip may wander and still count as still.
const DWELL_RADIUS = 0.035;
// Guided table writing: reaching the next stroke's start puts the pen down,
// and reaching its end after tracing most of it lifts the pen.
const GUIDE_RADIUS = 0.09;
const GUIDE_MIN_TRACED = 0.8;
// The fingertip must stay on the start dot this long, so passing over it
// does not start a stroke.
const GUIDE_START_MS = 150;
// Seen from above, a pointing finger is sometimes misread as curled for a
// frame or two, and the hand can drop out briefly. The pen only lifts when
// that lasts this long.
const LIFT_GRACE_MS = 300;
// A pronunciation try at or above this counts as "Say the word" done.
const SPEAK_PASS_PERCENT = 70;
const COCO_LABELS = [
  "person", "bicycle", "car", "motorcycle", "airplane", "bus", "train", "truck", "boat", "traffic light",
  "fire hydrant", "stop sign", "parking meter", "bench", "bird", "cat", "dog", "horse", "sheep", "cow",
  "elephant", "bear", "zebra", "giraffe", "backpack", "umbrella", "handbag", "tie", "suitcase", "frisbee",
  "skis", "snowboard", "sports ball", "kite", "baseball bat", "baseball glove", "skateboard", "surfboard",
  "tennis racket", "bottle", "wine glass", "cup", "fork", "knife", "spoon", "bowl", "banana", "apple",
  "sandwich", "orange", "broccoli", "carrot", "hot dog", "pizza", "donut", "cake", "chair", "couch",
  "potted plant", "bed", "dining table", "toilet", "tv", "laptop", "mouse", "remote", "keyboard",
  "cell phone", "microwave", "oven", "toaster", "sink", "refrigerator", "book", "clock", "vase",
  "scissors", "teddy bear", "hair drier", "toothbrush"
];


let section = "scan";
let wordDrill = "";
// The running lesson, or null. See startLesson().
let lesson = null;
const quizStats = readQuizStats();
// Which word's 🔊 is playing, so its button can show it.
let playingLabel = "";
// Keys of elements that already played their entrance animation.
let seenEnter = new Set();
// Focus moves to Continue only for keyboard users.
let keyboardUsed = false;
let scanTimer;
let scanFailed = false;
let galleryNote = "";
let galleryBusy = false;
let photoBitmap = null;
let stream;
let facingMode = readSetting("view.facingMode") === "environment" ? "environment" : "user";
let activeFacingMode = "user";
let cameraNotice = "";
// Front writing keeps the existing view settings. Rear writing defaults to
// a half turn for a phone held over paper, with a separate manual override.
const viewSettings = {
  camera: { rotated: readSetting("view.camera.rotated") === "true", mirror: readFlag("view.camera.mirror") },
  table: { rotated: readSetting("view.table.rotated") === "true", mirror: readFlag("view.table.mirror") ?? false },
  rearWriting: { rotated: readFlag("view.rearWriting.rotated") ?? true, mirror: readFlag("view.rearWriting.mirror") ?? false }
};
let model;
let handLandmarker;
let handTrackingUnavailable = false;
let recognitionFrame;
let inferenceRunning = false;
let lastObjectInference = 0;
let lastHandInference = 0;
let lastVideoTime = -1;
let smoothedPointer = null;
const pointerFilters = { x: new OneEuroFilter(POINTER_FILTER), y: new OneEuroFilter(POINTER_FILTER) };
let pinchActive = false;
let lastPinchClick = 0;
let gestureState = { candidate: "none", frames: 0, current: "none" };
let detectedLabel = "";
let reviewingWord = false;
let cameraStarting = false;
let cameraState = "starting";
let cameraMessage = "Requesting camera access…";
let skills = { recognize: false, listen: false, speak: false, write: false };
const learnedWords = readLearnedWords();
let detections = [];
let labelCandidate = { label: "", count: 0 };
// Air-writing session, or null when not writing. See startWriting().
let writing = null;
// Pronunciation check, or null when not speaking. See startSpeaking().
let speaking = null;
// pronunciation.js and its pinyin dictionary load the first time Speak opens.
let pronunciation = null;
let pendingSpeak;
let touchPointer = null;
// "table" (default): trace on the table with the camera looking down; the
// pen goes down/up when the fingertip pauses. "air": draw in front of the camera.
const SURFACES = ["table", "air"];
let surface = SURFACES.includes(readSetting("surface")) ? readSetting("surface") : "table";
// Table pen state. armed: false right after a stroke until the finger moves
// away, so the next stroke does not start on the spot. onStartSince: when
// the fingertip reached the start dot. lostSince: when the pointing pose
// (or the hand) was lost while the pen was down.
let dwell = { points: [], armed: true, anchor: null, onStartSince: null, lostSince: null };
const yoloCanvas = document.createElement("canvas");
yoloCanvas.width = YOLO_INPUT_SIZE;
yoloCanvas.height = YOLO_INPUT_SIZE;

function readSetting(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

// true / false, or null when never set.
function readFlag(key) {
  const value = readSetting(key);
  return value == null ? null : value === "true";
}

function writeSetting(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage blocked: the setting just won't persist.
  }
}

// Flips applied to the raw camera frame to get the on-screen view.
// Rotating 180° is the same as flipping both axes.
function viewFlip() {
  const rotated = isRotated();
  return { x: isMirrored() !== rotated, y: rotated };
}

// A table seen from above is not a mirror image, so table writing is never
// mirrored by default; selfie mirroring is only for facing the camera.
function onTable() {
  return Boolean(writing) && surface === "table";
}

function currentView() {
  if (writing && activeFacingMode === "environment") return "rearWriting";
  return onTable() ? "table" : "camera";
}

function isRotated() {
  return viewSettings[currentView()].rotated;
}

function isMirrored() {
  return viewSettings[currentView()].mirror ?? (activeFacingMode === "user");
}

function setView(key, value) {
  const view = currentView();
  viewSettings[view][key] = value;
  writeSetting(`view.${view}.${key}`, value);
  resetCameraInput();
  render();
}

function currentWord() {
  return vocabulary[detectedLabel] || null;
}

// Words, Scan and Quiz sit in the bottom bar. Listen, Say and Write are
// buttons on each saved word; Say and Write open inside the word's card.
const TASKS = [
  { skill: "recognize", label: "Find" },
  { skill: "listen", label: "Listen" },
  { skill: "speak", label: "Say" },
  { skill: "write", label: "Write" }
];

function isQuiz() {
  return Boolean(lesson) && section === "quiz";
}

function showsCamera() {
  return Boolean(writing) || section === "scan";
}

function savedWordEntries() {
  return [...learnedWords].reverse();
}

function loadSavedWord(label) {
  const progress = learnedWords.get(label);
  if (!progress) return false;
  detectedLabel = label;
  reviewingWord = true;
  skills = { ...progress, recognize: true };
  return true;
}

function readLearnedWords() {
  try {
    const entries = JSON.parse(readSetting("words.progress") ?? "[]");
    return new Map(entries.filter(([label]) => Object.hasOwn(vocabulary, label)));
  } catch {
    return new Map();
  }
}

function saveWordProgress() {
  if (!currentWord()) return;
  const previous = learnedWords.get(detectedLabel);
  const progress = Object.fromEntries(TASKS.map(({ skill }) => [skill, Boolean(previous?.[skill] || skills[skill])]));
  learnedWords.delete(detectedLabel);
  learnedWords.set(detectedLabel, progress);
  writeSetting("words.progress", JSON.stringify([...learnedWords]));
}

// Marks one step done for any saved word, without changing the current word.
function markSkill(label, skill) {
  const progress = learnedWords.get(label);
  if (!progress || progress[skill]) return;
  learnedWords.set(label, { ...progress, [skill]: true });
  if (label === detectedLabel) skills[skill] = true;
  writeSetting("words.progress", JSON.stringify([...learnedWords]));
}

function readQuizStats() {
  try {
    const stats = JSON.parse(readSetting("quiz.stats") ?? "{}");
    return {
      xp: Number(stats.xp) || 0,
      days: Array.isArray(stats.days) ? stats.days.slice(-60) : [],
      weak: Array.isArray(stats.weak) ? stats.weak.filter(label => Object.hasOwn(vocabulary, label)) : [],
      speak: stats.speak !== false,
      write: stats.write !== false
    };
  } catch {
    return { xp: 0, days: [], weak: [], speak: true, write: true };
  }
}

function saveQuizStats() {
  writeSetting("quiz.stats", JSON.stringify(quizStats));
}

function render() {
  if (touchPointer != null) {
    touchPointer = null;
    if (writing?.pen === "pointer") {
      writing.current = null;
      writing.pen = null;
    }
  }
  // The whole screen is redrawn, so keep the list where the learner left it.
  const scroller = document.querySelector(".stage-main");
  const scrollTop = scroller?.dataset.view === viewKey() ? scroller.scrollTop : 0;
  const inLesson = isQuiz();
  document.querySelector("#app").innerHTML = `
    <div class="app-shell ${inLesson ? "in-lesson" : ""}">
    ${inLesson ? "" : `<header class="topbar">
      <div class="brand"><span class="seal" aria-hidden="true">学</span>Point &amp; Learn</div>
      ${statChipsHtml()}
    </header>`}
    <main class="stage-main" data-view="${viewKey()}">
      <div class="view" data-enter="view-${viewKey()}">${mainHtml()}</div>
    </main>
    ${inLesson ? "" : tabBarHtml()}
    </div>`;
  const main = document.querySelector(".stage-main");
  main.scrollTop = scrollTop;
  drawPhotoPreview();
  playEnterAnimations();
  updateScanTimer();
  attachStream();
  if (showsCamera()) resumeRecognition();
  // Tells the boot fallback in index.html that the real UI is on screen, and
  // clears the one-time stale-page reload guard for the next visit.
  window.__appStarted = true;
  try {
    sessionStorage.removeItem("point-and-learn.boot-reloaded");
  } catch {
    // Storage can be unavailable (private mode); that only disables the guard.
  }
}

function viewKey() {
  if (section === "quiz") return lesson ? (lesson.done ? "quiz-summary" : "quiz-lesson") : "quiz-start";
  return section;
}

// Elements with data-enter animate in once, when their key first appears.
// The screen is redrawn often, so this stops animations replaying on every
// redraw. The progress bar grows from where it was.
function playEnterAnimations() {
  const keys = new Set();
  for (const element of document.querySelectorAll("[data-enter]")) {
    keys.add(element.dataset.enter);
    if (!seenEnter.has(element.dataset.enter)) element.classList.add("enter");
  }
  seenEnter = keys;
  const bar = document.querySelector(".lesson-progress span");
  if (bar) requestAnimationFrame(() => { bar.style.width = bar.dataset.to; });
}

function statChipsHtml() {
  const streak = dayStreak(quizStats.days);
  if (!quizStats.xp && !streak) return "";
  return `<div class="stat-chips">
    <span class="chip-streak ${streak ? "" : "cold"}" title="Days in a row with a finished lesson">🔥 ${streak}</span>
    <span class="chip-xp" title="Total XP from lessons">${quizStats.xp} XP</span>
  </div>`;
}

function tabBarHtml() {
  const tabs = [["words", "Words", "字"], ["scan", "Scan", "◎"], ["quiz", "Quiz", "✓"]];
  return `
    <nav class="tab-bar" aria-label="Sections">
      ${tabs.map(([id, label, icon]) => `
        <button data-section="${id}" class="${section === id ? "active" : ""}" aria-pressed="${section === id}"><span class="tab-icon" aria-hidden="true">${icon}</span><span class="tab-label">${label}</span></button>`).join("")}
    </nav>`;
}

function mainHtml() {
  if (section === "scan") return scanStageHtml();
  if (section === "quiz") return quizHtml();
  return wordsHtml();
}

function cameraHtml() {
  const word = currentWord();
  const cameraButtons = `
    ${writing ? `
      <button data-action="front-camera" aria-pressed="${activeFacingMode === "user"}" class="${activeFacingMode === "user" ? "on" : ""}" ${cameraStarting ? "disabled" : ""}>Front camera</button>
      <button data-action="rear-camera" aria-pressed="${activeFacingMode === "environment"}" class="${activeFacingMode === "environment" ? "on" : ""}" ${cameraStarting ? "disabled" : ""}>Rear camera</button>`
      : `<button data-action="flip" aria-label="Switch camera" title="Switch camera" ${cameraStarting ? "disabled" : ""}>Switch</button>
      <button data-action="gallery" ${galleryBusy ? "disabled" : ""}>Upload</button>`}
    <button data-action="rotate" aria-label="Rotate view 180 degrees" aria-pressed="${isRotated()}" class="${isRotated() ? "on" : ""}">Rotate 180°</button>
    <button data-action="mirror" aria-label="Mirror view" aria-pressed="${isMirrored()}" class="${isMirrored() ? "on" : ""}">Mirror</button>`;
  const photo = !writing && photoBitmap;
  const searching = !writing && !photo && cameraState === "ready" && !word && !scanFailed;
  return `
    ${writing ? `<div class="camera-tools writing-camera-tools" role="group" aria-label="Writing camera">${cameraButtons}</div>` : ""}
    <section class="camera ${writing ? "writing" : ""} ${photo ? "photo" : ""} ${searching ? "searching" : ""}">
      <video id="camera-feed" autoplay muted playsinline style="transform: scale(${viewFlip().x ? -1 : 1}, ${viewFlip().y ? -1 : 1})"></video>
      <canvas id="${writing ? "writing-layer" : "detection-layer"}"></canvas>
      ${photo ? '<canvas id="photo-preview" role="img" aria-label="Selected photo"></canvas>' : ""}
      ${photo ? '<button class="photo-close" data-action="close-photo" type="button" aria-label="Close photo">✕</button>' : ""}
      ${searching ? '<div class="scan-sweep" aria-hidden="true"></div>' : ""}
      <div id="hand-cursor" class="hand-cursor" aria-hidden="true"></div>
      ${writing ? "" : `<div class="camera-tools">${cameraButtons}</div>`}
      ${cameraState === "ready" || writing || photo ? "" : `<div class="camera-status"><div><strong>${cameraMessage}</strong>${cameraState === "error" ? '<br><button data-action="retry-camera">Try camera again</button>' : ""}</div></div>`}
      ${writing ? `<div class="writing-overlay">
        <span id="writing-pen-status">${writing.current ? "Pen down" : "Pen up"}</span>
        ${guided() ? "<span>Red dot: start · Green square: end</span>" : ""}
      </div>` : `<div class="scan-label">${photo ? "Selected photo" : word ? "Show another object to switch" : "Point the camera at an everyday object"}</div>`}
    </section>`;
}

function cardHtml() {
  if (writing) return writingCardHtml();
  if (speaking) return speakCardHtml();
  return "";
}

function renderCard() {
  const html = cardHtml();
  const card = document.querySelector(".writing-card, .speak-card");
  if (card && html) card.outerHTML = html;
}

function scanStageHtml() {
  return `<div class="scan-stage">
    ${cameraHtml()}
    ${scanPopupHtml()}
    <input id="gallery-input" type="file" accept="image/*" hidden>
  </div>`;
}

function scanPopupHtml() {
  if (scanFailed && (!currentWord() || galleryNote)) {
    return `<section class="card scan-popup" role="status" data-enter="scan-failed">
      <div class="feedback fail">
        <strong>No word detected</strong>
        <p>${galleryNote || "Move the object closer, improve the light, or upload a photo."}</p>
      </div>
      <div class="actions">
        <button class="secondary" data-action="reset">Scan again</button>
        <button class="primary" data-action="gallery">Upload photo</button>
      </div>
      <details class="more-tips supported-objects"><summary>View Supported Objects</summary>
        <p>${Object.keys(vocabulary).join(", ")}</p></details>
    </section>`;
  }
  const word = currentWord();
  if (!word) return "";
  return `<section class="card scan-popup" data-enter="scan-${detectedLabel}">
    <div class="scan-word">
      <span class="word" lang="zh-CN">${word.hanzi}</span>
      <span class="word-meta">
        <span class="pinyin">${word.pinyin}</span>
        <span class="meaning">${word.meaning}</span>
      </span>
    </div>
    ${skillButtonsHtml(detectedLabel)}
  </section>`;
}

function skillButtonsHtml(label, open = "") {
  const button = (skill, icon, name) => `<button type="button" data-word="${label}" data-skill="${skill}" aria-label="${name}"
    class="${open === skill ? "on" : ""} ${skill === "listen" && playingLabel === label ? "playing" : ""}"
    ${skill === "listen" ? "" : `aria-expanded="${open === skill}"`}>${icon}</button>`;
  return `<span class="skill-buttons">
    ${button("listen", "🔊", "Listen")}${button("speak", "🎤", "Say")}${button("write", "✍️", "Write")}
  </span>`;
}

function wordsHtml() {
  const words = savedWordEntries();
  const complete = words.filter(([, progress]) => TASKS.every(({ skill }) => progress?.[skill])).length;
  return `
    <section class="words-panel" aria-labelledby="words-title">
      <header class="words-head">
        <div>
          <h1 id="words-title" tabindex="-1">Dictionary</h1>
          ${words.length ? `<p class="words-count">${words.length} ${words.length === 1 ? "word" : "words"} · ${complete} fully practised</p>` : ""}
        </div>
        <button class="primary" data-action="quiz-words" ${words.length ? "" : "disabled"}>Quiz me</button>
      </header>
      ${words.length ? `<ul class="word-list">${words.map(([label, progress]) => wordRowHtml(label, progress)).join("")}</ul>
        <p class="words-legend"><span class="word-progress" aria-hidden="true"><span class="complete"></span></span> Find · Listen · Say · Write</p>`
      : `<div class="empty-state">
          <span class="empty-glyph" aria-hidden="true" lang="zh-CN">字</span>
          <p>Your words appear here. Point the camera at a cup, a phone or a book to add the first one.</p>
          <button class="primary" data-section="scan">Start scanning</button>
        </div>`}
    </section>`;
}

function wordRowHtml(label, progress) {
  const { hanzi, pinyin, meaning } = vocabulary[label];
  const summary = TASKS.map(({ skill, label: name }) => `${name} ${progress?.[skill] ? "complete" : "incomplete"}`).join(", ");
  const open = label === detectedLabel && (wordDrill === "speak" || wordDrill === "write") ? wordDrill : "";
  return `<li data-word="${label}" class="${open ? "expanded" : ""}">
    <div class="word-row">
      <span class="saved-word"><strong lang="zh-CN">${hanzi}</strong><span>${pinyin} · ${meaning}</span></span>
      <span class="word-progress" role="img" aria-label="${summary}">
        ${TASKS.map(({ skill }) => `<span class="${progress?.[skill] ? "complete" : ""}"></span>`).join("")}
      </span>
      ${skillButtonsHtml(label, open)}
    </div>
    ${open ? `<div class="practice-panel" data-enter="practice-${label}-${open}">
      ${open === "speak" && speaking ? `${speakStageHtml()}${speakCardHtml()}` : ""}
      ${open === "write" && writing ? `${cameraHtml()}${writingCardHtml()}` : ""}
      ${(open === "speak" && !speaking) || (open === "write" && !writing) ? '<p class="checked-note">Loading…</p>' : ""}
      <button class="close-practice secondary" data-action="close-drill">Close</button>
    </div>` : ""}
  </li>`;
}

// ---------- Quiz screens ----------

const QUESTION_TITLES = {
  meaning: "What does this mean?",
  hanzi: "Which one is",
  listen: "What do you hear?",
  tone: "Pick the right tones",
  match: "Tap the matching pairs",
  build: "Build the word",
  speak: "Say this word",
  write: "Write the missing character"
};

function quizHtml() {
  if (!lesson) return quizStartHtml();
  if (lesson.done) return lessonSummaryHtml();
  return lessonHtml();
}

function quizStartHtml() {
  const words = savedWordEntries();
  const streak = dayStreak(quizStats.days);
  if (!words.length) {
    return `<section class="quiz-start">
      <div class="empty-state">
        <span class="empty-glyph" aria-hidden="true" lang="zh-CN">问</span>
        <h1>No words to quiz yet</h1>
        <p>Scan an object to add a word. A lesson then mixes meaning, sound, tones, speaking and writing.</p>
        <button class="primary" data-section="scan">Start scanning</button>
      </div>
    </section>`;
  }
  const weak = quizStats.weak.filter(label => learnedWords.has(label));
  return `<section class="quiz-start">
    <div class="quiz-hero">
      <div class="streak-badge ${streak ? "" : "cold"}"><span aria-hidden="true">🔥</span><strong>${streak}</strong><span>${streak === 1 ? "day" : "days"}</span></div>
      <h1>Ready for a lesson?</h1>
      <p>${LESSON_LENGTH} questions from your ${words.length} ${words.length === 1 ? "word" : "words"}. About 3 minutes.</p>
    </div>
    <ul class="question-kinds" aria-label="What the lesson asks">
      <li><span aria-hidden="true">意</span>Meaning</li>
      <li><span aria-hidden="true">🔊</span>Listening</li>
      <li><span aria-hidden="true">声</span>Tones</li>
      <li><span aria-hidden="true">⇄</span>Matching</li>
      <li class="${quizStats.speak ? "" : "off"}"><span aria-hidden="true">🎤</span>Speaking</li>
      <li class="${quizStats.write ? "" : "off"}"><span aria-hidden="true">✍️</span>Writing</li>
    </ul>
    <div class="quiz-toggles">
      <label><input type="checkbox" data-pref="speak" ${quizStats.speak ? "checked" : ""}> Speaking questions</label>
      <label><input type="checkbox" data-pref="write" ${quizStats.write ? "checked" : ""}> Writing questions</label>
    </div>
    ${weak.length ? `<p class="review-note">Starts with ${weak.length === 1 ? "a word" : "words"} you missed last time:
      <span lang="zh-CN">${weak.map(label => vocabulary[label].hanzi).join("、")}</span></p>` : ""}
    <button class="primary big" data-action="start-lesson">Start lesson</button>
    <p class="quiz-total">${quizStats.xp} XP earned so far</p>
  </section>`;
}

function currentQuestion() {
  return lesson?.queue[0] ?? null;
}

function lessonHtml() {
  const question = currentQuestion();
  const word = vocabulary[question.label];
  const progress = Math.round(lesson.resolved / lesson.total * 100);
  return `<section class="lesson" data-qtype="${question.type}" data-word="${question.label}">
    <header class="lesson-head">
      <button class="icon-button" data-action="quit-lesson" aria-label="Quit lesson">✕</button>
      <div class="lesson-progress" role="progressbar" aria-valuemin="0" aria-valuemax="${lesson.total}" aria-valuenow="${lesson.resolved}" aria-label="Lesson progress">
        <span style="width:${lesson.shownProgress}%" data-to="${progress}%"></span>
      </div>
      <span class="combo ${lesson.combo >= 2 ? "hot" : ""}" aria-label="${lesson.combo} right in a row">🔥 ${lesson.combo}</span>
    </header>
    ${lesson.quitting ? quitSheetHtml() : ""}
    <div class="question" data-enter="q-${lesson.step}">
      ${question.retry ? '<p class="retry-tag">Mistake review</p>' : ""}
      <h2 class="question-title">${QUESTION_TITLES[question.type]}${question.type === "hanzi" ? ` “${word.meaning}”?` : ""}</h2>
      ${questionBodyHtml(question, word)}
    </div>
    ${lessonFooterHtml(question, word)}
  </section>`;
}

function quitSheetHtml() {
  return `<div class="quit-sheet" role="dialog" aria-labelledby="quit-title" data-enter="quit">
    <p id="quit-title"><strong>Quit this lesson?</strong> Answers so far will not count.</p>
    <div class="actions">
      <button class="primary" data-action="keep-lesson">Keep going</button>
      <button class="secondary" data-action="end-lesson">Quit</button>
    </div>
  </div>`;
}

function hearButton(label = "Play the word", big = false) {
  return `<button class="hear ${big ? "big" : ""} ${playingLabel === currentQuestion()?.label ? "playing" : ""}" data-action="quiz-audio" aria-label="${label}">🔊</button>`;
}

function optionState(question, value) {
  const answered = lesson.phase === "feedback";
  if (answered && value === question.answer) return "right";
  if (answered && value === lesson.selection) return "wrong";
  return value === lesson.selection ? "selected" : "";
}

function optionsHtml(question, { hanzi = false, pinyin = false } = {}) {
  const locked = lesson.phase === "feedback";
  return `<div class="options ${hanzi ? "hanzi-options" : ""}" role="group" aria-label="Answers">
    ${question.options.map((value, i) => `<button class="option ${optionState(question, value)}" data-option="${escapeAttr(value)}"
      ${locked ? "disabled" : ""} aria-pressed="${value === lesson.selection}">
      <kbd aria-hidden="true">${i + 1}</kbd><span ${hanzi ? 'lang="zh-CN" class="option-hanzi"' : pinyin ? 'class="option-pinyin"' : ""}>${value}</span>
    </button>`).join("")}
  </div>`;
}

function questionBodyHtml(question, word) {
  switch (question.type) {
    case "meaning":
      return `<div class="prompt-card">
          <span class="prompt-hanzi" lang="zh-CN">${word.hanzi}</span>
          <span class="prompt-pinyin">${word.pinyin}</span>${hearButton()}
        </div>${optionsHtml(question)}`;
    case "hanzi":
      return optionsHtml(question, { hanzi: true });
    case "listen":
      return `<div class="prompt-card listen-card">${hearButton("Play again", true)}
          <span class="prompt-hint">Tap to hear it again</span></div>${optionsHtml(question, { hanzi: true })}`;
    case "tone":
      return `<div class="prompt-card">
          <span class="prompt-hanzi" lang="zh-CN">${word.hanzi}</span>
          <span class="prompt-meaning">${word.meaning}</span>
        </div>${optionsHtml(question, { pinyin: true })}`;
    case "build":
      return buildHtml(question, word);
    case "match":
      return matchHtml(question);
    case "speak":
      return speaking ? `${speakStageHtml()}${speakCardHtml()}` : '<p class="checked-note">Getting the microphone controls ready…</p>';
    case "write":
      return `<div class="prompt-card write-prompt">
          <span class="prompt-hanzi" lang="zh-CN">${[...word.hanzi].map((char, i) => i === question.charIndex
            ? `<span class="gap">${lesson.phase === "feedback" ? char : "?"}</span>` : char).join("")}</span>
          <span class="prompt-pinyin">${word.pinyin} · ${word.meaning}</span>
        </div>
        ${writing ? `${cameraHtml()}${writingCardHtml()}` : '<p class="checked-note">Loading the stroke guide…</p>'}`;
    default:
      return "";
  }
}

function buildHtml(question, word) {
  const picked = lesson.build ?? [];
  const locked = lesson.phase === "feedback";
  return `<div class="prompt-card">
      <span class="prompt-meaning">${word.meaning}</span>
      <span class="prompt-pinyin">${word.pinyin}</span>
    </div>
    <div class="answer-line ${locked ? (lesson.correct ? "right" : "wrong") : ""}" aria-label="Your answer">
      ${picked.map(index => `<button class="tile" data-tile-out="${index}" data-enter="tile-${lesson.step}-${index}" lang="zh-CN" ${locked ? "disabled" : ""}>${question.tiles[index]}</button>`).join("") || '<span class="answer-placeholder">Tap the characters in order</span>'}
    </div>
    <div class="tile-bank">
      ${question.tiles.map((char, index) => `<button class="tile ${picked.includes(index) ? "used" : ""}" data-tile="${index}" lang="zh-CN"
        ${picked.includes(index) || locked ? "disabled" : ""}>${char}</button>`).join("")}
    </div>`;
}

function matchHtml(question) {
  const state = lesson.match;
  const cell = (side, label) => {
    const pair = question.pairs.find(item => item.label === label);
    const done = state.done.includes(label);
    const selected = state.selected?.side === side && state.selected.label === label;
    const wrong = state.wrong?.some(item => item.side === side && item.label === label);
    return `<button class="match-cell ${done ? "done" : ""} ${selected ? "selected" : ""} ${wrong ? "wrong" : ""}"
      data-match-side="${side}" data-match="${label}" ${done ? "disabled" : ""} ${side === "left" ? 'lang="zh-CN"' : ""}>
      ${side === "left" ? pair.hanzi : pair.meaning}</button>`;
  };
  return `<div class="match-grid">
    <div class="match-col">${question.left.map(label => cell("left", label)).join("")}</div>
    <div class="match-col">${question.right.map(label => cell("right", label)).join("")}</div>
  </div>`;
}

function lessonFooterHtml(question, word) {
  if (lesson.phase === "feedback") {
    const right = lesson.correct;
    const praise = ["Nice!", "Great job!", "Correct!", "You got it!", "Excellent!"][lesson.step % 5];
    return `<footer class="lesson-footer feedback-sheet ${right ? "right" : "wrong"}" role="status" data-enter="fb-${lesson.step}">
      <div class="sheet-text">
        <strong>${right ? lesson.combo >= 3 ? `${lesson.combo} in a row!` : praise : question.type === "speak" || question.type === "write" ? "Not quite" : "Correct answer:"}</strong>
        ${lesson.detail ? `<p>${lesson.detail}</p>` : ""}
        ${question.type === "match" ? "" : `<p class="sheet-word"><span lang="zh-CN">${word.hanzi}</span> ${word.pinyin} · ${word.meaning}
          <button class="hear small" data-action="quiz-audio" aria-label="Hear it">🔊</button></p>`}
        ${!right && REQUEUED.has(question.type) ? '<p class="sheet-note">This one comes back at the end.</p>' : ""}
      </div>
      <button class="primary big" data-action="continue-lesson">Continue</button>
    </footer>`;
  }
  if (question.type === "speak" || question.type === "write") {
    return `<footer class="lesson-footer">
      <button class="secondary" data-action="skip-${question.type}">${question.type === "speak" ? "Can’t speak now" : "Can’t write now"}</button>
    </footer>`;
  }
  if (question.type === "match") return "";
  const ready = question.type === "build" ? (lesson.build ?? []).length > 0 : lesson.selection != null;
  return `<footer class="lesson-footer">
    <button class="primary big" data-action="check-answer" ${ready ? "" : "disabled"}>Check</button>
  </footer>`;
}

function lessonSummaryHtml() {
  const accuracy = Math.min(100, Math.round(lesson.firstTry / Math.max(1, lesson.total) * 100));
  const minutes = Math.max(1, Math.round((lesson.finishedAt - lesson.startedAt) / 60000));
  const missed = [...lesson.missed];
  const heading = accuracy === 100 ? "Perfect lesson!" : accuracy >= 70 ? "Lesson complete!" : "Lesson done — keep going!";
  return `<section class="lesson-summary" data-enter="summary">
    <div class="summary-seal" aria-hidden="true"><span lang="zh-CN">${accuracy === 100 ? "棒" : "好"}</span></div>
    <h1>${heading}</h1>
    <ul class="summary-stats">
      <li class="xp"><span>Total XP</span><strong data-count="${lesson.xp}">${lesson.xp}</strong></li>
      <li class="accuracy"><span>Accuracy</span><strong>${accuracy}%</strong></li>
      <li class="combo-stat"><span>Best run</span><strong>${lesson.bestCombo}</strong></li>
      <li class="time"><span>Time</span><strong>${minutes} min</strong></li>
    </ul>
    ${missed.length ? `<div class="review-list"><h2>Words to review</h2><ul>
      ${missed.map(label => `<li><span lang="zh-CN">${vocabulary[label].hanzi}</span> ${vocabulary[label].pinyin} · ${vocabulary[label].meaning}
        <button class="hear small" data-word="${label}" data-skill="listen" aria-label="Listen">🔊</button></li>`).join("")}
    </ul></div>` : '<p class="summary-note">No mistakes. Every word was right the first time.</p>'}
    <div class="actions">
      <button class="secondary" data-action="end-lesson">Done</button>
      <button class="primary" data-action="start-lesson">New lesson</button>
    </div>
  </section>`;
}

function escapeAttr(value) {
  return String(value).replace(/[&"<>]/g, char => ({ "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" })[char]);
}

function writingCardHtml() {
  const char = writing.chars[writing.index];
  const result = writing.result;
  const isLast = writing.index === writing.chars.length - 1;
  const status = writingStatusText();
  return `
    <section class="card writing-card">
      <div class="writing-head">
        ${isQuiz() ? "" : `<span class="writing-char" lang="zh-CN">${char}</span>`}
        <span>
          <span class="eyebrow">${isQuiz() ? "Trace the strokes in order" : `Character ${writing.index + 1} of ${writing.chars.length}`}</span>
          <span class="writing-status" id="writing-status">${status}</span>
        </span>
      </div>
      ${writing.feedback && !result ? `<div class="feedback fail" role="status"><p>${writing.feedback}</p></div>` : ""}
      ${result && !isQuiz()
        ? `<div class="feedback ${result.passed ? "pass" : "fail"}" role="status">
            <strong>${result.score} / 100</strong>
            ${result.messages.map(message => `<p>${message}</p>`).join("")}
          </div>`
        : ""}
      ${cameraState !== "ready" ? '<p class="checked-note">Camera unavailable or loading. Draw directly on the grid with a finger on your touchscreen or drag with a mouse.</p>' : ""}
      ${cameraState === "ready" && handTrackingUnavailable ? '<p class="checked-note" role="status">Hand tracking is unavailable. You can still draw directly on the grid with touch or a mouse.</p>' : ""}
      ${cameraNotice ? `<p class="checked-note" role="status">${cameraNotice}</p>` : ""}
      <div class="actions" ${lessonLocked() ? "hidden" : ""}>
        <button class="secondary" data-action="undo">Undo</button>
        <button class="secondary" data-action="clear">Clear</button>
        ${!isQuiz() ? `<button class="secondary" data-action="hint" ${writing.data?.medians.length ? "" : "disabled"}>${writing.hintStart == null ? "Hint" : "Hide hint"}</button>` : ""}
        ${result?.passed && !isQuiz()
          ? `<button class="primary" data-action="next-char">${isLast ? "Done ✓" : "Next character"}</button>`
          : byStroke() ? "" : `<button class="primary" data-action="check" ${writing.data ? "" : "disabled"}>Check</button>`}
      </div>
      <nav class="surface-switch" aria-label="Where to write">
        <button class="${surface === "table" ? "active" : ""}" data-action="surface-table">Table</button>
        <button class="${surface === "air" ? "active" : ""}" data-action="surface-air">Air</button>
      </nav>
      <details class="how-to" ${readSetting("writing.howto") === "closed" ? "" : "open"} data-howto>
      <summary>How to write with your hand</summary>
      <ul class="gesture-guide">
        ${surface === "table" && guided()
          ? "<li><strong>Start:</strong> Hold one finger (your index) on the red dot.</li><li><strong>Finish:</strong> Trace the blue line to the green square to lift the pen automatically.</li>"
          : `<li><strong>Start:</strong> Point with one finger (your index).${surface === "table" ? " Pause where the stroke begins." : guided() ? " Begin at the red dot and follow the blue line to the green square." : ""}</li>`}
        <li><strong>Lift the pen:</strong> Hold up two fingers (index and middle) in a V.</li>
        ${surface === "table" && !guided() && !result ? "<li>You can also pause at the end of a stroke.</li>" : ""}
        <li><strong>Mouse or touch:</strong> Drag to draw and release to finish each stroke.</li>
      </ul>
      </details>
    </section>`;
}

// ---------- Pronunciation screens ----------

const TONE_SIGNS = { 1: "ˉ", 2: "ˊ", 3: "ˇ", 4: "ˋ" };

function speakStageHtml() {
  const { target, state, result } = speaking;
  const recording = state === "recording";
  const hideAnswer = false;
  const answered = isQuiz() && lesson.phase === "feedback";
  return `
    <section class="stage speak-stage">
      <div class="syllables">
        ${target.map((syllable, i) => syllableHtml(syllable, result?.syllables[i], hideAnswer)).join("")}
      </div>
      ${answered ? "" : `<button class="mic ${recording ? "recording" : ""}" data-action="mic" ${state === "consent" || state === "starting" || state === "analyzing" ? "disabled" : ""}
        aria-label="${recording ? "Stop recording" : "Start recording"}"><span class="mic-icon" aria-hidden="true"></span></button>
      <div class="mic-level" aria-hidden="true"><span id="mic-level"></span></div>
      <p class="speak-status" role="status">${speakStatusText()}</p>`}
    </section>`;
}

// One target syllable. After a try, three chips show which part was right:
// start sound (initial), vowel part (final) and tone. Colour, ✓/✗ and the
// text all say the same thing, so no one has to rely on colour alone.
function syllableHtml(syllable, checked, hideAnswer) {
  const chip = (part, label, text) => {
    const state = part.ok == null ? "skip" : part.ok ? "ok" : "bad";
    const mark = { skip: "–", ok: "✓", bad: "✗" }[state];
    const meaning = { skip: "not checked", ok: "right", bad: "wrong" }[state];
    return `<span class="chip ${state}" title="${label}: ${meaning}" aria-label="${label} ${text}: ${meaning}">${text} ${mark}</span>`;
  };
  const parts = checked ? [checked.initial, checked.final, checked.tone] : [];
  const overall = parts.some(part => part.ok === false) ? "bad" : parts.some(part => part.ok) ? "ok" : "";
  return `
    <div class="syllable ${overall}">
      <span class="syllable-char">${hideAnswer ? "?" : syllable.char}</span>
      <span class="syllable-pinyin">${hideAnswer ? "" : syllable.pinyin}</span>
      ${checked ? `<span class="chips">
        ${chip(checked.initial, "Start sound", checked.initial.expected || "∅")}
        ${chip(checked.final, "Vowel part", checked.final.expected)}
        ${chip(checked.tone, "Tone", syllable.tone ? `${TONE_SIGNS[syllable.tone]}${syllable.tone}` : "neutral")}
      </span>` : ""}
    </div>`;
}

function speakStatusText() {
  const word = currentWord();
  return {
    idle: `Tap the microphone, say “${word.hanzi}”, then pause.`,
    consent: "Choose how to check your recording below.",
    starting: "Getting the microphone ready…",
    recording: "Listening… speak now, then pause.",
    analyzing: "Checking your pronunciation…",
    done: "Tap the microphone to try again.",
    error: "Tap the microphone to try again."
  }[speaking.state];
}

function speakCardHtml() {
  const { result, message, state } = speaking;
  const passed = result && result.percent >= SPEAK_PASS_PERCENT;
  // At most three pieces of advice, most important first, so a learner has
  // one or two clear things to change; the rest can be opened.
  const advice = (result?.advice || []).map(adviceHtml);
  return `
    <section class="card speak-card">
      ${message ? `<div class="feedback fail" role="status"><p>${message}</p></div>` : ""}
      ${result
        ? `<div class="score-row" role="status">
            <div class="score-ring ${passed ? "pass" : "fail"}" style="--percent: ${result.percent}">
              <span>${result.percent}%</span>
            </div>
            <div>
              <strong>${result.percent === 100 ? "Perfect!" : passed ? "Good — almost there." : "Keep practising."}</strong>
              <p class="checked-note">${result.right} of ${result.checked} parts right. ${checkedNote(result)}</p>
            </div>
          </div>
          ${result.transcript ? `<p class="checked-note heard">Heard: “${escapeHtml(result.transcript)}”</p>` : ""}
          ${voiceReportHtml(result.voice)}
          ${advice.length
            ? `<p class="advice-title">How to change your voice</p>
              <ul class="tips">${advice.slice(0, 3).join("")}</ul>
              ${advice.length > 3 ? `<details class="more-tips"><summary>${advice.length - 3} more</summary><ul class="tips">${advice.slice(3).join("")}</ul></details>` : ""}`
            : result.percent === 100 ? '<p class="checked-note">Nothing to change. Try the next word!</p>' : ""}`
        : `<ul class="gesture-guide">
          </ul>`}
      ${state === "consent" ? `<section class="speech-consent" aria-labelledby="speech-consent-title">
        <strong id="speech-consent-title">Allow online speech recognition?</strong>
        <p>Your browser may send microphone audio to an external speech service to check start sounds and vowels. Choose No to check pitch and tones on this device.</p>
        <div class="actions">
          <button class="primary" data-action="speech-local">No, use local tones</button>
          <button class="secondary" data-action="speech-online">Yes, allow online recognition</button>
        </div>
      </section>` : isQuiz() && lesson.phase === "feedback" ? "" : `<div class="actions">
        <button class="secondary" data-action="audio">Hear it</button>
        <button class="${passed ? "secondary" : "primary"}" data-action="mic" ${state !== "idle" && state !== "done" && state !== "error" ? "disabled" : ""}>${result ? "Try again" : "Start recording"}</button>
        ${passed && !isQuiz() ? '<button class="primary" data-action="tab-write">Write it</button>' : ""}
      </div>`}
      ${speaking.usedBrowserSpeech && speaking.attempt ? `<div class="actions">
        <button class="secondary" data-action="stop-online-speech">Stop online recognition</button>
      </div>` : ""}
    </section>`;
}

function escapeHtml(value) {
  return value.replace(/[&<>]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char]);
}

function adviceHtml({ text }) {
  // "杯 bēi: …" → the syllable in bold, then what to change.
  const [, label, rest] = text.match(/^(\S+ \S+): (.*)$/) || [];
  return label ? `<li><strong>${label}</strong> ${rest}</li>` : `<li>${text}</li>`;
}

// The measured voice, next to what native speakers do, so the advice has
// numbers behind it.
function voiceReportHtml(voice) {
  if (!voice?.syllables) return "";
  const limits = pronunciation.VOICE_LIMITS;
  const items = [];
  if (voice.range != null) {
    items.push([`Pitch range ${voice.range.toFixed(1)} st`, voice.range >= limits.narrowRange, `native about ${limits.nativeRange}`]);
  }
  if (voice.rate != null) items.push([`Speed ${voice.rate.toFixed(1)} syll/s`, voice.rate <= limits.fastRate, "aim for 3–5"]);
  items.push([voice.loudness < limits.quietDb ? "Too quiet" : voice.clipped > limits.clipped ? "Too loud" : "Volume OK",
    voice.loudness >= limits.quietDb && voice.clipped <= limits.clipped, ""]);
  return `<ul class="voice-report" aria-label="Your voice">${items.map(([label, ok, hint]) =>
    `<li class="${ok ? "ok" : "bad"}" title="${hint}">${ok ? "✓" : "!"} ${label}</li>`).join("")}</ul>`;
}

function checkedNote(result) {
  if (result.soundsChecked && result.tonesChecked) return "Sounds, tones and voice were checked.";
  const sounds = result.soundsChecked
    ? "Sounds were checked."
    : !speaking.usedBrowserSpeech && canRecognizeSpeech
      ? "Browser sound checking was off."
    : canRecognizeSpeech
      ? "Sounds were not checked: speech recognition did not answer this time."
      : "Sounds were not checked: this browser has no speech recognition.";
  const tones = result.tonesChecked ? " Tones were checked." : " Tones were not checked: the pitch was unclear.";
  return sounds + tones;
}

// Buttons are re-rendered often, so handle clicks once at the root. Pinch
// "clicks" from the hand cursor go through the same path.
const actions = {
  audio: speakWord,
  "quiz-audio": () => playQuestionAudio(),
  "quiz-words": () => { showSection("quiz"); startLesson(); },
  "start-lesson": startLesson,
  "check-answer": checkLessonAnswer,
  "continue-lesson": continueLesson,
  "quit-lesson": askQuitLesson,
  "keep-lesson": () => { lesson.quitting = false; render(); },
  "end-lesson": endLesson,
  "skip-speak": () => skipProduction("speak"),
  "skip-write": () => skipProduction("write"),
  reset: resetScan,
  next: () => openSkill(detectedLabel, "listen"),
  "close-drill": closeDrill,
  gallery: openGallery,
  "close-photo": closePhoto,
  "retry-camera": startCamera,
  flip: flipCamera,
  "front-camera": () => startCamera("user"),
  "rear-camera": () => startCamera("environment"),
  rotate: rotateView,
  mirror: mirrorView,
  undo: undoStroke,
  clear: clearWriting,
  check: checkWriting,
  hint: toggleHint,
  "next-char": nextCharacter,
  "surface-air": () => setSurface("air"),
  "surface-table": () => setSurface("table"),
  "tab-scan": showScan,
  "tab-speak": openSpeak,
  "tab-write": openWrite,
  mic: toggleMic,
  "speech-local": () => chooseSpeechMode(false),
  "speech-online": () => chooseSpeechMode(true),
  "stop-online-speech": stopOnlineSpeech
};

function bindEvents() {
  const app = document.querySelector("#app");
  app.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button || button.disabled) return;
    if (button.dataset.section) showSection(button.dataset.section);
    else if (button.dataset.skill) openSkill(button.dataset.word, button.dataset.skill);
    else if (button.dataset.option != null) selectOption(button.dataset.option);
    else if (button.dataset.tile != null) pickTile(Number(button.dataset.tile));
    else if (button.dataset.tileOut != null) dropTile(Number(button.dataset.tileOut));
    else if (button.dataset.match) tapMatch(button.dataset.matchSide, button.dataset.match);
    else actions[button.dataset.action]?.();
  });
  app.addEventListener("change", event => {
    if (event.target.dataset.pref) {
      quizStats[event.target.dataset.pref] = event.target.checked;
      saveQuizStats();
      render();
      return;
    }
    const file = event.target.id === "gallery-input" ? event.target.files?.[0] : null;
    if (!file) return;
    event.target.value = "";
    scanUploadedFile(file);
  });
  app.addEventListener("toggle", event => {
    if (event.target.matches?.("[data-howto]")) writeSetting("writing.howto", event.target.open ? "open" : "closed");
  }, true);
  // Keyboard: 1–4 pick an answer, Enter checks and continues, Backspace
  // removes the last tile, Escape asks to quit.
  document.addEventListener("pointerdown", () => { keyboardUsed = false; }, true);
  document.addEventListener("keydown", event => {
    keyboardUsed = true;
    if (!isQuiz() || lesson.done || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.target.closest?.("input, textarea, select")) return;
    const question = currentQuestion();
    if (event.key === "Escape") return askQuitLesson();
    if (lesson.quitting) return;
    if (event.key === "Enter" && !event.target.closest?.("button")) {
      event.preventDefault();
      if (lesson.phase === "feedback") continueLesson();
      else checkLessonAnswer();
      return;
    }
    if (lesson.phase !== "answer") return;
    if (/^[1-9]$/.test(event.key) && question.options) {
      const value = question.options[Number(event.key) - 1];
      if (value != null) selectOption(value);
    } else if (/^[1-9]$/.test(event.key) && question.tiles) {
      const index = Number(event.key) - 1;
      if (index < question.tiles.length && !(lesson.build ?? []).includes(index)) pickTile(index);
    } else if (event.key === "Backspace" && lesson.build?.length) {
      dropTile(lesson.build.at(-1));
    }
  });
  // Touch / mouse fallback for writing without hand tracking.
  app.addEventListener("pointerdown", event => {
    if (lessonLocked() || !writing || writing.result?.passed || !writing.data || writing.current || !event.isPrimary ||
        event.button !== 0 || event.target.id !== "writing-layer") return;
    touchPointer = event.pointerId;
    event.target.setPointerCapture(event.pointerId);
    addWritingPoint(clientToVideo(event.clientX, event.clientY));
  });
  app.addEventListener("pointermove", event => {
    if (writing?.current && touchPointer === event.pointerId && event.target.id === "writing-layer") {
      const samples = event.getCoalescedEvents?.();
      for (const point of samples?.length ? samples : [event]) {
        addWritingPoint(clientToVideo(point.clientX, point.clientY));
      }
    }
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    app.addEventListener(type, event => {
      if (touchPointer !== event.pointerId) return;
      touchPointer = null;
      if (!writing) return;
      if (type === "pointerup") {
        addWritingPoint(clientToVideo(event.clientX, event.clientY));
        endStroke();
      } else {
        writing.current = null;
        writing.pen = null;
      }
    });
  }
}

// True once a quiz question has been answered: drawing and recording stop.
function lessonLocked() {
  return isQuiz() && lesson.phase !== "answer";
}

function attachStream() {
  const video = document.querySelector("#camera-feed");
  if (video && stream) {
    video.srcObject = stream;
    video.onloadedmetadata = () => {
      video.play().catch(() => {});
      if (!recognitionFrame) recognizeObjects();
    };
  }
}

async function waitForCameraTask(promise, limit, message) {
  let timeout;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error(message)), limit);
    })]);
  } finally {
    clearTimeout(timeout);
  }
}

function openCamera(cameraFacing) {
  return navigator.mediaDevices.getUserMedia({ video: {
    facingMode: cameraFacing,
    width: { ideal: 640 },
    height: { ideal: 480 },
    frameRate: { ideal: 30, max: 30 }
  }, audio: false });
}

async function startCamera(requestedFacing = facingMode) {
  if (cameraStarting) return;
  let requireRear = requestedFacing === "environment";
  cameraStarting = true;
  cameraNotice = "";
  resetCameraInput();
  lastVideoTime = -1;
  resetScanAttempt();
  cameraState = "starting";
  cameraMessage = "Requesting camera access…";
  render();
  try {
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    try {
      stream = await openCamera(requireRear ? { exact: "environment" } : { ideal: requestedFacing });
    } catch (error) {
      if (!requireRear || !["OverconstrainedError", "NotFoundError"].includes(error.name)) throw error;
      stream = await openCamera({ ideal: facingMode });
      requestedFacing = facingMode;
      requireRear = false;
      cameraNotice = "A rear camera is unavailable. Using the available camera.";
    }
    // Webcams may omit facingMode. An exact rear request confirms orientation.
    const reportedFacing = stream.getVideoTracks()[0].getSettings().facingMode;
    activeFacingMode = (reportedFacing ?? (requireRear ? "environment" : "user")) === "environment" ? "environment" : "user";
    if (requestedFacing === "user" && activeFacingMode === "environment") {
      cameraNotice = "A front camera is unavailable. Using the rear camera.";
    }
    facingMode = requestedFacing;
    writeSetting("view.facingMode", facingMode);
    cameraMessage = "Loading object recognition…";
    render();
    model ||= await waitForCameraTask(createYoloSession(YOLO_MODEL_URL), 20000, "Object model loading timed out");
    const cameraTrack = stream.getVideoTracks()[0];
    cameraTrack.addEventListener("ended", () => {
      if (stream?.getVideoTracks()[0] !== cameraTrack) return;
      resetScanAttempt();
      cameraState = "error";
      cameraMessage = "The camera disconnected. Reconnect it and try again.";
      render();
    });
    cameraState = "ready";
    cameraMessage = "";
    render();
    if (!handLandmarker) {
      const vision = await waitForCameraTask(FilesetResolver.forVisionTasks(
        `${import.meta.env.BASE_URL}vision`
      ), 20000, "Hand tracking runtime loading timed out");
      handLandmarker = await waitForCameraTask(HandLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: HAND_MODEL_URL },
        runningMode: "VIDEO",
        numHands: 1,
        minHandDetectionConfidence: 0.6,
        minHandPresenceConfidence: 0.6,
        minTrackingConfidence: 0.6
      }), 20000, "Hand model loading timed out");
      handTrackingUnavailable = false;
      if (writing) renderCard();
    }
  } catch (error) {
    if (cameraState === "ready") {
      disableHandTracking(error);
      return;
    }
    if (stream) {
      cameraState = "error";
      cameraMessage = "Object recognition could not load. Try the camera again.";
      console.error("Object recognition setup failed", error);
      render();
      return;
    }
    cameraState = "error";
    console.error("Camera startup failed", error);
    cameraMessage = error.name === "NotAllowedError"
      ? "Camera access was blocked. Check this site's camera permission and try again."
      : error.name === "NotFoundError"
        ? "No camera was found on this device. Connect a camera and try again."
        : error.name === "NotReadableError" || error.name === "AbortError"
          ? "The camera is busy or unavailable. Close other apps using it, then try again."
          : error.name === "OverconstrainedError"
            ? "The camera does not support the requested settings. Try another camera."
            : error.name === "SecurityError"
              ? "The browser blocked camera access for this page. Open the secure site directly and check its permissions."
              : `Camera setup failed (${error.name || "unknown error"}). Try another camera or reload the page.`;
    render();
  } finally {
    cameraStarting = false;
    document.querySelectorAll('[data-action="flip"], [data-action="front-camera"], [data-action="rear-camera"]')
      .forEach(button => { button.disabled = false; });
  }
}

function flipCamera() {
  startCamera(activeFacingMode === "environment" ? "user" : "environment");
}

function rotateView() {
  setView("rotated", !isRotated());
}

function mirrorView() {
  setView("mirror", !isMirrored());
}

function disableHandTracking(error) {
  console.warn("Hand tracking unavailable", error);
  const tracker = handLandmarker;
  handLandmarker = null;
  handTrackingUnavailable = true;
  try {
    tracker?.close();
  } catch (closeError) {
    console.warn("Could not close hand tracking", closeError);
  }
  if (touchPointer == null) resetCameraInput();
  document.querySelector("#hand-cursor")?.classList.remove("visible");
  if (writing) renderCard();
}

function detectHand(video, now) {
  try {
    return handLandmarker.detectForVideo(video, now);
  } catch (error) {
    disableHandTracking(error);
    return null;
  }
}

// The camera loop stops while the page is hidden or the pronunciation screen
// is open (no camera is shown then), so it costs nothing in the background.
async function recognizeObjects() {
  if (speaking || !showsCamera() || document.hidden) {
    recognitionFrame = null;
    return;
  }
  recognitionFrame = requestAnimationFrame(recognizeObjects);
  const now = performance.now();
  if (writing?.strokeDeadline != null) {
    if (completeExpiredStroke(now)) return;
    updateWritingStatus();
  }
  const video = document.querySelector("#camera-feed");
  const live = video?.readyState >= 2;
  if (!live && !writing) return;
  const handInterval = writing ? WRITING_HAND_INTERVAL_MS : HAND_INFERENCE_INTERVAL_MS;
  // Only track new camera frames; re-running on the same frame adds no information.
  if (live && handLandmarker && touchPointer == null && now - lastHandInference >= handInterval && video.currentTime !== lastVideoTime) {
    lastHandInference = now;
    lastVideoTime = video.currentTime;
    const landmarks = detectHand(video, now);
    if (landmarks) updateHandPointer(landmarks, now);
  }

  // While writing, the word is fixed: skip object detection and just draw.
  if (writing) {
    const canvas = document.querySelector("#writing-layer");
    if (canvas) drawWritingLayer(canvas, now);
    return;
  }

  const canvas = document.querySelector("#detection-layer");
  if (!canvas || !model || cameraState !== "ready" || photoBitmap || scanFailed || section !== "scan") return;
  if (!inferenceRunning && now - lastObjectInference >= OBJECT_INFERENCE_INTERVAL_MS) {
    inferenceRunning = true;
    lastObjectInference = now;
    try {
      const predictions = await waitForCameraTask(runYoloInference(model, video, yoloCanvas, COCO_LABELS, {
        confidence: OBJECT_CONFIDENCE,
        iouThreshold: NMS_IOU_THRESHOLD,
        flip: viewFlip()
      }), 6000, "Object inference timed out");
      if (video !== document.querySelector("#camera-feed") || scanFailed || document.hidden) return;
      detections = predictions;
      updateDetectedLabel();
      const layer = document.querySelector("#detection-layer");
      if (layer && section === "scan") drawDetections(layer, video, detections);
    } catch (error) {
      if (video === document.querySelector("#camera-feed")) {
        console.error("Object inference failed", error);
        failScan();
      }
      return;
    } finally {
      inferenceRunning = false;
    }
  }
}

function updateScanTimer() {
  if (cameraState === "ready" && section === "scan" && !writing && !speaking && !photoBitmap &&
      !currentWord() && !scanFailed && !document.hidden) {
    scanTimer ??= setTimeout(failScan, SCAN_WAIT_MS);
  } else {
    clearTimeout(scanTimer);
    scanTimer = undefined;
  }
}

function failScan() {
  scanFailed = true;
  detections = [];
  labelCandidate = { label: "", count: 0 };
  render();
}

function resetScanAttempt() {
  scanFailed = false;
  galleryNote = "";
  detections = [];
  labelCandidate = { label: "", count: 0 };
  clearTimeout(scanTimer);
  scanTimer = undefined;
}

function clearPhoto() {
  photoBitmap?.close();
  photoBitmap = null;
}

function closePhoto() {
  clearPhoto();
  galleryNote = "";
  scanFailed = false;
  render();
}

function drawPhotoPreview() {
  const preview = document.querySelector("#photo-preview");
  if (!preview || !photoBitmap) return;
  const scale = Math.min(1, 1280 / Math.max(photoBitmap.width, photoBitmap.height));
  preview.width = Math.max(1, Math.round(photoBitmap.width * scale));
  preview.height = Math.max(1, Math.round(photoBitmap.height * scale));
  preview.getContext("2d").drawImage(photoBitmap, 0, 0, preview.width, preview.height);
}

async function scanUploadedFile(file) {
  if (!file || galleryBusy || section !== "scan") return;
  galleryBusy = true;
  galleryNote = "";
  clearPhoto();
  render();
  try {
    photoBitmap = await createImageBitmap(file);
    render();
    model ||= await createYoloSession(YOLO_MODEL_URL);
    const predictions = await runYoloInference(model, photoBitmap, yoloCanvas, COCO_LABELS, {
      confidence: OBJECT_CONFIDENCE,
      iouThreshold: NMS_IOU_THRESHOLD,
      flip: { x: false, y: false }
    });
    const match = predictions.filter(item => vocabulary[item.class]).sort((a, b) => b.score - a.score)[0];
    if (!match) {
      scanFailed = true;
      galleryNote = "No word detected in that photo.";
      render();
      return;
    }
    detectedLabel = match.class;
    reviewingWord = false;
    skills = { recognize: true, listen: false, speak: false, write: false };
    resetScanAttempt();
    saveWordProgress();
    render();
  } catch (error) {
    console.error("Gallery scan failed", error);
    scanFailed = true;
    galleryNote = "That photo could not be checked. Try another image.";
    render();
  } finally {
    galleryBusy = false;
    const upload = document.querySelector('[data-action="gallery"]');
    if (upload) upload.disabled = false;
  }
}

function resumeRecognition() {
  if (!recognitionFrame && (stream || writing)) recognizeObjects();
}

// The card keeps its word when the object leaves the frame, so the learner
// can put it down and practise; it only changes when a different object is
// seen steadily, or when they press "Scan again".
function updateDetectedLabel() {
  if (section !== "scan" || writing || speaking || reviewingWord) return;
  const match = detections
    .filter(item => vocabulary[item.class])
    .sort((a, b) => b.score - a.score)[0];
  const label = match?.class || "";
  if (!label || label === detectedLabel) {
    labelCandidate = { label: "", count: 0 };
    return;
  }
  labelCandidate = label === labelCandidate.label
    ? { label, count: labelCandidate.count + 1 }
    : { label, count: 1 };
  if (labelCandidate.count < LABEL_CONFIRM_DETECTIONS) return;
  labelCandidate = { label: "", count: 0 };
  detectedLabel = label;
  skills = { recognize: true, listen: false, speak: false, write: false };
  saveWordProgress();
  render();
}

// Drawn only when new detections arrive, not every frame.
function drawDetections(canvas, video, predictions) {
  if (canvas.width !== video.videoWidth) canvas.width = video.videoWidth;
  if (canvas.height !== video.videoHeight) canvas.height = video.videoHeight;
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, canvas.width, canvas.height);
  const match = predictions.reduce((best, item) =>
    item.class === detectedLabel && (!best || item.score > best.score) ? item : best, null);
  if (!match) return;
  const [x, y, width, height] = match.bbox;
  const corner = Math.min(width, height) * 0.17;
  context.lineWidth = 3 / coverTransform(video).scale;
  context.strokeStyle = "#77b7ec";
  context.beginPath();
  for (const [left, top, dx, dy] of [
    [x, y, 1, 1], [x + width, y, -1, 1],
    [x, y + height, 1, -1], [x + width, y + height, -1, -1]
  ]) {
    context.moveTo(left, top + dy * corner);
    context.lineTo(left, top);
    context.lineTo(left + dx * corner, top);
  }
  context.stroke();
}

// ---------- Hand pointer ----------

// How the video (and every canvas sized to it) is scaled and cropped by
// `object-fit: cover` inside the camera box.
function coverTransform(video) {
  const rect = document.querySelector(".camera").getBoundingClientRect();
  const width = video.videoWidth || Math.max(1, Math.round(rect.width));
  const height = video.videoHeight || Math.max(1, Math.round(rect.height));
  const scale = Math.max(rect.width / width, rect.height / height);
  return {
    rect, width, height, scale,
    offsetX: (width * scale - rect.width) / 2,
    offsetY: (height * scale - rect.height) / 2
  };
}

function clientToVideo(clientX, clientY) {
  const video = document.querySelector("#camera-feed");
  const { rect, scale, offsetX, offsetY } = coverTransform(video);
  return { x: (clientX - rect.left + offsetX) / scale, y: (clientY - rect.top + offsetY) / scale };
}

function updateHandPointer(result, now) {
  const video = document.querySelector("#camera-feed");
  const cursor = document.querySelector("#hand-cursor");
  const landmarks = result.landmarks?.[0];
  if (!landmarks || !video || !cursor) {
    cursor?.classList.remove("visible");
    resetPointer();
    pinchActive = false;
    gestureState = { candidate: "none", frames: 0, current: "none" };
    if (writing?.pen === "table") {
      dwell.lostSince ??= now;
      if (now - dwell.lostSince >= LIFT_GRACE_MS) liftTablePen();
    } else if (writing?.current && writing.pen !== "pointer") {
      endStroke();
    }
    dwell.points = [];
    dwell.onStartSince = null;
    return;
  }

  // Index fingertip in on-screen orientation (video pixels), filtered to reduce jitter.
  const tip = landmarks[8];
  const flip = viewFlip();
  smoothedPointer = {
    x: pointerFilters.x.filter(flip.x ? 1 - tip.x : tip.x, now) * video.videoWidth,
    y: pointerFilters.y.filter(flip.y ? 1 - tip.y : tip.y, now) * video.videoHeight
  };

  const { scale, offsetX, offsetY } = coverTransform(video);
  const displayX = smoothedPointer.x * scale - offsetX;
  const displayY = smoothedPointer.y * scale - offsetY;

  const { gesture, pinchRatio } = classifyHand(landmarks, gestureState.current === "draw");
  // Pinch-to-click is only for browsing. While writing, a thumb that drifts
  // near the index finger must not press Clear or end the stroke.
  if (writing) {
    pinchActive = false;
  } else if (!pinchActive && pinchRatio < PINCH_DOWN_THRESHOLD) {
    pinchActive = true;
    if (now - lastPinchClick > PINCH_DEBOUNCE_MS) {
      lastPinchClick = now;
      pinchClick(displayX, displayY);
    }
  } else if (pinchActive && pinchRatio > PINCH_UP_THRESHOLD) {
    pinchActive = false;
  }
  const stable = stabilizeGesture(pinchActive ? "pinch" : gesture);

  if (writing) handleWritingGesture(stable, now, cursor);

  cursor.classList.add("visible");
  cursor.classList.toggle("drawing", Boolean(writing?.current));
  cursor.classList.toggle("pinching", pinchActive);
  cursor.style.transform = `translate(${displayX}px, ${displayY}px)`;
}

function setSurface(next) {
  if (surface === next) return;
  surface = next;
  writeSetting("surface", next);
  resetCameraInput();
  render();
}

function resetPointer() {
  smoothedPointer = null;
  pointerFilters.x.reset();
  pointerFilters.y.reset();
}

function resetCameraInput() {
  if (writing) {
    writing.current = null;
    writing.pen = null;
  }
  touchPointer = null;
  pinchActive = false;
  dwell = { points: [], armed: true, anchor: null, onStartSince: null, lostSince: null };
  gestureState = { candidate: "none", frames: 0, current: "none" };
  resetPointer();
}

function stabilizeGesture(next) {
  if (next === gestureState.candidate) gestureState.frames++;
  else gestureState = { ...gestureState, candidate: next, frames: 1 };
  if (gestureState.frames >= GESTURE_STABLE_FRAMES) gestureState.current = next;
  return gestureState.current;
}

function pinchClick(displayX, displayY) {
  const rect = document.querySelector(".camera").getBoundingClientRect();
  const target = document.elementFromPoint(rect.left + displayX, rect.top + displayY)?.closest("button");
  target?.click();
}

// ---------- Air-writing ----------

function startWriting(chars) {
  const word = currentWord();
  if (!word) return;
  leaveTask({ paint: false });
  writing = { chars: chars ?? [...word.hanzi], index: 0 };
  resetCharacter();
  render();
}

function resetCharacter() {
  const session = writing;
  const index = session.index;
  resetCameraInput();
  Object.assign(session, {
    data: null, strokes: [], current: null, pen: null, result: null, hintStart: null,
    mistakes: 0, misses: 0, feedback: null, rejected: null,
    strokeDeadline: null, timedFills: new Set()
  });
  loadCharacter(session.chars[index]).then(data => {
    if (writing === session && writing.index === index) {
      writing.data = data;
      restartStrokeTimer();
      render();
    }
  });
}

// Writing grid in video pixels, placed in the part of the video that is
// actually visible after `object-fit: cover` cropping.
function writingBox(video) {
  const { rect, width, height, scale } = coverTransform(video);
  const size = Math.min(rect.width, rect.height) / scale * WRITING_BOX_RATIO;
  const raise = rect.height / scale * WRITING_BOX_RAISE;
  return { x: (width - size) / 2, y: (height - size) / 2 - raise, size };
}

function videoToBox(videoPoint) {
  const box = writingBox(document.querySelector("#camera-feed"));
  return [(videoPoint.x - box.x) / box.size, (videoPoint.y - box.y) / box.size];
}

function handleWritingGesture(gesture, now, cursor) {
  if (surface === "table") return handleTableGesture(gesture, now, cursor);
  if (gesture === "draw") {
    writing.pen = "hand";
    addWritingPoint(smoothedPointer);
  } else if (writing.pen === "hand") {
    endStroke();
  }
}

// Table mode uses marked endpoints when stroke data is available. Without
// stroke data, pauses put the pen down and lift it. After lifting, the
// fingertip must move away before another stroke can begin.
function handleTableGesture(gesture, now, cursor) {
  if (gesture !== "draw") {
    if (writing.pen === "table") {
      dwell.lostSince ??= now;
      if (now - dwell.lostSince >= LIFT_GRACE_MS) liftTablePen();
    }
    dwell.points = [];
    dwell.onStartSince = null;
    cursor.style.setProperty("--dwell", 0);
    return;
  }
  dwell.lostSince = null;

  const point = videoToBox(smoothedPointer);
  dwell.points = dwell.points.filter(sample => sample.time >= now - DWELL_MS * 1.5);
  dwell.points.push({ point, time: now });
  let stillSince = now;
  for (let i = dwell.points.length - 1; i >= 0; i--) {
    const [x, y] = dwell.points[i].point;
    if (Math.hypot(x - point[0], y - point[1]) > DWELL_RADIUS) break;
    stillSince = dwell.points[i].time;
  }
  const stillFor = now - stillSince;
  const target = guided() ? writing.data.medians[writing.strokes.length] : null;
  const near = spot => Math.hypot(point[0] - spot[0], point[1] - spot[1]) <= GUIDE_RADIUS;

  if (!writing.current) {
    if (!dwell.armed && Math.hypot(point[0] - dwell.anchor[0], point[1] - dwell.anchor[1]) > DWELL_RADIUS * 2) {
      dwell.armed = true;
    }
    const onStart = dwell.armed && target && near(target[0]);
    dwell.onStartSince = onStart ? dwell.onStartSince ?? now : null;
    const held = target ? (onStart ? (now - dwell.onStartSince) / GUIDE_START_MS : 0) : stillFor / DWELL_MS;
    cursor.style.setProperty("--dwell", dwell.armed ? Math.min(1, held) : 0);
    if (dwell.armed && held >= 1) {
      writing.pen = "table";
      addWritingPoint(smoothedPointer);
      dwell = { ...dwell, points: [], armed: false, anchor: point, onStartSince: null };
    }
    return;
  }

  const held = stillFor / DWELL_END_MS;
  if (target || held < 0.3) addWritingPoint(smoothedPointer);
  const traced = pathLength(writing.current);
  const reachedEnd = target && traced >= pathLength(target) * GUIDE_MIN_TRACED && near(target[target.length - 1]);
  const hasLength = traced >= MIN_STROKE_LENGTH;
  cursor.style.setProperty("--dwell", !target && hasLength ? Math.min(1, held) : 0);
  if (hasLength && (reachedEnd || (!target && held >= 1))) {
    liftTablePen();
    cursor.style.setProperty("--dwell", 0);
  }
}

// Ends the table stroke. The finger must move away from here before the
// next stroke can start.
function liftTablePen() {
  const last = writing.current?.[writing.current.length - 1];
  endStroke();
  dwell = { points: [], armed: !last, anchor: last ?? null, onStartSince: null, lostSince: null };
}

function guided() {
  return byStroke() && !writing.result?.passed;
}

function addWritingPoint(videoPoint) {
  if (lessonLocked()) return;
  const video = document.querySelector("#camera-feed");
  if (!video) return;
  const point = videoToBox(videoPoint);
  if (!writing.current) {
    writing.current = [point];
    writing.pen ??= "pointer";
    if (writing.result && !writing.result.passed) {
      writing.result = null;
      renderCard();
    }
    return;
  }
  const last = writing.current[writing.current.length - 1];
  if (Math.hypot(point[0] - last[0], point[1] - last[1]) < MIN_POINT_GAP) return;
  writing.current.push(point);
}

function endStroke() {
  if (lessonLocked() || completeExpiredStroke(performance.now())) return;
  const airStroke = writing.pen === "hand";
  const stroke = writing.current && (airStroke ? trimStroke(writing.current) : writing.current);
  writing.current = null;
  writing.pen = null;
  if (!stroke) return;
  if (pathLength(stroke) < MIN_STROKE_LENGTH || writing.result?.passed) return;
  if (byStroke()) return judgeStroke(stroke, airStroke);
  writing.strokes.push(stroke);
  updateWritingStatus();
}

// True when each stroke is checked as it is drawn. Without stroke data (the
// font fallback) the whole character is graded with Check instead.
function byStroke() {
  return Boolean(writing?.data?.medians.length);
}

function restartStrokeTimer() {
  writing.strokeDeadline = !isQuiz() && byStroke() &&
    writing.strokes.length < writing.data.medians.length ? performance.now() + STROKE_WAIT_MS : null;
}

function completeExpiredStroke(now) {
  if (writing?.strokeDeadline == null || now < writing.strokeDeadline) return false;
  const index = writing.strokes.length;
  const anchor = writing.pen === "table" ? writing.current?.at(-1) : null;
  // Discard a partial stroke, including any pointer still held down.
  Object.assign(writing, { current: null, pen: null, rejected: null });
  touchPointer = null;
  dwell = { points: [], armed: !anchor, anchor, onStartSince: null, lostSince: null };
  writing.timedFills.add(index);
  fillStroke(index, `Time’s up. Stroke ${index + 1} was filled in for you.`);
  return true;
}

function judgeStroke(stroke, airStroke) {
  const index = writing.strokes.length;
  const offset = airStroke ? driftOffset() : index ? [0, 0] : null;
  const { status, strokeIndex } = checkStroke(stroke, writing.data, index, offset);
  if (status === "good") {
    writing.strokes.push(stroke);
    Object.assign(writing, { misses: 0, feedback: null, rejected: null, hintStart: null });
    if (writing.strokes.length === writing.data.medians.length) return finishCharacter();
    restartStrokeTimer();
    return renderCard();
  }

  writing.mistakes++;
  writing.misses++;
  writing.rejected = { stroke, time: performance.now() };
  const n = index + 1;
  if (writing.misses >= AUTO_FILL_MISSES) return fillStroke(index);
  writing.feedback = {
    reversed: `Stroke ${n} goes the other way — ${!isQuiz() ? "start at the red dot" : "try the opposite direction"}.`,
    order: `That's stroke ${strokeIndex + 1}. Write stroke ${n} first.`,
    place: `Right shape — now move stroke ${n} ${placeHint(stroke, index, offset)}.`,
    shape: `That doesn't look like stroke ${n}. ${!isQuiz() ? "Watch the hint and try again." : "Try again."}`
  }[status];
  if (!isQuiz() && writing.misses >= AUTO_HINT_MISSES) writing.hintStart ??= performance.now();
  renderCard();
}

// Write the stroke for the learner and move on.
// Its own median stands in as the drawn stroke, so drift tracking is unaffected.
function fillStroke(index, feedback = `Stroke ${index + 1} was filled in for you — watch how it goes next time.`) {
  writing.strokes.push(writing.data.medians[index]);
  Object.assign(writing, { misses: 0, hintStart: null });
  writing.feedback = feedback;
  if (writing.strokes.length === writing.data.medians.length) return finishCharacter();
  restartStrokeTimer();
  renderCard();
}

// Average shift between where the accepted strokes were drawn and where they
// belong. Air-writing drifts, so the next stroke is expected to drift the same way.
function driftOffset() {
  if (!writing.strokes.length) return null;
  const offsets = writing.strokes.map((stroke, i) => strokeOffset(stroke, writing.data.medians[i]));
  return [0, 1].map(axis => offsets.reduce((sum, offset) => sum + offset[axis], 0) / offsets.length);
}

function placeHint(stroke, index, offset) {
  const [dx, dy] = strokeOffset(stroke, writing.data.medians[index]).map((value, axis) => value - (offset?.[axis] || 0));
  const words = [];
  if (Math.abs(dy) > 0.06) words.push(dy < 0 ? "up" : "down");
  if (Math.abs(dx) > 0.06) words.push(dx < 0 ? "left" : "right");
  return words.join(" and ") || "a little";
}

function finishCharacter() {
  const { mistakes } = writing;
  const assisted = writing.timedFills.size;
  const messages = [];
  if (assisted) messages.push(`${assisted} ${assisted === 1 ? "stroke was" : "strokes were"} filled in after time ran out.`);
  if (mistakes) messages.push(`Done with ${mistakes} wrong tr${mistakes === 1 ? "y" : "ies"}.`);
  writing.result = {
    score: Math.max(40, 100 - (mistakes + assisted) * 10),
    passed: true,
    messages: messages.length ? messages : ["Perfect stroke order!"],
    strokeResults: writing.strokes.map(() => "good")
  };
  writing.hintStart = null;
  writing.strokeDeadline = null;
  if (submitQuizWriting()) return;
  render();
}

function writingStatusText() {
  if (!writing.data) return "Loading stroke order…";
  const expected = writing.data.medians.length;
  if (!expected) return `${writing.strokes.length} strokes`;
  if (writing.strokes.length === expected) return `All ${expected} strokes ✓`;
  const remaining = writing.strokeDeadline == null ? "" :
    ` · ${Math.max(0, Math.ceil((writing.strokeDeadline - performance.now()) / 1000))}s`;
  return `Write stroke ${writing.strokes.length + 1} of ${expected}${remaining}`;
}

function updateWritingStatus() {
  const status = document.querySelector("#writing-status");
  if (!status) return;
  const text = writingStatusText();
  if (status.textContent !== text) status.textContent = text;
}

function drawWritingLayer(canvas, now) {
  const penStatus = document.querySelector("#writing-pen-status");
  const penText = writing.current ? "Pen down" : "Pen up";
  if (penStatus && penStatus.textContent !== penText) penStatus.textContent = penText;
  const video = document.querySelector("#camera-feed");
  const { width, height } = coverTransform(video);
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, canvas.width, canvas.height);
  const hintIndex = Math.min(writing.strokes.length, (writing.data?.medians.length || 1) - 1);
  drawWriting(context, writingBox(video), {
    data: writing.data,
    strokes: writing.strokes,
    current: writing.current,
    result: writing.result,
    rejected: rejectedStroke(now),
    hintIndex,
    hintProgress: writing.hintStart == null ? null : ((now - writing.hintStart) % HINT_ANIMATION_MS) / HINT_ANIMATION_MS
  });
}

function rejectedStroke(now) {
  const fade = writing.rejected ? (now - writing.rejected.time) / REJECT_FLASH_MS : 1;
  return fade < 1 ? { stroke: writing.rejected.stroke, fade } : null;
}

function undoStroke() {
  if (!writing) return;
  writing.strokes.pop();
  writing.timedFills.delete(writing.strokes.length);
  Object.assign(writing, { result: null, feedback: null, rejected: null, misses: 0 });
  restartStrokeTimer();
  renderCard();
}

function clearWriting() {
  if (!writing) return;
  Object.assign(writing, { strokes: [], current: null, result: null, feedback: null, rejected: null, misses: 0 });
  writing.timedFills.clear();
  restartStrokeTimer();
  renderCard();
}

function toggleHint() {
  writing.hintStart = writing.hintStart == null ? performance.now() : null;
  renderCard();
}

function checkWriting() {
  if (!writing?.data) return;
  if (writing.current) endStroke();
  if (!writing || lessonLocked()) return;
  writing.result = scoreCharacter(writing.strokes, writing.data);
  writing.hintStart = null;
  if (submitQuizWriting()) return;
  render();
}

// In a lesson, a finished character answers the write question.
function submitQuizWriting() {
  if (!isQuiz() || currentQuestion()?.type !== "write" || !writing.result) return false;
  const { score, passed } = writing.result;
  const correct = passed && score >= QUIZ_WRITE_PASS;
  answerQuestion(correct, `Your strokes: ${score} / 100.`);
  return true;
}

function nextCharacter() {
  if (!writing?.result?.passed || isQuiz()) return;
  if (writing.index < writing.chars.length - 1) {
    writing.index++;
    resetCharacter();
    renderCard();
  } else {
    skills.write = true;
    saveWordProgress();
    section = "words";
    wordDrill = "";
    leaveTask();
  }
}

// ---------- Sections ----------

function showSection(next) {
  if (!["words", "scan", "quiz"].includes(next)) return;
  if (next === section && !(next === "words" && wordDrill) && !(next === "quiz" && lesson?.done)) return;
  if (lesson) closeLesson();
  section = next;
  wordDrill = "";
  stopSpeaking();
  resetCameraInput();
  writing = null;
  enterSection();
}

function enterSection() {
  if (section === "words" && wordDrill === "speak" && currentWord()) return startSpeaking();
  if (section === "words" && wordDrill === "write" && currentWord()) return startWriting();
  render();
}

// Listen plays the word where it is. Say and Write open inside the word's
// card in the dictionary; selecting the same button again closes it.
function openSkill(label, view) {
  if (view === "listen") return speakWord(label);
  if (!["speak", "write"].includes(view)) return;
  if (section === "words" && wordDrill === view && label === detectedLabel) return closeDrill();
  if (label && !loadSavedWord(label)) return;
  if (!currentWord()) return;
  if (lesson) closeLesson();
  const fromScan = section !== "words";
  section = "words";
  wordDrill = view;
  stopSpeaking();
  resetCameraInput();
  writing = null;
  enterSection();
  revealExpanded(fromScan);
}

// Brings the opened card to the top of the list, so its practice is in view.
function revealExpanded(instant) {
  requestAnimationFrame(() => {
    const item = document.querySelector(`.word-list li.expanded`);
    const main = document.querySelector(".stage-main");
    if (!item || !main) return;
    const top = item.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop - 8;
    main.scrollTo({ top, behavior: instant || matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  });
}

function closeDrill() {
  wordDrill = "";
  stopSpeaking();
  resetCameraInput();
  writing = null;
  section = "words";
  render();
}

function openGallery() {
  document.querySelector("#gallery-input")?.click();
}

function openSpeak() {
  openSkill(detectedLabel, "speak");
}

function openWrite() {
  openSkill(detectedLabel, "write");
}

// ---------- Lesson ----------

function startLesson() {
  if (!learnedWords.size) return;
  const labels = [...learnedWords.keys()];
  const types = new URLSearchParams(location.search).get("quiz")?.split(",").filter(Boolean);
  const questions = buildLesson(vocabulary, labels, {
    length: LESSON_LENGTH,
    canListen: "speechSynthesis" in window,
    canSpeak: quizStats.speak && Boolean(navigator.mediaDevices?.getUserMedia),
    canWrite: quizStats.write,
    weak: quizStats.weak,
    incomplete: labels.filter(label => !TASKS.every(({ skill }) => learnedWords.get(label)?.[skill])),
    types
  });
  stopSpeaking();
  resetCameraInput();
  writing = null;
  wordDrill = "";
  section = "quiz";
  lesson = {
    returnLabel: detectedLabel, returnReviewing: reviewingWord, returnSkills: skills,
    queue: questions, total: questions.length, resolved: 0, shownProgress: 0,
    step: 0, phase: "answer", selection: null, build: null, match: null, correct: null, detail: "",
    combo: 0, bestCombo: 0, xp: 0, firstTry: 0, missed: new Set(), right: new Set(),
    startedAt: Date.now(), finishedAt: null, done: false, quitting: false
  };
  enterQuestion();
}

// Sets up the question at the front of the queue.
function enterQuestion() {
  const question = currentQuestion();
  stopSpeaking();
  resetCameraInput();
  writing = null;
  Object.assign(lesson, { phase: "answer", selection: null, build: [], correct: null, detail: "",
    match: question.type === "match" ? { done: [], selected: null, wrong: null, mistakes: 0 } : null });
  // The current word drives Listen, Say and Write.
  detectedLabel = question.label;
  reviewingWord = true;
  skills = { ...(learnedWords.get(question.label) ?? {}), recognize: true };
  if (question.type === "speak") {
    render();
    startSpeaking();
  } else if (question.type === "write") {
    startWriting([question.answer]);
  } else {
    render();
    if (question.type === "listen" && !question.retry) setTimeout(() => {
      if (currentQuestion() === question && lesson.phase === "answer") playQuestionAudio();
    }, 350);
  }
}

function playQuestionAudio() {
  const question = currentQuestion();
  if (question) speakWord(question.label, { quiz: true });
}

function selectOption(value) {
  if (!isQuiz() || lesson.phase !== "answer") return;
  lesson.selection = value;
  render();
}

function pickTile(index) {
  if (!isQuiz() || lesson.phase !== "answer" || lesson.build.includes(index)) return;
  lesson.build.push(index);
  render();
}

function dropTile(index) {
  if (!isQuiz() || lesson.phase !== "answer") return;
  lesson.build = lesson.build.filter(item => item !== index);
  render();
}

function tapMatch(side, label) {
  if (!isQuiz() || lesson.phase !== "answer") return;
  const state = lesson.match;
  state.wrong = null;
  if (!state.selected || state.selected.side === side) {
    state.selected = { side, label };
    if (side === "left") speakWord(label, { quiz: true });
    return render();
  }
  if (state.selected.label === label) {
    state.done.push(label);
    state.selected = null;
    if (side === "left") speakWord(label, { quiz: true });
    if (state.done.length === currentQuestion().pairs.length) {
      return answerQuestion(state.mistakes === 0, state.mistakes ? `${state.mistakes} wrong ${state.mistakes === 1 ? "pair" : "pairs"} on the way.` : "");
    }
    return render();
  }
  state.mistakes++;
  state.wrong = [state.selected, { side, label }];
  state.selected = null;
  buzz();
  render();
}

function checkLessonAnswer() {
  if (!isQuiz() || lesson.phase !== "answer") return;
  const question = currentQuestion();
  let response = null;
  if (question.options) response = lesson.selection;
  else if (question.tiles) response = lesson.build.map(index => question.tiles[index]).join("") || null;
  else return;
  if (response == null) return;
  answerQuestion(checkAnswer(question, response));
}

// Records an answer and shows the feedback sheet.
function answerQuestion(correct, detail = "") {
  const question = currentQuestion();
  if (!question || lesson.phase !== "answer") return;
  Object.assign(lesson, { phase: "feedback", correct, detail });
  lesson.xp += answerXp(correct, question.retry);
  if (correct) {
    lesson.combo++;
    lesson.bestCombo = Math.max(lesson.bestCombo, lesson.combo);
    if (!question.retry) lesson.firstTry++;
    if (question.type === "listen") markSkill(question.label, "listen");
    if (question.type === "speak") markSkill(question.label, "speak");
    if (question.type === "write") markSkill(question.label, "write");
  } else {
    lesson.combo = 0;
    lesson.missed.add(question.label);
    buzz();
  }
  if (!correct && REQUEUED.has(question.type)) {
    lesson.queue.push({ ...question, retry: true, options: question.options && [...question.options].reverse() });
  } else {
    lesson.resolved++;
  }
  if (writing) {
    writing.strokeDeadline = null;
    resetCameraInput();
  }
  if (speaking?.attempt) speaking.attempt.cancel();
  render();
  if (keyboardUsed) document.querySelector('[data-action="continue-lesson"]')?.focus({ preventScroll: true });
}

function continueLesson() {
  if (!isQuiz() || lesson.phase !== "feedback") return;
  lesson.shownProgress = Math.round(lesson.resolved / lesson.total * 100);
  lesson.queue.shift();
  lesson.step++;
  if (!lesson.queue.length) return finishLesson();
  enterQuestion();
}

function finishLesson() {
  stopSpeaking();
  resetCameraInput();
  writing = null;
  const perfect = lesson.firstTry >= lesson.total;
  if (perfect) lesson.xp += 10;
  lesson.done = true;
  lesson.finishedAt = Date.now();
  quizStats.xp += lesson.xp;
  const today = localDay();
  if (!quizStats.days.includes(today)) quizStats.days.push(today);
  quizStats.weak = [...lesson.missed];
  saveQuizStats();
  render();
  countUp(document.querySelector(".summary-stats .xp strong"), lesson.xp);
}

function countUp(element, target) {
  if (!element || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const start = performance.now();
  const step = now => {
    const t = Math.min(1, (now - start) / 900);
    element.textContent = Math.round(target * (1 - (1 - t) ** 3));
    if (t < 1 && element.isConnected) requestAnimationFrame(step);
  };
  element.textContent = "0";
  setTimeout(() => requestAnimationFrame(step), 450);
}

function askQuitLesson() {
  if (!isQuiz()) return;
  if (lesson.done || (!lesson.resolved && lesson.phase === "answer" && !lesson.step)) return endLesson();
  lesson.quitting = !lesson.quitting;
  render();
}

// Leaves the lesson and goes back to the quiz start screen.
function endLesson() {
  closeLesson();
  section = "quiz";
  render();
}

// Restores the word that was on the scan card before the lesson.
function closeLesson() {
  if (!lesson) return;
  stopSpeaking();
  resetCameraInput();
  writing = null;
  detectedLabel = lesson.returnLabel;
  reviewingWord = lesson.returnReviewing;
  skills = lesson.returnSkills;
  if (learnedWords.has(detectedLabel)) skills = { ...learnedWords.get(detectedLabel), recognize: true };
  lesson = null;
}

// "Can't speak now" / "Can't write now": no penalty, and the rest of this
// lesson leaves that kind of question out.
function skipProduction(type) {
  if (!isQuiz() || lesson.phase !== "answer") return;
  stopSpeaking();
  resetCameraInput();
  writing = null;
  lesson.queue = lesson.queue.map((question, i) => i === 0 || question.type !== type ? question
    : { ...question, type: "meaning", ...rebuildAsChoice(question) });
  lesson.queue.shift();
  lesson.total = Math.max(1, lesson.total - 1);
  lesson.shownProgress = Math.round(lesson.resolved / lesson.total * 100);
  lesson.step++;
  if (!lesson.queue.length) return finishLesson();
  enterQuestion();
}

function rebuildAsChoice(question) {
  const word = vocabulary[question.label];
  const pool = Object.values(vocabulary).filter(item => item.meaning !== word.meaning).map(item => item.meaning);
  const picks = [];
  while (picks.length < 3) {
    const meaning = pool[Math.floor(Math.random() * pool.length)];
    if (!picks.includes(meaning)) picks.push(meaning);
  }
  const options = [word.meaning, ...picks].sort(() => Math.random() - 0.5);
  return { options, answer: word.meaning };
}

function buzz() {
  try {
    navigator.vibrate?.(60);
  } catch {
    // Vibration is optional.
  }
}

function speakWord(label = detectedLabel, { quiz = false } = {}) {
  const word = vocabulary[label];
  if (!word || !("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(word.hanzi);
  utterance.lang = "zh-CN";
  const voice = speechSynthesis.getVoices().find(item => item.localService && /^zh[-_]CN$/i.test(item.lang));
  if (voice) utterance.voice = voice;
  utterance.rate = 0.8;
  playingLabel = label;
  const stopped = () => {
    if (playingLabel !== label) return;
    playingLabel = "";
    document.querySelectorAll(".playing").forEach(button => button.classList.remove("playing"));
  };
  utterance.onend = stopped;
  utterance.onerror = stopped;
  setTimeout(stopped, 2500);
  speechSynthesis.speak(utterance);
  document.querySelectorAll(`[data-word="${CSS.escape(label)}"][data-skill="listen"]${quiz ? ', .hear[data-action="quiz-audio"]' : ""}`)
    .forEach(button => button.classList.add("playing"));
  if (quiz) return;
  const progress = learnedWords.get(label);
  if (progress && !progress.listen) {
    markSkill(label, "listen");
    if (!writing && !speaking) render();
  }
}

function showScan() {
  if (lesson) closeLesson();
  section = "scan";
  leaveTask();
}

function leaveTask({ paint = true } = {}) {
  stopSpeaking();
  resetCameraInput();
  writing = null;
  if (paint) render();
}

function resetScan() {
  leaveTask({ paint: false });
  clearPhoto();
  detectedLabel = "";
  reviewingWord = false;
  resetScanAttempt();
  skills = { recognize: false, listen: false, speak: false, write: false };
  render();
}

// ---------- Pronunciation ----------

async function startSpeaking() {
  const word = currentWord();
  if (!word || speaking || pendingSpeak) return;
  const request = {};
  pendingSpeak = request;
  try {
    pronunciation ||= await import("./pronunciation.js");
  } catch (error) {
    if (pendingSpeak !== request) return;
    pendingSpeak = null;
    console.error("Pronunciation setup failed", error);
    if (isQuiz()) return skipProduction("speak");
    document.querySelector(".practice-panel .checked-note")?.replaceChildren("Pronunciation could not load. Select Say to try again.");
    return;
  }
  if (pendingSpeak !== request || lessonLocked()) return;
  pendingSpeak = null;
  if (currentWord() !== word) return;
  leaveTask({ paint: false });
  speaking = { target: pronunciation.targetSyllables(word), state: "idle", result: null, message: null, attempt: null };
  render();
}

function stopSpeaking() {
  pendingSpeak = null;
  speaking?.attempt?.cancel();
  speaking = null;
}

// Tap to start; it stops by itself after a pause (or tap again to stop).
function toggleMic() {
  if (!speaking) return;
  if (speaking.state === "recording") return speaking.attempt?.stop();
  if (speaking.state === "starting" || speaking.state === "analyzing" || speaking.state === "consent") return;
  if (!canRecognizeSpeech) return recordSpeech(false);
  speaking.state = "consent";
  render();
  document.querySelector('[data-action="speech-local"]')?.focus();
}

function chooseSpeechMode(allowOnline) {
  if (speaking?.state === "consent") recordSpeech(allowOnline && canRecognizeSpeech);
}

function stopOnlineSpeech() {
  if (!speaking?.usedBrowserSpeech || !speaking.attempt) return;
  speaking.attempt.cancel();
  Object.assign(speaking, { state: "idle", attempt: null, usedBrowserSpeech: false });
  render();
}

async function recordSpeech(useBrowserSpeech) {
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  if (!navigator.mediaDevices?.getUserMedia || !(globalThis.AudioContext || globalThis.webkitAudioContext)) {
    return showSpeakError("This browser can't record audio. Open the app in a current Chrome or Safari over HTTPS.");
  }

  const attempt = recordAttempt({
    useBrowserSpeech,
    onLevel: level => {
      const bar = document.querySelector("#mic-level");
      if (bar) bar.style.transform = `scaleX(${level})`;
    },
    onReady: () => {
      if (speaking?.attempt !== attempt || lessonLocked()) return;
      speaking.state = "recording";
      render();
    }
  });
  Object.assign(speaking, { state: "starting", attempt, result: null, message: null, usedBrowserSpeech: useBrowserSpeech });
  render();

  let recording;
  try {
    recording = await attempt.done;
  } catch (error) {
    if (speaking?.attempt !== attempt || lessonLocked()) return;
    return showSpeakError(error.name === "NotAllowedError"
      ? "Microphone permission was denied. Allow the microphone in your browser and try again."
      : `The microphone could not be started (${error.message}).`);
  }
  if (speaking?.attempt !== attempt || lessonLocked()) return; // Left the screen meanwhile.
  speaking.state = "analyzing";
  render();
  // Let the "Checking…" state paint before the pitch analysis runs.
  await new Promise(resolve => setTimeout(resolve, 30));
  if (speaking?.attempt !== attempt || lessonLocked()) return;

  const { tones, voiced, voice } = pronunciation.detectTones(recording.samples, recording.sampleRate, speaking.target.length);
  if (!recording.heardSpeech && !voiced && recording.transcript == null) {
    return showSpeakError("I didn't hear anything. Hold the phone closer and speak a little louder.");
  }
  const result = pronunciation.scorePronunciation(speaking.target, recording.transcript, tones, voice);
  if (lessonLocked()) return;
  if (result.percent == null) {
    return showSpeakError("I couldn't measure that try. Say each syllable clearly, then pause.");
  }
  result.transcript = recording.transcript;
  Object.assign(speaking, { state: "done", result, message: null, attempt: null });
  if (result.percent >= SPEAK_PASS_PERCENT) {
    skills.speak = true;
    saveWordProgress();
  }
  if (isQuiz()) {
    const passed = result.percent >= SPEAK_PASS_PERCENT;
    return answerQuestion(passed, `Pronunciation: ${result.percent}%${passed ? "" : ` (${SPEAK_PASS_PERCENT}% passes)`}.`);
  }
  render();
}

function showSpeakError(message) {
  Object.assign(speaking, { state: "error", message, result: null, attempt: null });
  render();
}

window.addEventListener("beforeunload", () => stream?.getTracks().forEach(track => track.stop()));
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    labelCandidate = { label: "", count: 0 };
    if (speaking?.attempt) {
      speaking.attempt.cancel();
      Object.assign(speaking, { state: "idle", attempt: null });
      render();
    }
  } else resumeRecognition();
  updateScanTimer();
});

bindEvents();
// ?word=cup starts with that word already recognised (for demos and testing
// without the object at hand). The key is the COCO label, as in vocabulary.js.
const startWord = new URLSearchParams(location.search).get("word");
if (Object.hasOwn(vocabulary, startWord)) {
  detectedLabel = startWord;
  skills.recognize = true;
  saveWordProgress();
}
if (!navigator.mediaDevices?.getUserMedia) {
  cameraState = "error";
  cameraMessage = "This browser does not provide camera access. Open the app in a current browser over HTTPS or localhost.";
  render();
} else {
  startCamera();
}

// Installs the app and its learning assets for use offline.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  // updateViaCache: "none" makes the browser re-check sw.js itself, so a new
  // cache version is picked up promptly after a deployment.
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { updateViaCache: "none" }).catch(() => {});
}

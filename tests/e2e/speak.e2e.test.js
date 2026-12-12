// End-to-end test of the Speak screen in real (headless) Chrome: a simulated
// learner's voice is played in as the microphone, and the score, the voice
// report and the advice on screen are checked.
//
//   npm run test:e2e
//
// Needs Google Chrome (or set CHROME_PATH); skips if it isn't found. Only the
// on-device tone and voice checks are asserted: speech recognition needs
// Google's servers and doesn't understand synthetic voices anyway.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build, preview } from "vite";
import { vocabulary } from "../../vocabulary.js";
import { RATE, learnerVoice } from "../learner-voice.js";
import { answerCorrectly } from "./lesson-helpers.js";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const CHROME = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium"
].find(path => path && existsSync(path));

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const openTab = (section) => `document.querySelector('[data-section="${section}"]').click();`;
const openSkill = (skill, word = "cup") => `${openTab("words")}document.querySelector('[data-word="${word}"] [data-skill="${skill}"]').click();`;
let server;
let baseUrl;
const work = mkdtempSync(join(tmpdir(), "point-learn-e2e-"));

// Tests the production build, as served to phones.
before(async () => {
  if (!CHROME) return;
  const outDir = join(work, "dist");
  const config = { configFile: false, root: ROOT, base: "./", logLevel: "silent", build: { outDir } };
  await build({ root: ROOT, logLevel: "silent", build: { outDir } });
  server = await preview({ ...config, preview: { port: 5299, host: "127.0.0.1" } });
  baseUrl = server.resolvedUrls.local[0];
});

after(async () => {
  await server?.close();
  // Chrome's helper processes can hold the profile for a moment after exit.
  rmSync(work, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
});

// 16-bit mono WAV, with a second of silence first so the app is listening
// before the word starts.
function writeWav(path, samples) {
  const padded = new Float32Array(samples.length + RATE);
  padded.set(samples, RATE);
  const buffer = Buffer.alloc(44 + padded.length * 2);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + padded.length * 2, 4);
  buffer.write("WAVEfmt ", 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(RATE, 24);
  buffer.writeUInt32LE(RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(padded.length * 2, 40);
  padded.forEach((value, i) => buffer.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value)) * 32767), 44 + i * 2));
  writeFileSync(path, buffer);
}

// Opens the app at phone size with `wav` as the microphone, goes to Speak,
// records one try and returns what the screen shows.
async function withPhone(word, wav, check) {
  const profile = join(work, `profile-${Math.random().toString(36).slice(2)}`);
  const chrome = spawn(CHROME, [
    "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
    "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
    ...(wav ? [`--use-file-for-fake-audio-capture=${wav}%noloop`] : []),
    "--autoplay-policy=no-user-gesture-required", "about:blank"
  ], { stdio: "ignore" });
  try {
    let page;
    for (let i = 0; i < 60 && !page; i++) {
      await sleep(250);
      try {
        const port = readFileSync(join(profile, "DevToolsActivePort"), "utf8").split(/\s/)[0];
        page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(target => target.type === "page");
      } catch { /* not up yet */ }
    }
    assert.ok(page, "Chrome's DevTools did not start");
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise(resolve => socket.addEventListener("open", resolve));
    let id = 0;
    const pending = new Map();
    const errors = [];
    socket.addEventListener("message", ({ data }) => {
      const message = JSON.parse(data);
      pending.get(message.id)?.(message);
      if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.exception?.description);
    });
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const requestId = ++id;
      const timeout = setTimeout(() => {
        pending.delete(requestId);
        reject(new Error(`Chrome did not answer ${method}`));
      }, 10000);
      pending.set(requestId, message => {
        clearTimeout(timeout);
        pending.delete(requestId);
        if (message.error) reject(new Error(`${method}: ${message.error.message}`));
        else resolve(message);
      });
      socket.send(JSON.stringify({ id: requestId, method, params }));
    });
    const evaluate = async expression => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
    const waitFor = async (expression, ms) => {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) {
        try {
          if (await evaluate(expression)) return true;
        } catch (error) {
          if (!/Inspected target navigated or closed|Cannot find context|Execution context was destroyed/.test(error.message)) throw error;
        }
      }
      return false;
    };

    await send("Runtime.enable");
    await send("Page.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await send("Page.navigate", { url: `${baseUrl}?word=${encodeURIComponent(word)}` });
    assert.ok(await waitFor(`window.__appStarted`, 20000), "App did not start");
    try {
      return await check({ send, evaluate, waitFor, errors });
    } finally {
      socket.close();
    }
  } finally {
    const exited = new Promise(resolve => (chrome.exitCode === null ? chrome.once("exit", resolve) : resolve()));
    chrome.kill();
    await exited;
  }
}

async function speakTry(word, wav) {
  return withPhone(word, wav, async ({ evaluate, waitFor, errors }) => {
    await evaluate(`${openSkill("speak", word)}`);
    assert.ok(await waitFor(`!!document.querySelector('.mic')`, 15000), "Speak screen did not open: " + await evaluate(`document.querySelector('#app').innerText.slice(0, 400)`) + JSON.stringify(errors));
    await recordLocal(evaluate);
    const done = await waitFor(`!!document.querySelector('.score-ring, .speak-card .feedback.fail')`, 20000);
    const screen = await evaluate(`({
      percent: document.querySelector('.score-ring span')?.textContent ?? null,
      advice: [...document.querySelectorAll('.speak-card .tips li')].map(li => li.textContent),
      report: [...document.querySelectorAll('.voice-report li')].map(li => li.textContent.trim()),
      chips: document.querySelectorAll('.syllable .chip').length,
      message: document.querySelector('.speak-card .feedback.fail')?.textContent?.trim() ?? null
    })`);
    return { done, errors, ...screen };
  });
}

function recordLocal(evaluate) {
  return evaluate(`document.querySelector('.mic').click();
    document.querySelector('[data-action="speech-local"]')?.click();`);
}

function strokeMedians(char) {
  return JSON.parse(readFileSync(join(ROOT, "node_modules", "hanzi-writer-data", char + ".json"), "utf8")).medians;
}

const strokeMarkersVisible = `(() => {
  const canvas = document.querySelector('#writing-layer');
  if (!canvas?.width || !canvas.height) return false;
  const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  let start = false, end = false;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] === 237 && data[i + 1] === 88 && data[i + 2] === 59 && data[i + 3] === 255) start = true;
    if (data[i] === 21 && data[i + 1] === 131 && data[i + 2] === 75 && data[i + 3] === 255) end = true;
    if (start && end) return true;
  }
  return false;
})()`;

async function drawStroke({ send, evaluate }, median, { synthetic = false, touch = false } = {}) {
  const dataset = JSON.parse(readFileSync(join(ROOT, "node_modules", "hanzi-writer-data", "杯.json"), "utf8"));
  const points = await evaluate(`(async () => {
    const layer = document.querySelector('#writing-layer');
    layer.scrollIntoView({ block: 'center', behavior: 'instant' });
    await new Promise(requestAnimationFrame);
    const { left, top, width, height } = layer.getBoundingClientRect();
    const size = Math.min(width, height) * 0.72;
    return ${JSON.stringify(median)}.map(([x, y]) => ({
      x: left + width / 2 + (x / 1024 - 0.5) * size,
      y: top + height * 0.45 + ((900 - y) / 1024 - 0.5) * size
    }));
  })()`);
  assert.equal(await evaluate(`document.elementFromPoint(${points[0].x}, ${points[0].y})?.id`), "writing-layer");
  if (synthetic) {
    await evaluate(`(() => {
      const layer = document.querySelector('#writing-layer');
      const capture = layer.setPointerCapture;
      layer.setPointerCapture = () => {};
      const points = ${JSON.stringify(points)};
      const dispatch = (type, { x, y }) => layer.dispatchEvent(new PointerEvent(type, {
        bubbles: true, pointerId: 1, pointerType: 'mouse', isPrimary: true,
        button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y
      }));
      try {
        dispatch('pointerdown', points[0]);
        for (const point of points.slice(1, -1)) dispatch('pointermove', point);
        dispatch('pointerup', points.at(-1));
      } finally { layer.setPointerCapture = capture; }
    })()`);
    return;
  }
  const paint = () => evaluate("new Promise(resolve => requestAnimationFrame(() => resolve(true)))");
  if (touch) {
    const move = (type, point) => send("Input.dispatchTouchEvent", {
      type, touchPoints: point ? [{ ...point, id: 1 }] : []
    });
    await move("touchStart", points[0]);
    await paint();
    assert.equal(await evaluate(`document.querySelector('#writing-pen-status').textContent`), "Pen down");
    for (const point of points.slice(1)) {
      await move("touchMove", point);
      await paint();
    }
    await move("touchEnd");
    await paint();
    return;
  }
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...points[0] });
  await paint();
  await send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", buttons: 1, clickCount: 1, ...points[0] });
  await paint();
  assert.equal(await evaluate(`document.querySelector('#writing-pen-status').textContent`), "Pen down");
  // Give Chrome a frame to deliver each movement instead of coalescing the stroke.
  for (const point of points.slice(1)) {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", buttons: 1, ...point });
    await paint();
  }
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...points.at(-1) });
  await paint();
}

const finishLesson = async (evaluate, waitFor, { wrongFirst = false } = {}) => {
  const seen = [];
  for (let i = 0; i < 40; i++) {
    assert.ok(await waitFor(`!!document.querySelector('.lesson-summary') || (!!document.querySelector('.lesson') && !document.querySelector('.feedback-sheet'))`, 5000),
      await evaluate(`document.querySelector('#app').innerText`));
    const type = await evaluate(answerCorrectly(vocabulary, { wrong: wrongFirst && i === 0 }));
    if (type === "summary") return seen;
    seen.push({ type, retry: await evaluate(`Boolean(document.querySelector('.retry-tag'))`) });
    if (type !== "speak" && type !== "write") {
      assert.ok(await waitFor(`!!document.querySelector('.feedback-sheet')`, 3000), `No feedback after ${type}`);
      await evaluate(`document.querySelector('[data-action="continue-lesson"]').click()`);
    }
  }
  assert.fail("The lesson did not finish");
};

test("offline lesson covers saved words with mixed questions and a summary", {
  skip: !CHROME && "Chrome not found (set CHROME_PATH)", timeout: 90000
}, async () => {
  await withPhone("cup", null, async ({ send, evaluate, waitFor, errors }) => {
    assert.ok(await waitFor(`!!navigator.serviceWorker.controller`, 30000), "Offline cache did not install");
    assert.ok(await waitFor(`!document.querySelector('.camera-status')`, 30000),
      await evaluate(`document.querySelector('.camera-status')?.textContent`));
    const scanLayout = await evaluate(`(() => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      const stage = rect('.camera');
      const card = rect('.card');
      return {
        order: ['.topbar', '.camera', '.scan-popup', '.tab-bar'].map(selector => rect(selector).top),
        roomy: stage.height / document.querySelector('#app').getBoundingClientRect().height,
        inside: card.top > stage.top && card.bottom <= stage.bottom + 1 && card.left >= stage.left && card.right <= stage.right + 1,
        buttons: [...document.querySelectorAll('.tab-bar .tab-label')].map(label => label.textContent.trim())
      };
    })()`);
    assert.deepEqual(scanLayout.order, [...scanLayout.order].sort((a, b) => a - b));
    assert.ok(scanLayout.roomy > 0.55, "The camera should fill most of the screen");
    assert.equal(scanLayout.inside, true, "The word card should sit on the camera");
    assert.deepEqual(scanLayout.buttons, ["Words", "Scan", "Quiz"]);
    // 🔊 plays in place: no new screen opens.
    await evaluate(`document.querySelector('.scan-popup [data-skill="listen"]').click()`);
    assert.ok(await evaluate(`!!document.querySelector('.scan-popup') && document.querySelector('[data-section="scan"]').getAttribute('aria-pressed') === 'true'`));
    await evaluate(`${openTab("words")}`);
    assert.equal(await evaluate(`document.querySelector('[data-word="cup"] .saved-word strong')?.textContent`), "杯子");
    assert.equal(await evaluate(`document.querySelectorAll('[data-word="cup"] .word-progress .complete').length`), 2);
    await evaluate(`localStorage.setItem('words.progress', JSON.stringify([
      ['laptop', { recognize: true }], ['book', { recognize: true }], ['cup', { recognize: true, listen: true }]]))`);
    await evaluate(`document.querySelector('[data-section="scan"]').click()`);
    await send("Network.enable");
    await send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
      const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = constraints => constraints.video
        ? Promise.reject(new DOMException("Test camera denial", "NotAllowedError"))
        : getUserMedia(constraints);
    })()` });
    await evaluate("window.beforeOfflineReload = true");
    await send("Page.reload");
    assert.ok(await waitFor(`!window.beforeOfflineReload && document.querySelector('.word')?.textContent === '杯子'`, 15000), "Offline reload failed");
    await evaluate(`${openTab("quiz")}`);
    assert.match(await evaluate(`document.querySelector('.quiz-start').textContent`), /10 questions from your 3 words/);
    await evaluate(`document.querySelector('[data-action="start-lesson"]').click()`);
    assert.equal(await evaluate(`Boolean(document.querySelector('.tab-bar'))`), false, "A lesson is full screen");
    const seen = await finishLesson(evaluate, waitFor, { wrongFirst: true });
    const types = new Set(seen.map(item => item.type));
    for (const type of ["meaning", "hanzi", "tone", "match"]) assert.ok(types.has(type), `${type} missing: ${[...types]}`);
    assert.ok(seen.at(-1).retry, "The missed question should come back at the end");
    const words = new Set(await evaluate(`JSON.parse(localStorage.getItem('quiz.stats')).weak`));
    assert.equal(words.size, 1);
    const summary = await evaluate(`document.querySelector('.lesson-summary').textContent`);
    assert.match(summary, /Accuracy\s*\d+%/);
    assert.doesNotMatch(summary, /Accuracy\s*100%/);
    assert.match(summary, /Words to review/);
    await screenshot(send, "lesson-summary");
    await evaluate(`document.querySelector('[data-action="end-lesson"]').click()`);
    assert.ok(await waitFor(`/[1-9]\\d* XP/.test(document.querySelector('.stat-chips')?.textContent ?? '')`, 3000));
    assert.match(await evaluate(`document.querySelector('.review-note').textContent`), /missed last time/);
    assert.deepEqual(errors, []);
  });
});

test("lesson keyboard: number keys pick, Enter checks and continues", {
  skip: !CHROME && "Chrome not found (set CHROME_PATH)", timeout: 45000
}, async () => {
  await withPhone("cup", null, async ({ send, evaluate, waitFor, errors }) => {
    await send("Page.navigate", { url: `${baseUrl}?word=cup&quiz=meaning` });
    assert.ok(await waitFor(`window.__appStarted && !!document.querySelector('[data-section="quiz"]')`, 15000));
    await evaluate(`${openTab("quiz")}document.querySelector('[data-action="start-lesson"]').click()`);
    assert.ok(await waitFor(`document.querySelector('.lesson')?.dataset.qtype === 'meaning'`, 5000));
    const index = await evaluate(`[...document.querySelectorAll('.option')].findIndex(option => option.dataset.option === 'cup') + 1`);
    const key = async (text, code) => {
      await send("Input.dispatchKeyEvent", { type: "keyDown", key: text, code, text: text === "Enter" ? "\r" : text, windowsVirtualKeyCode: text === "Enter" ? 13 : 48 + Number(text) });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: text, code });
    };
    await evaluate(`document.activeElement?.blur()`);
    await key(String(index), `Digit${index}`);
    assert.equal(await evaluate(`document.querySelector('.option.selected')?.dataset.option`), "cup");
    await key("Enter", "Enter");
    assert.ok(await waitFor(`!!document.querySelector('.feedback-sheet.right')`, 3000));
    await key("Enter", "Enter");
    assert.ok(await waitFor(`!document.querySelector('.feedback-sheet') && !!document.querySelector('.lesson')`, 3000));
    assert.equal(await evaluate(`document.querySelector('.lesson-progress').getAttribute('aria-valuenow')`), "1");
    await evaluate(`document.querySelector('[data-action="quit-lesson"]').click()`);
    assert.ok(await evaluate(`!!document.querySelector('.quit-sheet')`), "Quitting midway asks first");
    await evaluate(`document.querySelector('[data-action="end-lesson"]').click()`);
    assert.ok(await evaluate(`!!document.querySelector('.quiz-start') && !!document.querySelector('.tab-bar')`));
    assert.deepEqual(errors, []);
  });
});

for (const [name, problem] of [
  ["a failed answer is marked wrong", "monotone"],
  ["a passing answer is marked right", null]
]) {
  test(`Quiz Say: ${name}`, {
    skip: !CHROME && "Chrome not found (set CHROME_PATH)", timeout: 45000
  }, async () => {
    const wav = join(work, `quiz-${problem ?? "pass"}.wav`);
    writeWav(wav, learnerVoice(vocabulary.laptop, { base: 180, seed: 3, problem }).samples);
    await withPhone("laptop", wav, async ({ send, evaluate, waitFor, errors }) => {
      await send("Page.navigate", { url: `${baseUrl}?word=laptop&quiz=speak` });
      assert.ok(await waitFor(`window.__appStarted`, 15000));
      await evaluate(`${openTab("quiz")}document.querySelector('[data-action="start-lesson"]').click()`);
      assert.ok(await waitFor(`!!document.querySelector('.lesson .mic')`, 10000));
      assert.equal(await evaluate(`document.querySelector('.syllable-char').textContent`), "电");
      await recordLocal(evaluate);
      assert.ok(await waitFor(`!!document.querySelector('.feedback-sheet')`, 15000));
      const percent = Number.parseInt(await evaluate(`document.querySelector('.score-ring span').textContent`), 10);
      const right = await evaluate(`Boolean(document.querySelector('.feedback-sheet.right'))`);
      assert.equal(right, percent >= 70);
      if (problem) assert.equal(right, false, "A flat voice should not pass");
      assert.match(await evaluate(`document.querySelector('.feedback-sheet').textContent`), new RegExp(`Pronunciation: ${percent}%`));
      assert.equal(await evaluate(`document.querySelectorAll('.syllable .chip').length`), 6);
      assert.equal(await evaluate(`Boolean(document.querySelector('.lesson .mic'))`), false);
      assert.deepEqual(errors, []);
    });
  });
}

test("Quiz Write: one character of the word, traced with the stroke guide", {
  skip: !CHROME && "Chrome not found (set CHROME_PATH)", timeout: 65000
}, async () => {
  await withPhone("cup", null, async ({ send, evaluate, waitFor, errors }) => {
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException("Test camera denial", "NotAllowedError");
      };
    ` });
    await send("Page.navigate", { url: `${baseUrl}?word=cup&quiz=write` });
    assert.ok(await waitFor(`document.querySelector('.camera-status')?.textContent.includes('blocked')`, 15000));
    await evaluate(`${openTab("quiz")}document.querySelector('[data-action="start-lesson"]').click()`);
    const status = `document.querySelector('#writing-status')?.textContent`;
    assert.ok(await waitFor(`${status}?.includes('Write stroke 1 of')`, 15000), "Offline stroke data did not load");
    assert.match(await evaluate(`document.querySelector('.write-prompt').textContent`), /\?/);
    assert.doesNotMatch(await evaluate(status), /\d+s$/, "No per-stroke timer in a lesson");
    assert.equal(await evaluate(`Boolean(document.querySelector('[data-action="hint"]'))`), false);
    assert.ok(await waitFor(strokeMarkersVisible, 5000), "Quiz should draw the red start dot and green end square");
    const tableGuide = await evaluate(`document.querySelector('.gesture-guide').textContent`);
    assert.match(tableGuide, /one finger/);
    assert.match(tableGuide, /green square to lift the pen automatically/);
    assert.match(tableGuide, /two fingers \(index and middle\)/);
    await evaluate(`document.querySelector('[data-action="surface-air"]').click()`);
    assert.match(await evaluate(`document.querySelector('.gesture-guide').textContent`), /Begin at the red dot.*two fingers/s);
    await evaluate(`document.querySelector('[data-action="surface-table"]').click()`);
    const total = Number((await evaluate(status)).match(/of (\d+)/)[1]);
    const char = total === strokeMedians("杯").length ? "杯" : "子";
    for (const [index, median] of strokeMedians(char).entries()) {
      assert.ok(await waitFor(`${status}?.includes('Write stroke ${index + 1} of ${total}')`, 3000), await evaluate(`document.querySelector('.lesson')?.innerText`));
      await drawStroke({ send, evaluate }, median, { synthetic: true });
    }
    assert.ok(await waitFor(`!!document.querySelector('.feedback-sheet.right')`, 3000), await evaluate(`document.querySelector('.lesson')?.innerText`));
    assert.match(await evaluate(`document.querySelector('.feedback-sheet').textContent`), /Your strokes: 100 \/ 100/);
    assert.match(await evaluate(`document.querySelector('.write-prompt').textContent`), new RegExp(char));
    await screenshot(send, "quiz-write");
    await evaluate(`document.querySelector('[data-action="continue-lesson"]').click()`);
    assert.ok(await waitFor(`!!document.querySelector('.lesson-summary') || !!document.querySelector('.lesson')`, 3000));
    assert.deepEqual(errors, []);
  });
});

test("Say and Write open inside the dictionary card, and Close folds it", {
  skip: !CHROME && "Chrome not found (set CHROME_PATH)", timeout: 45000
}, async () => {
  await withPhone("cup", null, async ({ evaluate, waitFor, errors }) => {
    await evaluate(`localStorage.setItem('words.progress', JSON.stringify([['book', { recognize: true }], ['cup', { recognize: true }]]))`);
    await evaluate(`location.reload()`);
    assert.ok(await waitFor(`window.__appStarted`, 15000));
    await evaluate(`${openTab("words")}document.querySelector('[data-word="book"] [data-skill="speak"]').click()`);
    assert.ok(await waitFor(`!!document.querySelector('[data-word="book"].expanded .mic')`, 10000));
    assert.equal(await evaluate(`document.querySelectorAll('.word-list > li').length`), 2, "The list stays on screen");
    assert.ok(await evaluate(`!!document.querySelector('.tab-bar') && !document.querySelector('[data-action="close-drill"]').closest('.drill-bar')`));
    await evaluate(`document.querySelector('[data-word="book"] [data-skill="write"]').click()`);
    assert.ok(await waitFor(`!!document.querySelector('[data-word="book"].expanded #writing-layer') && !document.querySelector('.mic')`, 10000));
    await evaluate(`document.querySelector('[data-word="book"] [data-skill="write"]').click()`);
    assert.ok(await waitFor(`!document.querySelector('.expanded')`, 3000), "Selecting the open button again closes it");
    await evaluate(`document.querySelector('[data-word="cup"] [data-skill="write"]').click()`);
    assert.ok(await waitFor(`!!document.querySelector('[data-word="cup"].expanded #writing-layer')`, 10000));
    await evaluate(`document.querySelector('[data-action="close-drill"]').click()`);
    assert.ok(await waitFor(`!document.querySelector('.expanded') && !document.querySelector('#writing-layer')`, 3000));
    assert.deepEqual(errors, []);
  });
});

async function screenshot(send, name) {
  const dir = process.env.PINPOINT_SCREENSHOTS;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  const { result: { cssContentSize: { width, height } } } = await send("Page.getLayoutMetrics");
  const { result: { data } } = await send("Page.captureScreenshot", {
    format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 }
  });
  writeFileSync(join(dir, name + ".png"), Buffer.from(data, "base64"));
}

test("Write remembers separate front and rear settings and recovers when rear is unavailable", {
  skip: !CHROME && "Chrome not found (set CHROME_PATH)", timeout: 60000
}, async () => {
  await withPhone("cup", null, async ({ send, evaluate, waitFor, errors }) => {
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
      window.cameraRequests = [];
      window.rearAvailable = true;
      navigator.mediaDevices.getUserMedia = async ({ video }) => {
        const facing = video.facingMode;
        window.cameraRequests.push(facing);
        if (facing.exact === 'environment' && !window.rearAvailable) {
          throw new DOMException('No rear camera', 'OverconstrainedError');
        }
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = 480;
        const context = canvas.getContext('2d');
        const capture = canvas.captureStream(10);
        const track = capture.getVideoTracks()[0];
        const refresh = setInterval(() => {
          if (track.readyState === 'ended') clearInterval(refresh);
          else context.fillRect(0, 0, 640, 480);
        }, 100);
        // Some browsers do not report facingMode even when an exact request succeeds.
        track.getSettings = () => facing.exact ? {} : { facingMode: 'user' };
        return capture;
      };
    })()` });
    await send("Page.reload");
    assert.ok(await waitFor(`window.cameraRequests?.length && window.__appStarted`, 15000));
    await evaluate(`${openSkill("write")}`);
    const front = `document.querySelector('[data-action="front-camera"]')`;
    const rear = `document.querySelector('[data-action="rear-camera"]')`;
    const transform = `document.querySelector('#camera-feed').style.transform`;
    assert.ok(await waitFor(`${front} && !${front}.disabled`, 25000));
    assert.equal(await evaluate(`${front}.getAttribute('aria-pressed')`), "true");
    assert.equal(await evaluate(`Boolean(${front}.closest('.camera'))`), false);
    await evaluate(`document.querySelector('[data-action="mirror"]').click()`);
    assert.equal(await evaluate(transform), "scale(-1, 1)");
    assert.ok(await waitFor(`document.querySelector('#writing-status')?.textContent.includes('Write stroke 1')`, 5000));
    await drawStroke({ send, evaluate }, strokeMedians("杯")[0], { synthetic: true });
    assert.ok(await waitFor(`document.querySelector('#writing-status')?.textContent.includes('Write stroke 2')`, 5000));
    await evaluate(`${rear}.click()`);
    assert.ok(await waitFor(`${rear}.getAttribute('aria-pressed') === 'true' && !${rear}.disabled`, 10000));
    assert.equal(await evaluate(transform), "scale(-1, -1)");
    assert.equal(await evaluate(`document.querySelector('#writing-layer').style.transform`), "");
    assert.match(await evaluate(`document.querySelector('#writing-status').textContent`), /Write stroke 2/);
    await evaluate(`window.scrollTo({ top: 0, behavior: 'instant' })`);
    assert.ok(await waitFor(strokeMarkersVisible, 5000));
    await screenshot(send, "writing-rear-camera");
    await evaluate(`document.querySelector('[data-action="rotate"]').click(); ${front}.click();`);
    assert.ok(await waitFor(`${front}.getAttribute('aria-pressed') === 'true' && !${front}.disabled`, 10000));
    assert.equal(await evaluate(transform), "scale(-1, 1)");
    await evaluate(`${rear}.click()`);
    assert.ok(await waitFor(`${rear}.getAttribute('aria-pressed') === 'true' && !${rear}.disabled`, 10000));
    assert.equal(await evaluate(transform), "scale(1, 1)");
    await evaluate(`${front}.click()`);
    assert.ok(await waitFor(`${front}.getAttribute('aria-pressed') === 'true' && !${front}.disabled`, 10000));
    await evaluate(`window.rearAvailable = false; ${rear}.click();`);
    assert.ok(await waitFor(`document.querySelector('.writing-card')?.textContent.includes('rear camera is unavailable') &&
      !${front}.disabled`, 10000));
    assert.equal(await evaluate(transform), "scale(-1, 1)");
    assert.deepEqual(await evaluate(`window.cameraRequests.slice(-2)`), [{ exact: "environment" }, { ideal: "user" }]);
    assert.deepEqual(errors, []);
  });
});

test("With the camera blocked, a new learner can choose a word and write with touch and mouse", {
  skip: !CHROME && "Chrome not found (set CHROME_PATH)", timeout: 45000
}, async () => {
  await withPhone("cup", null, async ({ send, evaluate, waitFor, errors }) => {
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException("Test camera denial", "NotAllowedError");
      };
    ` });
    await send("Page.reload");
    assert.ok(await waitFor(`document.querySelector('.camera-status')?.textContent.includes('blocked') &&
      Boolean(document.querySelector('[data-action="gallery"]'))`, 15000));
    await evaluate(`${openSkill("write")}`);
    const status = `document.querySelector('#writing-status')?.textContent`;
    assert.ok(await waitFor(`${status}?.includes('Write stroke 1')`, 10000));
    assert.match(await evaluate(`document.querySelector('.writing-card').textContent`), /touchscreen.*mouse/s);
    const [first, second] = strokeMedians("杯");
    await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
    await drawStroke({ send, evaluate }, first, { touch: true });
    assert.ok(await waitFor(`${status}?.includes('Write stroke 2')`, 3000));
    await send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 1000, deviceScaleFactor: 1, mobile: false });
    await evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
    const advanced = `${status}?.includes('Write stroke 3')`;
    await drawStroke({ send, evaluate }, second);
    if (!(await waitFor(advanced, 800)) &&
        !(await evaluate(`Boolean(document.querySelector('.writing-card .feedback.fail'))`))) {
      await drawStroke({ send, evaluate }, second);
    }
    assert.ok(await waitFor(advanced, 3000), await evaluate(`document.querySelector('.writing-card')?.innerText`));
    await evaluate(`window.scrollTo({ top: 0, behavior: 'instant' })`);
    assert.ok(await waitFor(strokeMarkersVisible, 5000));
    await screenshot(send, "writing-without-camera");
    assert.deepEqual(errors, []);
  });
});

test("Write stays usable when the camera opens but the hand model fails", {
  skip: !CHROME && "Chrome not found (set CHROME_PATH)", timeout: 65000
}, async () => {
  await withPhone("cup", null, async ({ send, evaluate, waitFor, errors }) => {
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `
      window.handModelBlocked = false;
      const camera = document.createElement('canvas');
      camera.width = 640;
      camera.height = 480;
      const context = camera.getContext('2d');
      setInterval(() => context.fillRect(0, 0, 640, 480), 100);
      navigator.mediaDevices.getUserMedia = async () => camera.captureStream(10);
      const fetchResource = window.fetch.bind(window);
      window.fetch = (resource, options) => {
        if (String(resource).includes('hand_landmarker.task')) {
          window.handModelBlocked = true;
          return Promise.resolve(new Response(null, { status: 404 }));
        }
        return fetchResource(resource, options);
      };
    ` });
    await send("Page.reload");
    assert.ok(await waitFor(`window.handModelBlocked === true`, 20000));
    await evaluate(`${openSkill("write")}`);
    assert.ok(await waitFor(`document.querySelector('.writing-card')?.textContent.includes('Hand tracking is unavailable')`, 25000));
    assert.ok(await waitFor(strokeMarkersVisible, 5000), await evaluate(`document.querySelector('.writing-card')?.innerText`));
    await drawStroke({ send, evaluate }, strokeMedians("杯")[0], { synthetic: true });
    assert.ok(await waitFor(`document.querySelector('#writing-status')?.textContent.includes('Write stroke 2')`, 5000));
    assert.deepEqual(errors, []);
  });
});

test("Practice fills a timed-out stroke and gives the next stroke a fresh countdown", {
  skip: !CHROME && "Chrome not found (set CHROME_PATH)", timeout: 45000
}, async () => {
  await withPhone("cup", null, async ({ evaluate, waitFor, errors }) => {
    await evaluate(`${openSkill("write")}`);
    const status = `document.querySelector('#writing-status')?.textContent`;
    // Rounding fractional clock values up can briefly show 31s on reset.
    const freshCountdown = /\b3[01]s$/;
    assert.ok(await waitFor(`${status}?.startsWith('Write stroke 1 of 8 ·') && ${freshCountdown}.test(${status})`, 10000));
    await evaluate(`window.strokeNow = performance.now.bind(performance);
      window.strokeOffset = 29_000;
      performance.now = () => window.strokeNow() + window.strokeOffset;`);
    assert.ok(await waitFor(`/Write stroke 1 of 8.*1s$/.test(${status})`, 2000));
    for (let stroke = 2; stroke <= 8; stroke++) {
      await evaluate(`window.strokeOffset = ${(stroke - 1) * 31000}`);
      assert.ok(await waitFor(`${status}?.includes('Write stroke ${stroke} of 8')`, 2000));
      assert.match(await evaluate(status), freshCountdown);
      assert.match(await evaluate(`document.querySelector('.writing-card [role="status"]').textContent`), /was filled in/);
    }
    await evaluate(`window.strokeOffset = 8 * 31000`);
    assert.ok(await waitFor(`${status}?.includes('All 8 strokes')`, 2000));
    assert.match(await evaluate(`document.querySelector('.writing-card [role="status"]').textContent`), /8 strokes were filled in/);
    await evaluate(`document.querySelector('[data-action="next-char"]').click()`);
    assert.ok(await waitFor(`${status}?.startsWith('Write stroke 1 of ') && ${freshCountdown}.test(${status})`, 5000));
    await evaluate(`document.querySelector('[data-section="scan"]').click(); window.strokeOffset += 31000;`);
    assert.equal(await evaluate(`Boolean(document.querySelector('#writing-status'))`), false);
    assert.deepEqual(errors, []);
  });
});

test("blank camera shows a recoverable recognition failure", {
  skip: !CHROME && "Chrome not found (set CHROME_PATH)", timeout: 65000
}, async () => {
  await withPhone("", null, async ({ send, evaluate, waitFor, errors }) => {
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
      const camera = document.createElement("canvas");
      camera.width = 640;
      camera.height = 480;
      const context = camera.getContext("2d");
      setInterval(() => context.fillRect(0, 0, 640, 480), 100);
      navigator.mediaDevices.getUserMedia = async () => camera.captureStream(10);
    })()` });
    await send("Page.reload");
    const failed = `document.querySelector('.card [role="status"], .card[role="status"]')?.textContent.includes('No word detected')`;
    assert.ok(await waitFor(failed, 30000));
    assert.equal(await evaluate(`Boolean(document.querySelector('.camera-status'))`), false);
    await screenshot(send, "recognition-failure");
    await evaluate(`document.querySelector('.card summary').click()`);
    assert.match(await evaluate(`document.querySelector('.card details[open]').textContent`), /banana/);
    await evaluate(`document.querySelector('[data-action="reset"]').click()`);
    assert.ok(!(await evaluate(failed)), "Scan Again did not clear the failure");
    assert.ok(await waitFor(failed, 20000), "The next scan did not time out");
    assert.deepEqual(errors, []);
  });
});

test("browser speech requires opt-in and can be revoked during recording", {
  skip: !CHROME && "Chrome not found (set CHROME_PATH)", timeout: 65000
}, async () => {
  await withPhone("cup", null, async ({ send, evaluate, waitFor, errors }) => {
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `
      localStorage.setItem("speech.browser", "true");
      window.starts = 0;
      window.aborts = 0;
      window.audioRequests = 0;
      const getMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = constraints => {
        if (constraints.audio) window.audioRequests++;
        return getMedia(constraints);
      };
      window.SpeechRecognition = class {
        start() { window.starts++; }
        abort() { window.aborts++; this.onend?.(); }
      };
    ` });
    await send("Page.reload");
    assert.ok(await waitFor(`typeof window.starts === 'number' && window.__appStarted`, 15000));
    await evaluate(`${openSkill("speak")}`);
    assert.ok(await waitFor(`!!document.querySelector('.mic')`, 10000));
    await evaluate(`document.querySelector('.mic').click()`);
    assert.match(await evaluate(`document.querySelector('.speech-consent').textContent`), /external speech service/);
    assert.equal(await evaluate("window.audioRequests"), 0);
    assert.equal(await evaluate("window.starts"), 0);
    await screenshot(send, "speech-privacy-consent");
    await evaluate(`document.querySelector('[data-action="speech-local"]').click()`);
    assert.ok(await waitFor(`!!document.querySelector('.mic.recording')`, 10000));
    assert.equal(await evaluate("window.audioRequests"), 1);
    assert.equal(await evaluate("window.starts"), 0);
    await evaluate(`document.querySelector('[data-section="scan"]').click();
      ${openSkill("speak")}`);
    await evaluate(`document.querySelector('.mic').click();
      document.querySelector('[data-action="speech-online"]').click();`);
    assert.ok(await waitFor("window.starts === 1", 10000));
    await evaluate(`document.querySelector('[data-action="stop-online-speech"]').click()`);
    assert.equal(await evaluate("window.aborts"), 1);
    await evaluate(`document.querySelector('.mic').click()`);
    assert.ok(await evaluate(`Boolean(document.querySelector('[data-action="speech-local"]'))`));
    assert.equal(await evaluate("window.audioRequests"), 2);
    assert.equal(await evaluate("window.starts"), 1);
    assert.deepEqual(errors, []);
  });
});

function scenario(name, key, options, check) {
  test(name, { skip: !CHROME && "Chrome not found (set CHROME_PATH)", timeout: 90000 }, async () => {
    const wav = join(work, `${name.replace(/\W+/g, "-")}.wav`);
    writeWav(wav, learnerVoice(vocabulary[key], options).samples);
    const screen = await speakTry(key, wav);
    assert.deepEqual(screen.errors, [], "page errors");
    assert.ok(screen.done, "no result appeared");
    check(screen);
  });
}

scenario("a good voice gets a score and no tone or voice advice", "laptop", { base: 180, seed: 3 }, screen => {
  assert.match(screen.percent, /^\d+%$/);
  assert.equal(screen.chips, 6, "three marks on each of the two syllables");
  assert.ok(screen.report.some(item => item.startsWith("✓ Pitch range")), JSON.stringify(screen.report));
  assert.deepEqual(screen.advice.filter(text => /tone|pitch|quiet|loud|noise|syllables a second/i.test(text)), []);
});

scenario("a wrong tone is pointed out with how to fix it", "laptop", { base: 180, seed: 3, problem: "wrong-tone", syllable: 0 }, screen => {
  assert.ok(screen.advice.some(text => text.startsWith("电 diàn") && /tone 4 drops sharply/.test(text)), JSON.stringify(screen.advice));
});

scenario("a flat voice is told to widen its pitch range", "laptop", { base: 180, seed: 3, problem: "monotone" }, screen => {
  assert.ok(screen.report.some(item => item.startsWith("! Pitch range")), JSON.stringify(screen.report));
  assert.ok(screen.advice.some(text => /Your pitch only moved/.test(text)), JSON.stringify(screen.advice));
});

scenario("a voice that is too quiet is told to speak up", "laptop", { base: 180, seed: 3, problem: "too-quiet" }, screen => {
  const said = [...screen.advice, screen.message ?? ""].join(" ");
  assert.match(said, /quiet|didn't hear anything/i);
});

# AI Chinese Learning

[**Live demo**](https://bill-yeung.github.io/AI-Chinese-Learning/) · [Try the word for cup without a camera](https://bill-yeung.github.io/AI-Chinese-Learning/?word=cup)

Developed by a team of two.

Point your camera at an everyday object, see its Chinese word, listen to it, say it and get each syllable checked, then write it with your finger. The camera follows your fingertip and checks each stroke as you write it.

The app targets desktop and laptop browsers on Windows and macOS. Everything runs in the browser, with no server-side code or account. Camera images stay on the device. See [Pronunciation check](#4-pronunciation-check-pronunciationjs-speechjs) for the optional browser speech service.

## How to use it

The current word stays with the scan until a word is found. A bar along the bottom switches between **Words**, **Scan**, and **Quiz**. Scan is the screen that opens first.

1. **Allow the camera.** Use the built-in webcam or an external camera. On Scan, select **Switch** to change the camera view, or **Upload** to check a photo from your gallery.
2. **Scan.** Show an object such as a cup, a phone, or a computer mouse. The camera fills the screen. **Upload** checks a photo from your gallery on this device and shows that photo in the camera until you scan again. When a word is recognised, a card appears on the camera with the character, pinyin, English meaning, and buttons to listen, say, or write. If nothing is recognised, the card says **No word detected**. Select **Scan again**, **Upload photo**, or open **View Supported Objects**.
3. **Words.** This is the dictionary of saved words. Each card has 🔊 listen, 🎤 say, and ✍️ write. 🔊 plays the word where you are. 🎤 and ✍️ open the practice inside that card, so the rest of the list stays in view; select the same button again, or **Close**, to fold it. The squares show Find, Listen, Say, and Write. **Quiz me** starts a lesson.
4. **Listen.** On a word card, select 🔊 and play the Mandarin pronunciation.
5. **Speak.** Select 🎤, then **Start recording**. If the browser supports speech recognition, choose **No, use local tones** or **Yes, allow online recognition** before the microphone starts. Then say the word and pause.
6. **Write.** Select ✍️ and trace the strokes in order. Each guided stroke has a 30-second countdown; if it ends, the app fills in that stroke and advances. Select **Next character** when the current character is complete.

### Quiz (lessons)

The **Quiz** tab runs short lessons in the style of Duolingo. A lesson has 10 questions drawn from **all** saved words. Words you missed last time come first, then words with practice steps left. Wrong answer choices come from the whole vocabulary, so a lesson works even with one saved word. The question kinds go from recognising a word to producing it:

| Question | You see | You do |
|---|---|---|
| Meaning | 杯子 bēizi, with 🔊 | Pick the English meaning |
| Character | “cup” | Pick 杯子 from four characters of the same length |
| Listening | The word is played | Pick the characters you heard |
| Tones | 杯子 and “cup” | Pick bēizi from béizi, bèizi, běizi |
| Matching | Four characters and four meanings | Tap the pairs |
| Build | “cup” and bēizi | Tap character tiles in order (two-character words and longer) |
| Say | 杯子 bēizi | Record it; 70% or more on the pronunciation check is right |
| Write | 电 _ with a gap | Trace the missing character with the stroke guide; at most three wrong tries is right |

- Select an answer, then **Check**. A sheet slides up: green with the word and 🔊, or red with the correct answer. **Continue** goes on.
- A wrong Meaning, Character, Listening, Tones or Build answer comes back at the end as **Mistake review**, and the progress bar only moves when it is right. Say and Write count once and the lesson moves on.
- **Can’t speak now** and **Can’t write now** skip that question with no penalty and leave that kind out of the rest of the lesson. The Quiz screen also has switches for speaking and writing questions.
- There is no countdown. The combo counter 🔥 counts right answers in a row.
- Keyboard: 1–4 pick an answer or a tile, Enter checks and continues, Backspace removes the last tile, Escape asks before quitting.
- **XP:** 10 for a right first answer, 5 for a right Mistake review, and 10 more for a lesson with no mistakes. The summary shows XP, accuracy (first answers), best run, time, and the words to review.
- **Streak:** days in a row with a finished lesson. The streak and total XP sit at the top of the app.
- Right Listening, Say and Write answers fill in those squares in the dictionary.
- Add `?quiz=speak` (or any comma-separated list of `meaning,hanzi,listen,tone,match,build,speak,write`) to the address to try only those kinds, for demos and tests.

The separate Progress tab was removed: its four counts repeated the dictionary’s squares and gave no next step. The dictionary header now says how many words are fully practised, and streak, XP and words to review live with the lessons.

Word progress, XP and the streak are stored in the current browser.

### Pronunciation check

Each syllable is shown as a card with three chips:

| Chip | Example for 杯 bēi | Checked by |
|---|---|---|
| Start sound (initial) | `b ✓` | speech recognition |
| Vowel part (final) | `ei ✓` | speech recognition |
| Tone | `ˉ1 ✗` | pitch analysis on the device |

Green ✓ is right, red ✗ is wrong and grey – was not checked. The percentage is the share of *checked* parts that were right. Besides each syllable's three parts, the voice as a whole (pace, volume and pitch range) counts as one more part. The card says which parts were checked, so a missing check never counts as a mistake or as a pass. 70% or more marks the Speak step as done.

Under the score:

- **A voice report** shows what was measured, next to what native speakers do, for example `✓ Pitch range 6.2 st` · `✓ Speed 4.1 syll/s` · `✓ Volume OK`.
- **"How to change your voice"** lists at most three tips, most important first. Problems that stop the check from working come first (too quiet, too loud, noise, missing syllables, too fast), then pitch and tones, then single sounds. The rest can be opened with "more". Each tip says what was measured and what to do instead:
  - *杯 bēi: tone 1 stays high and level, but your pitch fell 5.0 semitones. Hold it steady at the top of your voice, like singing one long note.*
  - *电 diàn: tone 4 drops sharply from high to low, like a firm “No!”, but your pitch stayed flat. Start high and fall about 3 semitones.*
  - *Your pitch only moved 0.8 semitones across the word; native speakers use about 7. Make high tones higher and low tones lower — exaggerate at first.*
  - *书 shū: the start sounded like “s”, not “sh” — curl the tongue tip back for sh.*
  - *You spoke at about 14 syllables a second. Slow down to about 4, so every tone has time to rise or fall.*

### Writing on the table (default)

Point an external webcam down at a table and rest your hand on the table.

| Do this | What happens |
|---|---|
| Point with one finger, your index | The cursor follows your fingertip |
| Hold your fingertip on the red dot | The ring fills and the grid status changes to **Pen down** |
| Follow the blue stroke to the green square | The pen lifts automatically and the stroke is checked |
| Hold up two fingers, index and middle, in a V | The pen lifts manually |

The toolbar above the writing grid lets you choose **Front camera** or **Rear camera**. The front camera keeps your existing view settings. The rear camera rotates the writing preview by 180° by default, so you can turn the phone around over the paper and keep the screen in view. Use **Rotate 180°** or **Mirror** if your setup needs a different orientation. The app remembers the rear writing adjustments separately. If the browser cannot select a rear camera, the app reopens an available camera and shows a message. The grid stays upright and you can still draw with a mouse or touch.

### Writing in the air

Choose **Air** under the character. Point with one finger (index) and trace from the red dot to the green square. Hold up two fingers (index and middle) in a V to lift the pen and finish the stroke. The grid shows **Pen up** and **Pen down** so you can see when drawing is active.

### Writing with touch or a mouse

The writing grid works when the camera is blocked or unavailable, or when hand tracking fails. Scan an object or upload a photo first, open **Words**, and select ✍️. Drag from the red dot to the green square with one finger on a touchscreen or with a mouse on a computer. Lift your finger or release the mouse button to finish the stroke.

### Quiz

**Quiz me** is on the dictionary and the **Quiz** tab. Guided writing outside a quiz is described in [Stroke-by-stroke checking](#3-stroke-by-stroke-checking-writingjs).

## How it works

```
microphone ─┬─► pitch tracking (YIN) ─► tone per syllable ──────┐
            └─► Web Speech recognition ─► text ─► pinyin ───────┴─► pronunciation score

camera ─┬─► YOLO11n (ONNX Runtime Web) ─► object label ─► vocabulary.js ─► word card
        │
        └─► MediaPipe Hand Landmarker ─► fingertip + hand pose ─► pen down / up
                                                                       │
                     stroke data (hanzi-writer-data) ─► stroke checker ◄┘
```

### 1. Object recognition (`yolo.js`, `vocabulary.js`)

At most every 300 ms a frame is letterboxed to 640×640 and run through **YOLO11n**, a small object detection model trained on the 80 COCO object classes. It runs in the browser with **ONNX Runtime Web** (WebAssembly). Detections above 45% confidence are filtered with non-maximum suppression, and the best label is looked up in `vocabulary.js`, which maps 79 COCO labels to Chinese words. "person" is left out on purpose: you are almost always in view, so 人 would keep replacing the object you are holding up.

### 2. Hand tracking (`app.js`, `writing.js`)

**MediaPipe Hand Landmarker** finds 21 points on your hand, 10 times per second while scanning (only the pinch-to-click cursor needs it then) and 40 times per second while writing. From those points the app works out:

- **The fingertip position**, smoothed with a **One Euro filter**. It smooths heavily when the finger moves slowly, which removes jitter, and lightly when it moves fast, so the cursor doesn't lag.
- **The hand pose**: how far each fingertip is from the wrist compared with its middle joint, which tells a straight finger from a curled one. This works however the hand is rotated and however far it is from the camera.

The pen does not react to a single frame. A pose that is misread for a frame or two, or the hand dropping out of view for a moment, only lifts the pen if it lasts 300 ms.

### 3. Stroke-by-stroke checking (`writing.js`)

Stroke order and shapes come from **[hanzi-writer-data](https://github.com/chanind/hanzi-writer-data)** (based on Make Me a Hanzi). The build bundles data for the app’s 79 object words. Each stroke has a *median*, the centre line of the brush stroke.

When the pen lifts, the stroke is compared with the stroke that should come next:

1. **Length**: it must be roughly as long as the expected stroke (with more slack for dots).
2. **Shape and direction**: both strokes are resampled to 16 points, centred and scaled to the same length, then compared point by point. If the stroke only matches when reversed, it was drawn the wrong way.
3. **Position**: the stroke's centre must be close to where the expected stroke is. Air-writing drifts, so the app learns how far your earlier strokes were shifted and expects the next one to shift the same way.
4. **Order**: if the stroke matches a *later* stroke better, you are told to write the right one first.

A correct stroke snaps to the real brush shape. A wrong one flashes red with a reason: wrong way, wrong order, wrong place (with which way to move it) or wrong shape. Outside a quiz, each guided stroke has 30 seconds. If time runs out, the app fills in that stroke and moves on. After two misses the stroke's animation plays as a hint (not in a quiz), and after three the stroke is also filled in. Your score starts at 100 and loses 10 points for each wrong try or timed-out stroke, down to 40.

Because each stroke is checked on its own, one mistake can't throw off the rest of the character, and you always know which stroke to fix.

### 4. Pronunciation check (`pronunciation.js`, `speech.js`)

One tap records one try. Recording stops by itself after 0.8 s of silence (or after 4 s).

- **Tones, on the device.** The recording is cut down to 16 kHz and its pitch is measured every 10 ms with the **YIN** algorithm. The voiced parts are split into as many syllables as the word has characters: voiceless consonants (b, z, x…) leave gaps, and where syllables run together (sān-míng) the longest part is cut at its quietest point. Each syllable's pitch is turned into semitones relative to your own middle pitch, so it works for low and high voices. Quiet edges (consonants such as n, m, l and the glide into the next syllable) are left out, because their pitch belongs to the transition.
- **Is the tone right?** Two checks, either of which can pass a syllable:
  - A clear **textbook shape** is always right: level and high (1), a clear rise (2), a dip (3), or a big fall from high (4). This includes the full dipping-rising third tone that textbooks teach for the end of a word.
  - Otherwise a **tiny model per tone** (`tone-model.js`, under 3 kB) decides. It is a logistic model on 13 numbers that describe the pitch shape, with a separate model for one-syllable words. It was trained on native voices and on the same voices with wrong tones put in (see [Testing](#testing-with-simulated-learners)). It is forgiving on purpose, because in real words tones blend into their neighbours: 95% of native syllables pass.

  Neutral tones (the 子 in 杯子) are not checked. A third tone before another third tone may be said as a second tone (雨伞 yǔsǎn), and the advice says so.
- **Advice is about the measured shape** ("your pitch fell 0.4 semitones") rather than a guess at which tone was meant, because naming the tone is the least reliable part.
- **Voice checks** come from the same recording: loudness, clipping, background noise, speed (syllables a second), pitch range across the word, and whether every syllable could be found. The limits sit outside what native speakers do on the test recordings. Automatic gain control is turned off for the recording, because it pushed normal voices into distortion in testing and it would hide how loud the learner really is.
- **Sounds, with the browser's speech recogniser** (Web Speech API, `zh-CN`). What it heard is turned back into pinyin with **pinyin-pro** and lined up with the target syllables using edit distance, so a dropped or extra character doesn't shift every later syllable. Initials and finals are compared separately. The recogniser is never used for tones: it snaps what it hears to real words, so a wrong tone often comes back as the right word.

The pitch analysis runs once, after recording, in a few tens of milliseconds. pinyin-pro's dictionary (about 145 kB gzipped) only loads the first time Speak is opened.

### Testing with simulated learners

There are three levels of tests:

| Command | What it does |
|---|---|
| `npm test` | 165 unit and contract tests, fast and offline. `tests/quiz.test.js` checks that every word gets four distinct answer choices for each question kind, that tone choices change only tones, and that lessons use every saved word and start with weak ones. A seeded generator (`tests/learner-voice.js`) builds voice-like audio for 9 words at a low (120 Hz) and a high (220 Hz) voice, with one learner problem at a time. Every problem must lower the score and produce the advice that fixes it, and a good voice must get 100% and no advice. Also covers every vocabulary word's pinyin, alignment, sound tips and advice wording. |
| `npm run test:e2e` | Real headless Chrome at phone size, testing the production build. Covers a full offline lesson (mixed questions, mistake review, summary, XP), keyboard answers, quiz Say and Write, Say and Write inside a dictionary card, scan failure, speech consent, offline writing, and pronunciation with simulated learner audio. Needs Google Chrome (or `CHROME_PATH`). |
| `npm run simulate` | Accuracy on **real Mandarin voices**. Needs recordings made by `tools/fake_learner_voices.py` (see the top of that file). Prints the table below. |

`tools/fake_learner_voices.py` has every vocabulary word read by four Mandarin neural voices (two female, two male, edge-tts). It then fakes learner problems on those real recordings with Praat (parselmouth):

- pitch changes use PSOLA resynthesis, so it is still the same voice: one syllable said with each wrong tone, a monotone voice, or a pitch range squeezed to 30%;
- speech squeezed to 45% of its length, very quiet, noisy (3 dB SNR), clipped, or missing its last syllable;
- one syllable re-pitched to its own textbook shape, which should pass.

Sound mistakes are faked by changing the recogniser's text, for example to 苏 for 书 (sh → s).

The tone model is trained only on a separate list of about 240 common words (`tools/training-words.txt`, `npm run train-tones`). The table below is therefore measured on the app's own 79 words, which the model never saw.

| Learner problem (4 voices × 79 words) | Tries | Average score | Gets the right advice |
|---|---:|---:|---:|
| None (native speaker) | 315 | 97% | 80% get no advice at all |
| Textbook tone (should pass) | 315 | 97% | 95% pass |
| Wrong tone, all 12 mix-ups | 937 | 89% | 53% |
| — tone 4 said as 1 / 2 / 3 | 108 | | 83% / 86% / 72% |
| — tone 1 said as 2 / 3 / 4 | 333 | | 46% / 68% / 50% |
| — tone 3 said as 1 / 2 / 4 | 226 | | 59% / 67% / 15% |
| — tone 2 said as 1 / 3 / 4 | 270 | | 44% / 6% / 82% |
| Flat, monotone voice | 315 | 81% | 73% |
| Pitch range squeezed to 30% | 315 | 91% | 54% |
| Too fast (45% of normal length) | 315 | 92% | 41% |
| Too quiet | 315 | 83% | 100% |
| Noisy room | 315 | 82% | 94% |
| Too loud (clipping) | 315 | 83% | 98% |
| Missing syllable | 259 | 53% | 100% |
| Missing syllable, no speech recogniser | 259 | 30% | 56% |
| Sound mix-ups (zh/z, ch/c, sh/s, n/l, r/l, b/p, d/t, g/k, j/q, f/h, -ng/-n) | 810 | 78% | 100% |

How to read it:

- **Sounds, volume, noise and missing syllables** are caught almost every time.
- **Tones are harder.** In fast native speech a second tone often dips low and a third tone is often just low, so "tone 2 said as 3" and "tone 3 said as 4" look like native speech and are rarely flagged. The check is tuned so that native speakers are rarely told they are wrong (20% of native tries get any advice). A falsely flagged tone would teach the wrong thing.
- **Too fast** is caught mostly by speed and missing syllables. Some fast tries are only as fast as the quickest native voices, so they are left alone.

Phones usually reduce noise before the app hears it, so the noise check mainly catches very noisy rooms.

**Privacy:** the app asks before each recording when browser speech recognition is available. **No** checks pitch and tones on the device. **Yes** lets the browser use its speech recognition service to check start sounds and vowels. The browser may send the recording audio to an external service during that attempt. Select **Stop online recognition** to cancel the active attempt. Your choice does not carry over to the next recording. Browsers without speech recognition start with local checks.

### 5. Desktop recognition performance

| What | Before | Now |
|---|---|---|
| YOLO input | 320×320 | 640×640 to retain detail on smaller objects |
| YOLO rate | throttled by a mobile CPU budget | starts at most once every 300 ms, with one inference at a time |
| ONNX Runtime threads | default | 1 |
| Hand tracking while scanning | every 40 ms | every 100 ms (every 25 ms while writing, unchanged) |
| Camera | 1280×720 | 640×480 |
| Detection boxes | redrawn every frame | redrawn only when new detections arrive |
| Background tab / Speak screen | camera models kept running | camera loop stops |
| Pronunciation | — | no extra model: pitch maths after recording, plus the browser's recogniser |
| Repeat visits | models downloaded again | the production service worker (`sw.js`) caches the app, models, runtimes and vocabulary stroke data |

The confidence threshold is 45%, and a new object must win three detections in a row before the word changes. A scan without a match times out after 15 seconds, giving slower devices time to confirm a label.

## Run it locally

### 1. Install Node.js

You need [Node.js](https://nodejs.org/) **22 or newer** (the tests use Node's built-in test runner). Check the installed version:

```bash
node --version
npm --version
```

If `node --version` prints a lower number, install the current LTS release from [nodejs.org](https://nodejs.org/) and reopen the terminal.

### 2. Get the code and install the packages

```bash
git clone https://github.com/Bill-Yeung/AI-Chinese-Learning.git
cd AI-Chinese-Learning
npm install
```

`npm ci` also works and installs the exact versions from `package-lock.json`.

### 3. Start the app

```bash
npm run dev
```

Vite prints two addresses. Open the **Local** one on this computer:

```text
Local:   https://localhost:5173/
Network: https://192.168.1.23:5173/
```

The first visit shows a certificate warning because the local server uses a self-signed certificate. Choose **Advanced → Proceed** (Chrome/Edge) for your local development server, then allow the camera and microphone when the browser asks. You can also use the localhost HTTP command below.

The very first `npm run dev` can take a minute or two while Vite pre-bundles the large ONNX Runtime and MediaPipe packages. Later starts are much faster.

### Why HTTPS (and when you can skip it)

Browsers only allow the camera and microphone in a **secure context**. A page is secure when it is served over HTTPS, or when it is opened on `localhost`/`127.0.0.1`:

| Address you open | Secure context | Camera/microphone |
|---|---|---|
| `https://localhost:5173` | yes | works (accept the certificate once) |
| `http://localhost:5173` | yes, localhost is special | works |
| `https://192.168.1.23:5173` | yes | works (accept the certificate once) |
| `http://192.168.1.23:5173` | **no** | **blocked** by the browser |
| `file:///.../dist/index.html` | **no** | **blocked** by the browser |

So there are two local modes:

- **Laptop only, no certificate warning:** `npm run dev:http`, then open `http://localhost:5173`. The camera works because the address is `localhost`. This mode listens on this computer only; it does not print a Network address.
- **Desktop HTTPS:** use `npm run dev` and open the **Local** HTTPS address. Use the **Network** HTTPS address if testing from a second computer on the same network.

### Local commands

| Command | What it does |
|---|---|
| `npm run dev` | HTTPS dev server on port 5173 |
| `npm run dev:http` | HTTP dev server for `http://localhost:5173` (no certificate warning) |
| `npm run build` | Production build in `dist/` |
| `npm run preview` | HTTPS preview of the production build |
| `npm run preview:http` | HTTP preview of `dist/` for a quick laptop-only check |
| `npm test` | 165 unit and simulated-learner tests, offline |
| `npm run test:e2e` | Lessons, scanning, privacy consent, writing and pronunciation in headless Chrome (needs Chrome or `CHROME_PATH`) |
| `npm run simulate` | Real-voice accuracy report (see `tools/fake_learner_voices.py`) |

To test the production build exactly as GitHub Pages serves it:

```bash
npm run build
npm run preview
```

Open the printed **Local** or **Network** HTTPS address. Do **not** double-click `dist/index.html`: `file://` is not a secure context, so the camera is blocked and module scripts may not load.

Add `?word=cup` (any key from `vocabulary.js`) to the address to start with that word already recognised, for example to demo Speak and Write without the object. The parameter is kept across reloads.

### Troubleshooting

| Symptom | What to do |
|---|---|
| Blank page | Hard-reload (`Ctrl+Shift+R`, or `Cmd+Shift+R` on macOS). The page now shows a **Reload** button after a failed load instead of staying blank. If you just deployed, wait about a minute for GitHub Pages. |
| Still seeing an older version after deploying | Close all tabs open to the app, then reopen the site while online so the updated service worker can take over. Online visits revalidate the page, and offline visits use the installed copy. |
| “Your connection is not private” | Expected for the local self-signed certificate. Choose **Advanced → Proceed**; do not type passwords into the warning page. |
| Camera prompt never appears | Check that the address is `https://…` or `http://localhost…`, not a LAN `http://` address. Check the browser's camera permission for the site. Close other apps that may be using the camera. |
| “Camera access was blocked” | Allow the camera for the site in the browser and operating system, then press **Try camera again**. |
| Port already in use | Stop the other server, or run `npm run dev -- --port 5174` and use the printed address. |
| `npm install` errors | Confirm Node.js 22+, delete `node_modules`, then run `npm install` again. |

## Limitations

- Object recognition only knows the 80 COCO object classes, minus "person".
- The tone check catches about half of wrong tones overall. It catches most clear ones, like a level tone said instead of tone 4, but misses tone mix-ups that also happen in fast native speech. It was tested on neural voices with faked errors, not on real learners.
- Without speech recognition, a missing syllable is only found at a fluent pace. When speaking slowly, one long syllable looks just like two that ran together.
- Initials and finals depend on the browser's speech recogniser, which usually needs an internet connection and may guess a real word for an unclear sound. On some Android phones it can't share the microphone with the recording; then only tones are checked, and the card says so.
- The production app needs a connection on the first visit while the offline cache installs. Listen depends on the browser’s available Mandarin voices, and optional browser speech recognition may require an internet connection.
- Hand tracking works best with good lighting and a plain background behind your hand.

## Credits

- [Ultralytics YOLO11](https://github.com/ultralytics/ultralytics) for object detection
- [MediaPipe Hand Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker) for hand tracking
- [ONNX Runtime Web](https://onnxruntime.ai/) for running YOLO in the browser
- [pinyin-pro](https://github.com/zh-lx/pinyin-pro) for turning recognised Chinese text into pinyin
- [Make Me a Hanzi](https://github.com/skishore/makemeahanzi) and [hanzi-writer-data](https://github.com/chanind/hanzi-writer-data) for stroke data

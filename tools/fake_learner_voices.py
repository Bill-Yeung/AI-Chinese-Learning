"""Makes learner-like recordings for testing the pronunciation check.

Every vocabulary word is read by a few Mandarin neural voices (edge-tts), and
then common learner problems are faked on those real recordings with Praat
(through parselmouth): pitch changes use Praat's PSOLA resynthesis, so the
voice still sounds like the same speaker.

    python -m venv .venv
    .venv/Scripts/pip install edge-tts soundfile numpy praat-parselmouth
    node tools/export-vocabulary.mjs > .cache/words.json
    .venv/Scripts/python tools/fake_learner_voices.py
    node tools/export-vocabulary.mjs --training > .cache/training-words.json
    .venv/Scripts/python tools/fake_learner_voices.py training

Writes .cache/voices/ (the app's vocabulary, read by `npm run simulate`) or
.cache/training/ (training words, read by `npm run train-tones`): mono
float32 .f32 files and a manifest.json. The recordings are not committed.
"""

import asyncio
import json
import os
import random
import sys

import edge_tts
import numpy as np
import parselmouth
import soundfile
from parselmouth.praat import call

ROOT = os.path.join(os.path.dirname(__file__), "..")
CACHE = os.path.join(ROOT, ".cache")
TRAINING = len(sys.argv) > 1 and sys.argv[1] == "training"
OUT = os.path.join(CACHE, "training" if TRAINING else "voices")
WORDS = os.path.join(CACHE, "training-words.json" if TRAINING else "words.json")
VOICES = ["zh-CN-XiaoxiaoNeural", "zh-CN-YunxiNeural", "zh-CN-XiaoyiNeural", "zh-CN-YunjianNeural"]
RATE = 24000

# Tone shapes in semitones around the speaker's middle pitch (Chao tone
# letters 55, 35, 214 / 21, 51), used when faking a wrong tone.
TONE_SHAPES = {
    1: lambda t: 3.0,
    2: lambda t: -1.5 + 5.0 * t,
    3: lambda t: -3.0 - 3.0 * np.sin(np.pi * min(t * 1.3, 1.0)),
    4: lambda t: 4.0 - 8.0 * t,
    # Full third tone (214), as taught for the end of a word.
    "3-final": lambda t: -2.0 - 4.0 * t / 0.55 if t < 0.55 else -6.0 + 7.0 * (t - 0.55) / 0.45,
}


def synthesize(words):
    os.makedirs(OUT, exist_ok=True)

    async def run():
        for voice in VOICES:
            for key, word in words.items():
                mp3 = os.path.join(OUT, f"{voice}__{key}.mp3")
                if not os.path.exists(mp3):
                    await edge_tts.Communicate(word["hanzi"], voice).save(mp3)

    asyncio.run(run())


def frames(samples):
    """Pitch (Hz, 0 = unvoiced) and loudness every 10 ms."""
    sound = parselmouth.Sound(samples, RATE)
    pitch = sound.to_pitch(time_step=0.01, pitch_floor=70, pitch_ceiling=500)
    f0 = pitch.selected_array["frequency"]
    times = pitch.xs()
    hop = int(RATE * 0.01)
    rms = np.array([np.sqrt(np.mean(samples[max(0, int(t * RATE) - hop):int(t * RATE) + hop] ** 2) + 1e-12) for t in times])
    return times, f0, rms


def syllable_runs(samples, count):
    """Voiced stretches split into `count` syllables, as (start, end) seconds."""
    times, f0, rms = frames(samples)
    voiced = (f0 > 0) & (rms > rms.max() * 0.08)
    runs, start, gap = [], None, 0
    for i, on in enumerate(voiced):
        if on:
            start = i if start is None else start
            gap = 0
        elif start is not None:
            gap += 1
            if gap > 2:
                runs.append([start, i - gap + 1])
                start, gap = None, 0
    if start is not None:
        runs.append([start, len(voiced) - gap])
    runs = [r for r in runs if r[1] - r[0] >= 4]
    while len(runs) > count:
        gaps = [runs[i][0] - runs[i - 1][1] for i in range(1, len(runs))]
        k = int(np.argmin(gaps)) + 1
        runs[k - 1:k + 1] = [[runs[k - 1][0], runs[k][1]]]
    while 0 < len(runs) < count:
        k = max(range(len(runs)), key=lambda i: runs[i][1] - runs[i][0])
        a, b = runs[k]
        if b - a < 8:
            break
        lo, hi = a + (b - a) // 4, b - (b - a) // 4
        cut = lo + int(np.argmin(rms[lo:hi]))
        runs[k:k + 1] = [[a, cut], [cut, b]]
    if len(runs) != count:
        return None
    return [(times[a], times[b - 1]) for a, b in runs], np.median(f0[f0 > 0])


def resynthesize(samples, change):
    sound = parselmouth.Sound(samples, RATE)
    manipulation = call(sound, "To Manipulation", 0.01, 70, 500)
    tier = call(manipulation, "Extract pitch tier")
    change(tier)
    call([tier, manipulation], "Replace pitch tier")
    out = call(manipulation, "Get resynthesis (overlap-add)")
    return out.values[0].astype(np.float32)


def fake(samples, problem, runs, median, tone_of, rng):
    """Returns a list of (samples, detail) for one faked problem."""
    if problem == "wrong-tone":
        # One syllable, said with each of the other tones in turn.
        toned = [i for i, tone in enumerate(tone_of) if tone]
        if not toned:
            return []
        i = rng.choice(toned)
        accepted = {tone_of[i]} | ({2} if tone_of[i] == 3 and i + 1 < len(tone_of) and tone_of[i + 1] == 3 else set())
        return [wrong_tone(samples, runs[i], median, wrong) + ({"syllable": i, "tone": wrong},)
                for wrong in (1, 2, 3, 4) if wrong not in accepted]
    if problem == "textbook-tone":
        # Not a mistake: one syllable said with its own tone's textbook shape,
        # so the check learns that clear, careful tones are right too.
        toned = [i for i, tone in enumerate(tone_of) if tone]
        if not toned:
            return []
        i = rng.choice(toned)
        tone = tone_of[i]
        if tone == 3 and i + 1 < len(tone_of) and tone_of[i + 1] == 3:
            tone = 2
        shape = "3-final" if tone == 3 and i == len(tone_of) - 1 else tone
        return [wrong_tone(samples, runs[i], median, shape) + ({"syllable": i, "tone": tone_of[i], "textbook": True},)]
    result = fake_one(samples, problem, runs, median)
    return [] if result is None else [result]


def wrong_tone(samples, run, median, wrong):
    start, end = run

    def change(tier):
        call(tier, "Remove points between", start - 0.005, end + 0.005)
        for t in np.linspace(start, end, 12):
            position = (t - start) / max(end - start, 1e-3)
            call(tier, "Add point", t, median * 2 ** (TONE_SHAPES[wrong](position) / 12))

    return (resynthesize(samples, change),)


def fake_one(samples, problem, runs, median):
    """Returns (samples, detail) for one faked problem, or None."""
    if problem == "native":
        return samples, {}
    if problem == "monotone":
        return resynthesize(samples, lambda tier: call(tier, "Formula", f"{median}")), {}
    if problem == "narrow-range":
        return resynthesize(samples, lambda tier: call(tier, "Formula", f"{median} * (self / {median}) ^ 0.3")), {}
    if problem == "too-fast":
        sound = parselmouth.Sound(samples, RATE)
        return call(sound, "Lengthen (overlap-add)", 70, 500, 0.45).values[0].astype(np.float32), {}
    if problem == "too-quiet":
        return samples * 0.004, {}
    if problem == "noisy":
        speech = np.sqrt(np.mean(samples[np.abs(samples) > 0.01] ** 2))
        noise = rng_noise(len(samples)) * speech / 10 ** (3 / 20)
        return (samples + noise).astype(np.float32), {}
    if problem == "clipping":
        return np.clip(samples * 25, -1, 1).astype(np.float32), {}
    if problem == "missing-syllable":
        if len(runs) < 2:
            return None
        start, end = runs[-1]
        out = samples.copy()
        out[int((start - 0.08) * RATE):int((end + 0.05) * RATE)] = 0
        return out, {"syllable": len(runs) - 1}
    raise ValueError(problem)


def rng_noise(length):
    return np.random.default_rng(length).normal(0, 1, length).astype(np.float32)


PROBLEMS = ["native", "textbook-tone", "wrong-tone", "monotone", "narrow-range", "too-fast", "too-quiet", "noisy", "clipping", "missing-syllable"]


def main():
    words = json.load(open(WORDS, encoding="utf-8"))
    synthesize(words)
    rng = random.Random(7)
    manifest = []
    for voice in VOICES:
        for key, word in words.items():
            samples, rate = soundfile.read(os.path.join(OUT, f"{voice}__{key}.mp3"), dtype="float32")
            if samples.ndim > 1:
                samples = samples.mean(axis=1)
            assert rate == RATE
            # Half a second of near-silence on each side, as in a real recording.
            pad = np.zeros(RATE // 2, dtype=np.float32)
            samples = np.concatenate([pad, samples, pad])
            found = syllable_runs(samples, len(word["tones"]))
            if not found:
                print("skip (could not split)", voice, key, file=sys.stderr)
                continue
            runs, median = found
            for problem in PROBLEMS:
                for audio, detail in fake(samples, problem, runs, median, word["tones"], rng):
                    suffix = f"-{detail['tone']}" if "tone" in detail else ""
                    name = f"{voice}__{key}__{problem}{suffix}"
                    manifest.append({"file": f"{name}.f32", "rate": RATE, "voice": voice, "word": key, "problem": problem, **detail})
                    audio.astype(np.float32).tofile(os.path.join(OUT, f"{name}.f32"))
    json.dump(manifest, open(os.path.join(OUT, "manifest.json"), "w"), indent=0)
    print(len(manifest), "recordings")


if __name__ == "__main__":
    main()

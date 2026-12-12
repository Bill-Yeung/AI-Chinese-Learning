// Records one try at saying a word: raw microphone audio (for the on-device
// tone check) and, where the browser has it, the speech recogniser's text
// (for initials and finals). Recording stops by itself after a pause.

const MAX_RECORD_MS = 4000;
const NO_SPEECH_MS = 5000;
const END_SILENCE_MS = 800;
const RECOGNITION_WAIT_MS = 4000;

// Copies the microphone samples out of the audio thread.
const RECORDER_WORKLET = `
registerProcessor("recorder", class extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0][0];
    if (channel) this.port.postMessage(channel.slice(0));
    return true;
  }
});`;

const Recognition = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
export const canRecognizeSpeech = Boolean(Recognition);

// Must be called from a tap: iOS only allows audio to start in a user gesture.
// onReady is called once sound is really being captured, so the screen only
// says "Listening" when the start of the word won't be cut off.
// Returns { stop(), done }, where done resolves to
// { samples, sampleRate, transcript (null if not available), recognitionError, heardSpeech }.
export function recordAttempt({ onLevel, onReady, useBrowserSpeech = false } = {}) {
  const context = new (globalThis.AudioContext || globalThis.webkitAudioContext)();
  context.resume();
  let finish;
  const stopped = new Promise(resolve => { finish = resolve; });
  const cancellation = new AbortController();
  return {
    stop: finish,
    cancel() {
      cancellation.abort();
      finish();
    },
    done: run(context, stopped, finish, { onLevel, onReady, useBrowserSpeech }, cancellation.signal)
  };
}

async function run(context, stopped, stop, { onLevel, onReady, useBrowserSpeech }, signal) {
  let stream;
  let source;
  let recorder;
  let recognition;
  signal.addEventListener("abort", () => {
    recognition?.abort();
    stream?.getTracks().forEach(track => track.stop());
  }, { once: true });
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      // No automatic gain: it can push a normal voice into clipping and it
      // hides how loud the learner really is. Pitch is measured relative to
      // the speaker, so the level doesn't matter for tones. Nothing plays
      // while recording, so echo cancellation isn't needed either.
      audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: false }
    });
    signal.throwIfAborted();

    const url = URL.createObjectURL(new Blob([RECORDER_WORKLET], { type: "application/javascript" }));
    try {
      await context.audioWorklet.addModule(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    signal.throwIfAborted();
    source = context.createMediaStreamSource(stream);
    recorder = new AudioWorkletNode(context, "recorder");

    // Simple voice activity check: stop after a pause once speech has started.
    // The background level is the quietest moment so far, so speaking right
    // away doesn't raise it.
    const chunks = [];
    const started = performance.now();
    let noise = Infinity;
    let heardAt = null;
    let lastLoud = 0;
    recorder.port.onmessage = ({ data }) => {
      chunks.push(data);
      let energy = 0;
      for (const value of data) energy += value * value;
      const level = Math.sqrt(energy / data.length);
      const now = performance.now();
      noise = Math.min(noise, Math.max(level, 0.002));
      if (level > Math.max(0.015, noise * 4)) {
        heardAt ??= now;
        lastLoud = now;
      }
      onLevel?.(Math.min(1, level * 8));
      if (now - started > MAX_RECORD_MS
        || (heardAt && now - lastLoud > END_SILENCE_MS)
        || (!heardAt && now - started > NO_SPEECH_MS)) stop();
    };
    // Some browsers only run nodes that lead to the speakers, so connect it
    // through a muted gain.
    const mute = context.createGain();
    mute.gain.value = 0;
    source.connect(recorder).connect(mute).connect(context.destination);
    if (useBrowserSpeech) recognition = startRecognition(stream.getAudioTracks()[0]);
    onReady?.();

    await stopped;
    signal.throwIfAborted();
    recorder.port.onmessage = null;
    const sampleRate = context.sampleRate;
    const samples = new Float32Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
    let offset = 0;
    chunks.forEach(chunk => { samples.set(chunk, offset); offset += chunk.length; });
    // Let the recogniser finish before the microphone track ends: where it
    // listens to this track, ending it first could throw its result away.
    const { transcript = null, error = null } = await recognition?.finish() ?? {};
    signal.throwIfAborted();
    return { samples, sampleRate, transcript, recognitionError: error, heardSpeech: Boolean(heardAt) };
  } finally {
    // Always release the microphone, even if something above failed.
    recognition?.abort();
    source?.disconnect();
    recorder?.disconnect();
    stream?.getTracks().forEach(track => track.stop());
    await context.close();
  }
}

// Starts the browser's recogniser on the same microphone track where the
// browser supports that (newer Chrome); older browsers ignore the argument
// and open the microphone themselves. Some phones can't share the
// microphone; then the recogniser fails and only tones are checked.
function startRecognition(track) {
  if (!Recognition) return { finish: async () => ({ transcript: null, error: "unsupported" }), abort() {} };
  const recognition = new Recognition();
  recognition.lang = "zh-CN";
  recognition.interimResults = false;
  recognition.continuous = false;
  recognition.maxAlternatives = 1;
  let transcript = "";
  let error = null;
  let ended = false;
  let onEnd;
  recognition.onresult = event => {
    transcript = [...event.results].map(result => result[0].transcript).join("");
  };
  recognition.onerror = event => { error = event.error || "error"; };
  recognition.onend = () => {
    ended = true;
    onEnd?.();
  };
  try {
    recognition.start(track);
  } catch {
    try {
      recognition.start();
    } catch {
      return { finish: async () => ({ transcript: null, error: "start-failed" }), abort() {} };
    }
  }
  return {
    abort() {
      if (ended) return;
      ended = true;
      try { recognition.abort(); } catch { /* already stopped */ }
      onEnd?.();
    },
    async finish() {
      if (!ended) {
        let timeout;
        try {
          await new Promise(resolve => {
            onEnd = resolve;
            timeout = setTimeout(resolve, RECOGNITION_WAIT_MS);
            try { recognition.stop(); } catch { resolve(); }
          });
        } finally {
          clearTimeout(timeout);
        }
      }
      // "no-speech" with a real transcript can't happen; an empty result means
      // the recogniser heard nothing it could use, so the sounds weren't checked.
      if (error && error !== "no-speech") return { transcript: null, error };
      if (!transcript) return { transcript: null, error: error || "no-result" };
      return { transcript, error: null };
    }
  };
}

import * as ort from "onnxruntime-web/wasm";
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import moduleUrl from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url";

ort.env.wasm.wasmPaths = {
  wasm: new URL(wasmUrl, document.baseURI).href,
  mjs: new URL(moduleUrl, document.baseURI).href
};
// One thread: GitHub Pages cannot send the headers that multi-threaded
// WebAssembly needs, and on a phone it keeps YOLO from hogging every core.
ort.env.wasm.numThreads = 1;

export function createYoloSession(url) {
  return ort.InferenceSession.create(url, { executionProviders: ["wasm"] });
}

// Letterboxes the video frame into a square input, runs YOLO11 and returns
// [{ bbox: [x, y, width, height] in video pixels, class, score }].
// The frame is flipped by `flip` first, so the model sees the same upright
// view as the user and boxes come back in on-screen orientation.
function frameSize(source) {
  return {
    width: source.videoWidth || source.naturalWidth || source.width,
    height: source.videoHeight || source.naturalHeight || source.height
  };
}

export async function runYoloInference(session, source, inputCanvas, labels, { confidence, iouThreshold, flip }) {
  const size = inputCanvas.width;
  const frame = frameSize(source);
  const scale = Math.min(size / frame.width, size / frame.height);
  const width = Math.max(1, Math.round(frame.width * scale));
  const height = Math.max(1, Math.round(frame.height * scale));
  const padX = (size - width) / 2;
  const padY = (size - height) / 2;

  const context = inputCanvas.getContext("2d", { willReadFrequently: true });
  context.fillStyle = "rgb(114, 114, 114)";
  context.fillRect(0, 0, size, size);
  context.save();
  context.translate(flip.x ? size : 0, flip.y ? size : 0);
  context.scale(flip.x ? -1 : 1, flip.y ? -1 : 1);
  context.drawImage(source, padX, padY, width, height);
  context.restore();
  const { data } = context.getImageData(0, 0, size, size);

  const area = size * size;
  const input = new Float32Array(area * 3);
  for (let i = 0; i < area; i++) {
    input[i] = data[i * 4] / 255;
    input[i + area] = data[i * 4 + 1] / 255;
    input[i + area * 2] = data[i * 4 + 2] / 255;
  }

  const feeds = { [session.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, size, size]) };
  const output = (await session.run(feeds))[session.outputNames[0]];
  const [, channels, anchors] = output.dims; // [1, 84, 8400]
  const values = output.data;

  const candidates = [];
  for (let a = 0; a < anchors; a++) {
    let best = 0;
    let classIndex = -1;
    for (let c = 4; c < channels; c++) {
      const score = values[c * anchors + a];
      if (score > best) {
        best = score;
        classIndex = c - 4;
      }
    }
    if (best < confidence) continue;
    const cx = values[a];
    const cy = values[anchors + a];
    const w = values[anchors * 2 + a];
    const h = values[anchors * 3 + a];
    candidates.push({
      bbox: [(cx - w / 2 - padX) / scale, (cy - h / 2 - padY) / scale, w / scale, h / scale],
      class: labels[classIndex],
      score: best
    });
  }
  return nonMaxSuppression(candidates, iouThreshold);
}

function nonMaxSuppression(candidates, iouThreshold) {
  const kept = [];
  candidates
    .sort((a, b) => b.score - a.score)
    .forEach(candidate => {
      const overlaps = kept.some(item => item.class === candidate.class && iou(item.bbox, candidate.bbox) > iouThreshold);
      if (!overlaps) kept.push(candidate);
    });
  return kept;
}

function iou([ax, ay, aw, ah], [bx, by, bw, bh]) {
  const x1 = Math.max(ax, bx);
  const y1 = Math.max(ay, by);
  const x2 = Math.min(ax + aw, bx + bw);
  const y2 = Math.min(ay + ah, by + bh);
  const intersection = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return intersection / (aw * ah + bw * bh - intersection || 1);
}

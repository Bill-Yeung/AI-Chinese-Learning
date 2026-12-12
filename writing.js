// Air-writing: turn hand landmarks into strokes and grade them against
// reference stroke data from hanzi-writer-data (Make Me a Hanzi).
//
// Stroke points are stored in "box" coordinates: (0, 0) is the top-left of the
// writing grid and (1, 1) the bottom-right, so they are independent of the
// camera resolution.

const RESAMPLE_POINTS = 16;
const STROKE_TOLERANCE = 0.14;
const PASS_SCORE = 60;
export const MIN_STROKE_LENGTH = 0.03;

const characterCache = new Map();
let vocabularyStrokes;

// Returns { char, source, strokes: Path2D[], medians: [[x, y], ...][], glyphPoints }.
// Falls back to the system font when the stroke data cannot be fetched.
export function loadCharacter(char) {
  if (!characterCache.has(char)) characterCache.set(char, fetchCharacter(char));
  return characterCache.get(char);
}

async function fetchCharacter(char) {
  try {
    vocabularyStrokes ??= import("virtual:vocabulary-strokes").then(async ({ default: url }) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    }).catch(error => {
      vocabularyStrokes = null;
      throw error;
    });
    const dataset = await vocabularyStrokes;
    const { strokes, medians } = dataset[char];
    return {
      char,
      source: "strokes",
      strokes: strokes.map(path => new Path2D(path)),
      // Make Me a Hanzi uses a 1024 box with y pointing up and a baseline at 900.
      medians: medians.map(median => median.map(([x, y]) => [x / 1024, (900 - y) / 1024])),
      glyphPoints: []
    };
  } catch (error) {
    characterCache.delete(char);
    console.warn(`Stroke data for ${char} unavailable, using font outline`, error);
    return { char, source: "font", strokes: [], medians: [], glyphPoints: sampleGlyph(char) };
  }
}

function sampleGlyph(char) {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.font = `${size * 0.86}px ${GLYPH_FONT}`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(char, size / 2, size / 2 + 2);
  const { data } = context.getImageData(0, 0, size, size);
  const points = [];
  for (let y = 0; y < size; y += 2) {
    for (let x = 0; x < size; x += 2) {
      if (data[(y * size + x) * 4 + 3] > 128) points.push([x / size, y / size]);
    }
  }
  return points;
}

const GLYPH_FONT = "'Noto Sans SC', 'PingFang SC', 'Microsoft YaHei', sans-serif";

// ---------- Hand gestures ----------

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// How far a fingertip is from the wrist compared with its middle joint:
// about 1.3+ when the finger is straight, below 1 when curled. Works
// regardless of hand rotation or distance from the camera.
function extension(landmarks, tip, pip) {
  return distance(landmarks[0], landmarks[tip]) / (distance(landmarks[0], landmarks[pip]) || 1);
}

// Returns { gesture: "draw" | "hover" | "palm", pinchRatio }.
// pinchRatio is the thumb–index gap relative to palm size. Entering "draw"
// needs a clear pointing pose but staying in it is more forgiving, so strokes
// don't break when the finger bends slightly mid-stroke.
export function classifyHand(landmarks, wasDrawing = false) {
  const palmSize = distance(landmarks[0], landmarks[9]) || 1;
  const pinchRatio = distance(landmarks[4], landmarks[8]) / palmSize;
  const index = extension(landmarks, 8, 6);
  const others = [extension(landmarks, 12, 10), extension(landmarks, 16, 14), extension(landmarks, 20, 18)];
  const indexUp = index > (wasDrawing ? 1.05 : 1.2);
  const othersCurled = others.every(value => value < (wasDrawing ? 1.15 : 1.05));
  let gesture = "hover";
  if (index > 1.1 && others.every(value => value > 1.1) && pinchRatio > 0.5) gesture = "palm";
  else if (indexUp && othersCurled) gesture = "draw";
  return { gesture, pinchRatio };
}

// One Euro filter (Casiez et al. 2012): heavy smoothing when the finger moves
// slowly (kills jitter), light smoothing when it moves fast (keeps up with the
// stroke). Values are in normalized image units, time in milliseconds.
export class OneEuroFilter {
  constructor({ minCutoff = 1.0, beta = 3.0, derivativeCutoff = 1.0 } = {}) {
    Object.assign(this, { minCutoff, beta, derivativeCutoff });
    this.reset();
  }

  reset() {
    this.value = null;
    this.derivative = 0;
    this.time = null;
  }

  filter(value, timeMs) {
    if (this.value == null) {
      this.value = value;
      this.time = timeMs;
      return value;
    }
    const dt = Math.max(1e-3, (timeMs - this.time) / 1000);
    const alpha = cutoff => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));
    const rawDerivative = (value - this.value) / dt;
    this.derivative += alpha(this.derivativeCutoff) * (rawDerivative - this.derivative);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.derivative);
    this.value += alpha(cutoff) * (value - this.value);
    this.time = timeMs;
    return this.value;
  }
}

// Cut the first/last bit of a stroke: the moment the finger straightens or
// curls moves the tip, which leaves a small hook at each end.
export function trimStroke(points, startTrim = 0.012, endTrim = 0.025) {
  if (pathLength(points) < (startTrim + endTrim) * 4) return points;
  const fromStart = trimFront(points, startTrim);
  return trimFront([...fromStart].reverse(), endTrim).reverse();
}

function trimFront(points, amount) {
  let travelled = 0;
  for (let i = 1; i < points.length; i++) {
    travelled += pointDistance(points[i - 1], points[i]);
    if (travelled >= amount) return points.slice(i - 1);
  }
  return points;
}

// ---------- Geometry ----------

const pointDistance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function pathLength(points) {
  let length = 0;
  for (let i = 1; i < points.length; i++) length += pointDistance(points[i - 1], points[i]);
  return length;
}

function resample(points, count) {
  if (points.length < 2) return Array.from({ length: count }, () => points[0]);
  const step = pathLength(points) / (count - 1) || 1;
  const result = [points[0]];
  let carried = 0;
  for (let i = 1; i < points.length && result.length < count; i++) {
    let [px, py] = points[i - 1];
    const [qx, qy] = points[i];
    let segment = Math.hypot(qx - px, qy - py);
    while (carried + segment >= step && result.length < count) {
      const t = (step - carried) / segment;
      px += (qx - px) * t;
      py += (qy - py) * t;
      result.push([px, py]);
      segment = Math.hypot(qx - px, qy - py);
      carried = 0;
    }
    carried += segment;
  }
  while (result.length < count) result.push(points[points.length - 1]);
  return result;
}

function bounds(points) {
  const xs = points.map(p => p[0]);
  const ys = points.map(p => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, size: Math.max(maxX - minX, maxY - minY) };
}

// Air-writing drifts, so move and scale the user's strokes onto the reference
// before comparing shapes. Scale is clamped so a single short stroke is not
// blown up to fill the box.
function alignStrokes(strokes, referencePoints, boundsFrom = strokes) {
  const user = bounds(boundsFrom.flat());
  const reference = bounds(referencePoints);
  const scale = Math.min(2, Math.max(0.5, reference.size / (user.size || 1)));
  return strokes.map(stroke => stroke.map(([x, y]) => [
    (x - user.cx) * scale + reference.cx,
    (y - user.cy) * scale + reference.cy
  ]));
}

function meanNearest(from, to) {
  let total = 0;
  for (const a of from) {
    let best = Infinity;
    for (const b of to) best = Math.min(best, pointDistance(a, b));
    total += best;
  }
  return total / from.length;
}

function meanPairDistance(a, b) {
  return a.reduce((sum, point, i) => sum + pointDistance(point, b[i]), 0) / a.length;
}

const clamp01 = value => Math.min(1, Math.max(0, value));

// ---------- Scoring ----------

// Returns { score 0–100, passed, messages[], strokeResults[] } where
// strokeResults[i] describes the user's i-th stroke: "good" | "reversed" | "off" | "extra".
export function scoreCharacter(userStrokes, data) {
  const strokes = userStrokes.filter(stroke => pathLength(stroke) >= MIN_STROKE_LENGTH);
  if (!strokes.length) {
    return { score: 0, passed: false, messages: ["Draw the character first."], strokeResults: [] };
  }

  const referenceCloud = data.medians.length
    ? data.medians.flatMap(median => resample(median, RESAMPLE_POINTS))
    : data.glyphPoints;
  const aligned = alignStrokes(strokes, referenceCloud);
  const userCloud = aligned.flatMap(stroke => resample(stroke, RESAMPLE_POINTS));
  const chamfer = (meanNearest(userCloud, referenceCloud) + meanNearest(referenceCloud, userCloud)) / 2;
  const shape = clamp01(1 - (chamfer - 0.03) / 0.12);

  if (!data.medians.length) {
    const score = Math.round(shape * 100);
    const passed = score >= PASS_SCORE;
    return {
      score,
      passed,
      messages: [passed ? "Shape matches — nice writing!" : "The shape is off. Trace over the grey character."],
      strokeResults: strokes.map(() => (passed ? "good" : "off"))
    };
  }

  const expected = data.medians.length;
  let order = alignStrokeOrder(aligned, data.medians);
  // A stray stroke stretches the bounding box used for alignment and throws
  // off every other stroke. Re-align on the strokes that matched and retry.
  const kept = strokes.filter((_, i) => order.strokeResults[i] !== "extra");
  if (kept.length && kept.length < strokes.length) {
    const realigned = alignStrokes(strokes, referenceCloud, kept);
    const retry = alignStrokeOrder(realigned, data.medians);
    if (retry.cost < order.cost) order = retry;
  }
  const { strokeResults, matches, missing } = order;

  const good = strokeResults.filter(result => result === "good").length;
  const reversed = strokeResults.filter(result => result === "reversed").length;
  const strokeScore = (good + reversed * 0.5) / Math.max(expected, strokes.length);
  const score = Math.round(100 * (0.45 * shape + 0.55 * strokeScore));
  // Most strokes must match too, so leaving strokes out cannot pass on shape alone.
  const passed = score >= PASS_SCORE && good + reversed >= Math.ceil(expected * 0.8);

  // Messages use the character's stroke numbers, which is what Hint shows.
  const messages = [];
  if (strokes.length !== expected) {
    messages.push(`You drew ${strokes.length} stroke${strokes.length === 1 ? "" : "s"} — ${data.char} has ${expected}.`);
  }
  if (missing.length) messages.push(`Missing stroke ${missing.map(i => i + 1).join(", ")}.`);
  const firstReversed = strokeResults.indexOf("reversed");
  if (firstReversed >= 0) messages.push(`Stroke ${matches[firstReversed] + 1} goes the wrong way — start at the orange dot.`);
  const firstOff = strokeResults.indexOf("off");
  if (firstOff >= 0) messages.push(`Stroke ${matches[firstOff] + 1} doesn't match — tap Hint to see it.`);
  if (strokeResults.includes("extra")) messages.push("Some strokes were extra — lift the pen (✌️) between strokes.");
  if (passed) messages.unshift(good === expected && strokes.length === expected ? "Perfect stroke order!" : "Good enough to pass — keep practising the order.");

  return { score, passed, messages, strokeResults };
}

// ---------- Stroke-by-stroke checking ----------

// Each stroke is checked the moment the pen lifts, against the stroke that
// should come next. A mistake can then never shift the later strokes, and the
// learner sees exactly which stroke went wrong.
//
// offset = [dx, dy] learned from the strokes already accepted (null before
// the first one): air-writing drifts, so where the earlier strokes landed
// tells us where this one should.
const FIRST_POSITION_TOLERANCE = 0.25;
const POSITION_TOLERANCE = 0.18;
// Mean point distance after centring and scaling to the reference length,
// relative to that length. 0.18 allows roughly 40° of tilt on a straight line.
const SHAPE_TOLERANCE = 0.18;
const SHORT_STROKE = 0.15;

const centroid = points => [
  points.reduce((sum, p) => sum + p[0], 0) / points.length,
  points.reduce((sum, p) => sum + p[1], 0) / points.length
];

// Returns { status: "good" | "reversed" | "place" | "shape" | "order", strokeIndex }.
// "place" = right shape in the wrong spot, "shape" = wrong shape.
// "order" means the stroke matches a later stroke; strokeIndex is that stroke.
export function checkStroke(stroke, data, index, offset = null) {
  const [dx, dy] = offset || [0, 0];
  const user = resample(stroke.map(([x, y]) => [x + dx, y + dy]), RESAMPLE_POINTS);
  const expected = matchStroke(user, data.medians[index], !offset);
  // Similar strokes (the three 横 in 三) differ only in position, so a later
  // stroke that fits the shape and lies clearly nearer means the order is wrong.
  for (let later = index + 1; later < data.medians.length; later++) {
    const other = matchStroke(user, data.medians[later], !offset);
    if (other.status === "good" && (expected.status !== "good" || other.distance < expected.distance * 0.6)) {
      return { status: "order", strokeIndex: later };
    }
  }
  return { status: expected.status, strokeIndex: index };
}

function matchStroke(user, median, first) {
  const reference = resample(median, RESAMPLE_POINTS);
  const referenceLength = Math.max(pathLength(reference), 0.05);
  const userLength = pathLength(user) || 1e-6;
  const [ux, uy] = centroid(user);
  const [rx, ry] = centroid(reference);
  const short = referenceLength < SHORT_STROKE;

  // Dots and short strokes are easy to overshoot, so allow more length there.
  const ratio = userLength / referenceLength;
  if (ratio < 0.35 || ratio > (short ? 4 : 2.5)) return { status: "shape", distance: Infinity };

  const normalize = points => points.map(([x, y]) => [
    (x - ux) * referenceLength / userLength,
    (y - uy) * referenceLength / userLength
  ]);
  const centred = reference.map(([x, y]) => [x - rx, y - ry]);
  const forward = meanPairDistance(normalize(user), centred) / referenceLength;
  const backward = meanPairDistance(normalize([...user].reverse()), centred) / referenceLength;
  // A dot's direction barely matters; its shape is too small to judge.
  const shapeTolerance = short ? SHAPE_TOLERANCE * 1.6 : SHAPE_TOLERANCE;
  const status = forward <= shapeTolerance ? "good" : backward <= shapeTolerance ? "reversed" : "shape";
  const distance = Math.hypot(ux - rx, uy - ry);
  if (status === "shape") return { status, distance };
  const tolerance = first ? FIRST_POSITION_TOLERANCE : POSITION_TOLERANCE;
  return { status: distance <= tolerance ? status : "place", distance };
}

// The shift that moves a stroke's centre onto its reference stroke's centre.
export function strokeOffset(stroke, median) {
  const [ux, uy] = centroid(resample(stroke, RESAMPLE_POINTS));
  const [rx, ry] = centroid(resample(median, RESAMPLE_POINTS));
  return [rx - ux, ry - uy];
}

const SKIP_COST = 0.2;
const MAX_MISMATCH_COST = 0.35;

// Pair the user's strokes with the reference strokes in order, allowing
// extra and missing strokes (edit-distance style). Without this, one
// accidental stroke would shift every later stroke onto the wrong reference.
// Returns strokeResults[i] for each user stroke, matches[i] = reference index
// (or -1), and the reference strokes that were never drawn.
function alignStrokeOrder(strokes, medians) {
  const references = medians.map(median => resample(median, RESAMPLE_POINTS));
  const compare = strokes.map(stroke => {
    const user = resample(stroke, RESAMPLE_POINTS);
    const reversedUser = [...user].reverse();
    return references.map(reference => {
      const forward = meanPairDistance(user, reference);
      const backward = meanPairDistance(reversedUser, reference);
      if (forward <= STROKE_TOLERANCE) return { status: "good", cost: forward };
      if (backward <= STROKE_TOLERANCE) return { status: "reversed", cost: backward + 0.05 };
      return { status: "off", cost: Math.min(MAX_MISMATCH_COST, forward, backward) };
    });
  });

  const n = strokes.length;
  const m = references.length;
  const cost = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i + j) * SKIP_COST));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      cost[i][j] = Math.min(
        cost[i - 1][j - 1] + compare[i - 1][j - 1].cost,
        cost[i - 1][j] + SKIP_COST,
        cost[i][j - 1] + SKIP_COST
      );
    }
  }

  const strokeResults = new Array(n).fill("extra");
  const matches = new Array(n).fill(-1);
  const missing = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && cost[i][j] === cost[i - 1][j - 1] + compare[i - 1][j - 1].cost) {
      strokeResults[i - 1] = compare[i - 1][j - 1].status;
      matches[i - 1] = j - 1;
      i--;
      j--;
    } else if (i > 0 && cost[i][j] === cost[i - 1][j] + SKIP_COST) {
      i--;
    } else {
      missing.unshift(j - 1);
      j--;
    }
  }
  return { strokeResults, matches, missing, cost: cost[n][m] };
}

// ---------- Drawing ----------

const STROKE_COLORS = { good: "#52a46e", reversed: "#f2b33d", off: "#ed583b", extra: "#ed583b" };
const INK_COLOR = "#ffcf3f";
// The character to trace, and the stroke to write next, over the camera image.
const GHOST_COLOR = "rgba(255, 255, 255, 0.5)";
const NEXT_COLOR = "rgba(120, 200, 255, 0.75)";

// box = { x, y, size } in canvas pixels. With stroke data, strokes[i] has
// been accepted as stroke i and is drawn as the real brush shape, and the
// guide highlights the stroke to write next. rejected = { stroke, fade 0–1 }
// is the last wrong try.
export function drawWriting(context, box, { data, strokes, current, result, rejected, hintIndex, hintProgress }) {
  const toCanvas = ([x, y]) => [box.x + x * box.size, box.y + y * box.size];
  const lineWidth = Math.max(4, box.size * 0.035);
  const byStroke = data?.source === "strokes";

  drawGrid(context, box);

  if (data) {
    if (byStroke) {
      fillStrokes(context, box, data.strokes, GHOST_COLOR, true);
    } else {
      context.save();
      context.fillStyle = GHOST_COLOR;
      context.shadowColor = "rgba(0, 0, 0, 0.5)";
      context.shadowBlur = box.size * 0.02;
      context.font = `${box.size * 0.86}px ${GLYPH_FONT}`;
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(data.char, box.x + box.size / 2, box.y + box.size / 2 + box.size * 0.03);
      context.restore();
    }
  }

  const nextStroke = !result && byStroke ? data.strokes[strokes.length] : null;
  if (nextStroke) fillStrokes(context, box, [nextStroke], NEXT_COLOR);
  if (byStroke) {
    fillStrokes(context, box, data.strokes.slice(0, strokes.length), result?.passed ? STROKE_COLORS.good : INK_COLOR, true);
  }

  const median = data?.medians[hintIndex];
  if (median && hintProgress != null) {
    const visible = resample(median, 32).slice(0, Math.max(2, Math.ceil(32 * hintProgress)));
    strokePath(context, visible.map(toCanvas), "rgba(237, 88, 59, 0.85)", lineWidth * 1.4);
    const [sx, sy] = toCanvas(median[0]);
    context.fillStyle = "#ed583b";
    context.beginPath();
    context.arc(sx, sy, lineWidth * 1.2, 0, Math.PI * 2);
    context.fill();
  }

  if (rejected) {
    context.save();
    context.globalAlpha = 1 - rejected.fade;
    strokePath(context, rejected.stroke.map(toCanvas), STROKE_COLORS.off, lineWidth);
    context.restore();
  }

  if (!byStroke) {
    strokes.forEach((stroke, i) => {
      const color = result ? STROKE_COLORS[result.strokeResults[i]] || INK_COLOR : INK_COLOR;
      strokePath(context, stroke.map(toCanvas), color, lineWidth);
    });
  }
  if (current) strokePath(context, current.map(toCanvas), "#ffffff", lineWidth);
  if (nextStroke && median?.length) {
    drawStrokeMarkers(context, toCanvas(median[0]), toCanvas(median.at(-1)), lineWidth * 0.65);
  }
}

function drawStrokeMarkers(context, [startX, startY], [endX, endY], size) {
  context.save();
  context.strokeStyle = "#ffffff";
  context.lineWidth = Math.max(1, size * 0.25);
  context.fillStyle = "#15834b";
  context.fillRect(endX - size, endY - size, 2 * size, 2 * size);
  context.strokeRect(endX - size, endY - size, 2 * size, 2 * size);
  context.fillStyle = STROKE_COLORS.off;
  context.beginPath();
  context.arc(startX, startY, size, 0, Math.PI * 2);
  context.fill();
  context.stroke();
  context.restore();
}

// Make Me a Hanzi outlines use a 1024 box with y pointing up and a baseline at 900.
function fillStrokes(context, box, paths, color, shadow = false) {
  context.save();
  context.fillStyle = color;
  if (shadow) {
    context.shadowColor = "rgba(0, 0, 0, 0.45)";
    context.shadowBlur = box.size * 0.02;
  }
  context.translate(box.x, box.y);
  context.scale(box.size / 1024, box.size / 1024);
  context.translate(0, 900);
  context.scale(1, -1);
  paths.forEach(path => context.fill(path));
  context.restore();
}

function drawGrid(context, { x, y, size }) {
  context.save();
  // A dark backing so the guide stays readable over a bright table.
  context.fillStyle = "rgba(25, 39, 61, 0.56)";
  context.strokeStyle = "rgba(255, 255, 255, 0.85)";
  context.lineWidth = Math.max(2, size * 0.008);
  context.beginPath();
  context.roundRect(x, y, size, size, size * 0.04);
  context.fill();
  context.stroke();
  // 米字格 practice grid
  context.setLineDash([size * 0.03, size * 0.03]);
  context.strokeStyle = "rgba(221, 234, 250, 0.45)";
  context.beginPath();
  context.moveTo(x + size / 2, y); context.lineTo(x + size / 2, y + size);
  context.moveTo(x, y + size / 2); context.lineTo(x + size, y + size / 2);
  context.moveTo(x, y); context.lineTo(x + size, y + size);
  context.moveTo(x + size, y); context.lineTo(x, y + size);
  context.stroke();
  context.restore();
}

function strokePath(context, points, color, width) {
  if (!points.length) return;
  context.save();
  context.strokeStyle = color;
  context.fillStyle = color;
  context.lineWidth = width;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.shadowColor = "rgba(0, 0, 0, 0.45)";
  context.shadowBlur = width * 0.8;
  context.beginPath();
  if (points.length === 1) {
    context.arc(points[0][0], points[0][1], width / 2, 0, Math.PI * 2);
    context.fill();
  } else {
    context.moveTo(...points[0]);
    points.slice(1).forEach(point => context.lineTo(...point));
    context.stroke();
  }
  context.restore();
}

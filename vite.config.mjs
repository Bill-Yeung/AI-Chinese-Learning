import basicSsl from "@vitejs/plugin-basic-ssl";
import { defineConfig } from "vite";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { vocabulary } from "./vocabulary.js";

const strokeModule = "virtual:vocabulary-strokes";
const mediaPipeRoot = new URL("./node_modules/@mediapipe/tasks-vision/wasm/", import.meta.url);
const runtimeFiles = new Map(readdirSync(mediaPipeRoot).map(name => [
  `vision/${name}`, new URL(name, mediaPipeRoot)
]));

function vocabularyDataset() {
  const characters = new Set(Object.values(vocabulary).flatMap(({ hanzi }) => [...hanzi]));
  return JSON.stringify(Object.fromEntries([...characters].map(char => {
    const file = new URL(`./node_modules/hanzi-writer-data/${encodeURIComponent(char)}.json`, import.meta.url);
    return [char, JSON.parse(readFileSync(file, "utf8"))];
  })));
}

function learningAssets() {
  const dataset = vocabularyDataset();
  const datasetName = `strokes-${createHash("sha256").update(dataset).digest("hex").slice(0, 16)}.json`;
  return {
    name: "learning-assets",
    resolveId(id) {
      if (id === strokeModule) return `\0${id}`;
    },
    load(id) {
      if (id !== `\0${strokeModule}`) return;
      return `export default new URL(${JSON.stringify(datasetName)}, document.baseURI).href;`;
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const name = request.url.split("?")[0].slice(1);
        if (name === datasetName) {
          response.setHeader("Content-Type", "application/json");
          return response.end(dataset);
        }
        const file = runtimeFiles.get(name);
        if (!file) return next();
        response.setHeader("Content-Type", file.pathname.endsWith(".wasm") ? "application/wasm" : "text/javascript");
        response.end(readFileSync(file));
      });
    },
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        this.emitFile({ type: "asset", fileName: datasetName, source: dataset });
        this.emitFile({
          type: "asset", fileName: "licenses/hanzi-writer-data.txt",
          source: readFileSync(new URL("./node_modules/hanzi-writer-data/ARPHICPL.TXT", import.meta.url))
        });
        const assets = [...new Set([
          ...Object.keys(bundle).filter(name => !name.startsWith("licenses/")), ...runtimeFiles.keys(), datasetName,
          "index.html", "manifest.webmanifest", "models/yolo11n.onnx", "models/hand_landmarker.task"
        ])].sort();
        const version = createHash("sha256").update(JSON.stringify(assets)).digest("hex").slice(0, 16);
        const worker = readFileSync(new URL("./sw.js", import.meta.url), "utf8");
        this.emitFile({
          type: "asset", fileName: "sw.js",
          source: `const VERSION = ${JSON.stringify(version)};\nconst ASSETS = ${JSON.stringify(assets)};\n${worker}`
        });
      }
    },
    async writeBundle({ dir }) {
      await mkdir(join(dir, "vision"), { recursive: true });
      await Promise.all([...runtimeFiles].map(([name, file]) => copyFile(file, join(dir, name))));
    }
  };
}

// `npm run dev:http` and `npm run preview:http` skip the self-signed
// certificate for laptop-only testing. Browsers treat http://localhost as a
// secure context, so the camera and microphone still work there. A phone
// opening a LAN address is NOT a secure context over plain HTTP and needs the
// normal HTTPS server (the Network URL), which is why HTTPS stays the default.
const httpOnly = /^(dev|preview):http$/.test(process.env.npm_lifecycle_event ?? "");

export default defineConfig(({ command }) => ({
  // Relative asset paths, so the build works at any sub-path, such as
  // https://<user>.github.io/AI-Chinese-Learning/.
  base: "./",
  build: { license: { fileName: "licenses/bundled.md" } },
  // The plugin sets https on both the dev server and `vite preview`.
  plugins: [learningAssets(), ...(command === "serve" && !httpOnly ? [basicSsl({ name: "point-and-learn" })] : [])],
  // HTTP mode is deliberately localhost-only: a LAN HTTP address is not a
  // secure context, so a phone could not use the camera there.
  server: { host: httpOnly ? "127.0.0.1" : true, ...(httpOnly ? { https: false } : {}) },
  preview: { host: httpOnly ? "127.0.0.1" : true, ...(httpOnly ? { https: false } : {}) }
}));

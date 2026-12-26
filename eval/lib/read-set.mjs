// Runs the shipped reading pipeline over every photo of an evaluation set and caches the result,
// so that the matcher can be studied without running the networks again.

import fs from 'node:fs';
import path from 'node:path';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as ort from 'onnxruntime-node';
import { loadImage, createCanvas } from '@napi-rs/canvas';
import { createOcr } from '../../src/ocr/pipeline.js';
import { parseDict } from '../../src/ocr/rec.js';
import { Alphabet } from '../../src/core/lattice.js';

export function loadAlphabet(modelDir) {
  return new Alphabet(parseDict(fs.readFileSync(path.join(modelDir, 'rec_korean_dict.txt'), 'utf8')));
}

export async function openOcr(modelDir, { threads = 4, ocrOptions = {} } = {}) {
  return createOcr({
    ort, detModel: path.join(modelDir, 'det.onnx'), recModel: path.join(modelDir, 'rec_korean.onnx'),
    dictText: fs.readFileSync(path.join(modelDir, 'rec_korean_dict.txt'), 'utf8'),
    sessionOptions: { intraOpNumThreads: threads, interOpNumThreads: 1 }, ...ocrOptions,
  });
}

export async function loadPixels(file) {
  const image = await loadImage(file);
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  const { data } = ctx.getImageData(0, 0, image.width, image.height);
  return { data, width: image.width, height: image.height };
}

/** Read every n-th photo and store it next to the photo as <name>.lat (JSON header line + lattice block). */
async function readShard({ setDir, modelDir, ocrOptions, shard, shards }) {
  const truth = JSON.parse(fs.readFileSync(path.join(setDir, 'truth.json'), 'utf8'));
  const files = truth.cases.flatMap((c) => c.bags).map((b) => b.file).filter((_, i) => i % shards === shard);
  const todo = files.filter((f) => !fs.existsSync(path.join(setDir, 'read', f + '.lat')));
  if (!todo.length) return;
  const ocr = await openOcr(modelDir, { threads: 1, ocrOptions });
  for (const file of todo) {
    const pixels = await loadPixels(path.join(setDir, file));
    const t0 = Date.now();
    const out = await ocr.read(pixels);
    const chunks = [];
    const head = {
      ms: Date.now() - t0, turned: out.turned,
      boxes: out.boxes.map((b) => {
        const L = b.lattice;
        const n = L.steps * L.k;
        const block = new Int16Array(2 * n + L.steps);
        for (let j = 0; j < n; j++) { block[j] = L.ids[j]; block[n + j] = Math.round(Math.max(-32, L.logp[j]) * 1000); }
        for (let j = 0; j < L.steps; j++) block[2 * n + j] = Math.round(Math.max(-32, L.rest[j]) * 1000);
        chunks.push(Buffer.from(block.buffer));
        return { text: b.text, confidence: Math.round(b.confidence * 1000) / 1000, box: b.box.map((v) => Math.round(v)), quad: b.quad.map((pt) => pt.map((v) => Math.round(v * 10) / 10)), steps: L.steps, k: L.k, chars: L.chars, ...(b.doubted ? { doubted: true } : {}) };
      }),
    };
    const target = path.join(setDir, 'read', file + '.lat');
    const line = Buffer.from(JSON.stringify(head) + '\n');
    fs.writeFileSync(target + '.tmp', Buffer.concat([line, ...chunks]));
    fs.renameSync(target + '.tmp', target);
  }
}

function parseLat(file) {
  const buffer = fs.readFileSync(file);
  const cut = buffer.indexOf(10);
  const read = JSON.parse(buffer.subarray(0, cut).toString('utf8'));
  let at = cut + 1;
  for (const b of read.boxes) {
    const n = b.steps * b.k;
    const bytes = 2 * (2 * n + b.steps);
    const block = new Int16Array(Uint8Array.from(buffer.subarray(at, at + bytes)).buffer);
    at += bytes;
    const ids = new Uint16Array(n); const logp = new Float32Array(n); const rest = new Float32Array(b.steps);
    for (let j = 0; j < n; j++) { ids[j] = block[j]; logp[j] = block[n + j] / 1000; }
    for (let j = 0; j < b.steps; j++) rest[j] = block[2 * n + j] / 1000;
    b.lattice = { steps: b.steps, k: b.k, ids, logp, rest, chars: b.chars };
  }
  return read;
}

export async function readSet(setDir, { modelDir = 'models', processes = 6, ocrOptions = {}, partial = false } = {}) {
  const truth = JSON.parse(fs.readFileSync(path.join(setDir, 'truth.json'), 'utf8'));
  const files = truth.cases.flatMap((c) => c.bags).map((b) => b.file);
  const dir = path.join(setDir, 'read');
  fs.mkdirSync(dir, { recursive: true });
  const missing = () => files.filter((f) => !fs.existsSync(path.join(dir, f + '.lat')));
  if (!partial && missing().length) {
    const timer = setInterval(() => console.error(`${files.length - missing().length}/${files.length} photos read`), 30000);
    await Promise.all(Array.from({ length: processes }, (_, shard) => new Promise((resolve, reject) => {
      const child = fork(fileURLToPath(import.meta.url), [JSON.stringify({ setDir, modelDir, ocrOptions, shard, shards: processes })], { stdio: 'ignore' });
      child.on('exit', (code) => (code ? reject(new Error(`reader ${shard} stopped with ${code}`)) : resolve()));
    })));
    clearInterval(timer);
  }
  const photos = {};
  for (const f of files) { const p = path.join(dir, f + '.lat'); if (fs.existsSync(p)) photos[f] = parseLat(p); }
  if (partial) truth.cases = truth.cases.filter((c) => c.bags.every((b) => photos[b.file]));
  return { truth, photos };
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2]) await readShard(JSON.parse(process.argv[2]));

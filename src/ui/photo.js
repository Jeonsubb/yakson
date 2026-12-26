// Photos on the page: loading, turning upright, and cutting out the strip that belongs to one line.

const MAX_SIDE = 2400;

/** Decode a file into a canvas of a manageable size, respecting the camera's rotation flag. */
export async function loadPhoto(source) {
  const bitmap = await decode(source);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  if (bitmap.close) bitmap.close(); else URL.revokeObjectURL(bitmap.src);
  return canvas;
}

/** Browsers differ in which formats and options createImageBitmap takes; an <img> reads whatever the browser can show. */
async function decode(source) {
  try { return await createImageBitmap(source, { imageOrientation: 'from-image' }); } catch { /* the plain way, then */ }
  const img = new Image();
  img.src = URL.createObjectURL(source);
  await img.decode();
  return img;
}

export function pixels(canvas) {
  const { width, height } = canvas;
  const { data } = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, width, height);
  return { data: data.buffer, width, height };
}

/** The reader may have turned the photo to get the text upright; turn ours the same way. */
export function turn(canvas, quarterTurns) {
  const k = ((quarterTurns % 4) + 4) % 4;
  if (!k) return canvas;
  const out = document.createElement('canvas');
  out.width = k % 2 ? canvas.height : canvas.width;
  out.height = k % 2 ? canvas.width : canvas.height;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((k * Math.PI) / 2);
  ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return out;
}

export const toUrl = (canvas, quality = 0.85) => new Promise((resolve) => { canvas.toBlob((blob) => resolve(URL.createObjectURL(blob)), 'image/jpeg', quality); });

/** Cut the line inside `quad` out of the photo and lay it flat. */
export function strip(canvas, quad, box, height = 56) {
  const q = quad || [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]];
  const w = Math.max(Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]), 4);
  const hgt = Math.max(Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]), 4);
  const pad = hgt * 0.12;
  const scale = height / (hgt + 2 * pad);
  const out = document.createElement('canvas');
  out.width = Math.min(1400, Math.round((w + 2 * pad) * scale));
  out.height = height;
  const ctx = out.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.scale(scale, scale);
  ctx.translate(pad, pad);
  ctx.rotate(-Math.atan2(q[1][1] - q[0][1], q[1][0] - q[0][0]));
  ctx.translate(-q[0][0], -q[0][1]);
  ctx.drawImage(canvas, 0, 0);
  return out.toDataURL('image/jpeg', 0.88);
}

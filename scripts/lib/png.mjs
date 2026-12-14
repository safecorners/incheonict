import { crc32, deflateSync } from 'node:zlib';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const BIT_DEPTH = 8;
const COLOR_TYPE_RGB = 2;
const BYTES_PER_PIXEL = 3;
const FILTER_NONE = 0;
const IHDR_BYTES = 13;

const isPositiveInteger = (value) => Number.isInteger(value) && value > 0;

function checkImage({ width, height, data }) {
  if (!isPositiveInteger(width) || !isPositiveInteger(height)) {
    throw new Error(`PNG 크기는 양의 정수여야 합니다 (${width} × ${height})`);
  }
  const expected = width * height * BYTES_PER_PIXEL;
  if (data?.length !== expected) throw new Error(`${width} × ${height} RGB에는 픽셀 ${expected} B가 필요합니다 (받은 것 ${data?.length} B)`);
}

function chunk(type, data) {
  const typeAndData = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(typeAndData.length + 8);
  out.writeUInt32BE(data.length, 0);
  typeAndData.copy(out, 4);
  out.writeUInt32BE(crc32(typeAndData), out.length - 4);
  return out;
}

function headerChunk(width, height) {
  const ihdr = Buffer.alloc(IHDR_BYTES);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = BIT_DEPTH;
  ihdr[9] = COLOR_TYPE_RGB;
  return chunk('IHDR', ihdr);
}

function filteredRows({ width, height, data }) {
  const rowBytes = width * BYTES_PER_PIXEL;
  const raw = Buffer.alloc(height * (rowBytes + 1));
  for (let row = 0; row < height; row++) {
    const start = row * (rowBytes + 1);
    raw[start] = FILTER_NONE;
    raw.set(data.subarray(row * rowBytes, (row + 1) * rowBytes), start + 1);
  }
  return raw;
}

export function encodePng(image) {
  checkImage(image);
  return Buffer.concat([
    PNG_SIGNATURE,
    headerChunk(image.width, image.height),
    chunk('IDAT', deflateSync(filteredRows(image))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export async function writePng(path, image) {
  const png = encodePng(image);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, png);
  return png.length;
}

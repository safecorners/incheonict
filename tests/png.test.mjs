import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { encodePng, writePng, PNG_SIGNATURE } from '../scripts/lib/png.mjs';

const EXPECTED_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const COLOR_TYPE_RGB = 2;
const BYTES_PER_PIXEL = 3;

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes) {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function readChunks(png) {
  const chunks = [];
  let at = EXPECTED_SIGNATURE.length;
  while (at < png.length) {
    const length = png.readUInt32BE(at);
    const typeAndData = png.subarray(at + 4, at + 8 + length);
    chunks.push({
      type: typeAndData.toString('latin1', 0, 4),
      data: typeAndData.subarray(4),
      crc: png.readUInt32BE(at + 8 + length),
      expectedCrc: crc32(typeAndData),
    });
    at += 12 + length;
  }
  return { chunks, end: at };
}

function decodePng(png) {
  const { chunks } = readChunks(png);
  const ihdr = chunks.find((c) => c.type === 'IHDR').data;
  const header = {
    width: ihdr.readUInt32BE(0),
    height: ihdr.readUInt32BE(4),
    bitDepth: ihdr[8],
    colorType: ihdr[9],
    compression: ihdr[10],
    filter: ihdr[11],
    interlace: ihdr[12],
  };
  const raw = inflateSync(Buffer.concat(chunks.filter((c) => c.type === 'IDAT').map((c) => c.data)));
  const rowBytes = header.width * BYTES_PER_PIXEL;
  const filters = [];
  const data = new Uint8Array(header.width * header.height * BYTES_PER_PIXEL);
  for (let row = 0; row < header.height; row++) {
    const start = row * (rowBytes + 1);
    filters.push(raw[start]);
    data.set(raw.subarray(start + 1, start + 1 + rowBytes), row * rowBytes);
  }
  return { header, data, filters, rawLength: raw.length };
}

function patternImage(width, height) {
  const data = new Uint8Array(width * height * BYTES_PER_PIXEL);
  for (let i = 0; i < data.length; i++) data[i] = (i * 37 + (i >> 5) * 11) % 256;
  return { width, height, data };
}

describe('encodePng', () => {
  test('PNG 서명 8바이트로 시작한다', () => {
    const png = encodePng(patternImage(3, 2));
    assert.deepEqual([...png.subarray(0, 8)], EXPECTED_SIGNATURE);
    assert.deepEqual([...PNG_SIGNATURE], EXPECTED_SIGNATURE);
  });

  test('조각은 IHDR, IDAT 하나 이상, IEND 순서이고 파일 끝에서 정확히 끝난다', () => {
    const png = encodePng(patternImage(5, 4));
    const { chunks, end } = readChunks(png);
    assert.equal(end, png.length);
    assert.equal(chunks[0].type, 'IHDR');
    assert.equal(chunks.at(-1).type, 'IEND');
    assert.equal(chunks.at(-1).data.length, 0);
    const middle = chunks.slice(1, -1).map((c) => c.type);
    assert.ok(middle.length >= 1);
    assert.ok(middle.every((type) => type === 'IDAT'));
  });

  test('모든 조각의 CRC32가 맞다', () => {
    const { chunks } = readChunks(encodePng(patternImage(7, 3)));
    for (const chunk of chunks) assert.equal(chunk.crc, chunk.expectedCrc, chunk.type);
  });

  test('IHDR은 8비트 RGB(색 형식 2), 압축 0, 필터 0, 비월 없음이다', () => {
    const { header } = decodePng(encodePng(patternImage(9, 6)));
    assert.deepEqual(header, { width: 9, height: 6, bitDepth: 8, colorType: COLOR_TYPE_RGB, compression: 0, filter: 0, interlace: 0 });
  });

  test('IDAT를 풀면 줄마다 필터 바이트 0 + 픽셀이고, 픽셀이 입력과 같다', () => {
    for (const [width, height] of [[1, 1], [2, 3], [17, 5], [64, 64], [301, 7]]) {
      const image = patternImage(width, height);
      const decoded = decodePng(encodePng(image));
      assert.equal(decoded.header.width, width);
      assert.equal(decoded.header.height, height);
      assert.equal(decoded.rawLength, height * (width * BYTES_PER_PIXEL + 1));
      assert.deepEqual(decoded.filters, Array(height).fill(0));
      assert.deepEqual(decoded.data, image.data, `${width} × ${height}`);
    }
  });

  test('Buffer 입력과 일반 배열에서 만든 Uint8Array도 같은 결과다', () => {
    const image = patternImage(4, 4);
    const fromBuffer = encodePng({ ...image, data: Buffer.from(image.data) });
    assert.deepEqual(decodePng(fromBuffer).data, image.data);
  });

  test('크기가 양의 정수가 아니면 거부한다', () => {
    for (const [width, height] of [[0, 1], [1, 0], [-1, 2], [1.5, 2], [2, Number.NaN], ['2', 2]]) {
      assert.throws(() => encodePng({ width, height, data: new Uint8Array(12) }), /크기/, `${width} × ${height}`);
    }
  });

  test('픽셀 바이트 수가 width × height × 3과 다르면 거부한다', () => {
    assert.throws(() => encodePng({ width: 2, height: 2, data: new Uint8Array(11) }), /픽셀 12 B가 필요합니다 \(받은 것 11 B\)/);
    assert.throws(() => encodePng({ width: 2, height: 2, data: new Uint8Array(13) }), /픽셀 12 B/);
  });
});

describe('writePng', () => {
  test('파일로 쓰면 encodePng와 같은 바이트다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'png-'));
    try {
      const image = patternImage(6, 5);
      const path = join(dir, 'nested', 'out.png');
      const bytes = await writePng(path, image);
      const written = readFileSync(path);
      assert.deepEqual(written, encodePng(image));
      assert.equal(bytes, written.length);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

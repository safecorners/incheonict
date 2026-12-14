import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync, openSync, readSync, closeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { openTiff, readTiffHeader } from '../scripts/lib/tiff.mjs';
import { ROOT } from '../scripts/lib/common.mjs';

const REAL_TIFF = join(ROOT, 'maps', 'raw', 'manual', 'ngii-ortho', '(B060)정사영상_2025_37611005.tif');

const TYPE_ASCII = 2;
const TYPE_SHORT = 3;
const TYPE_LONG = 4;
const TYPE_BYTES = { [TYPE_ASCII]: 1, [TYPE_SHORT]: 2, [TYPE_LONG]: 4 };

function pixelValue(col, row, channel) {
  return (col * 7 + row * 13 + channel * 101) % 256;
}

function syntheticPixels(width, height, samples = 3) {
  const data = new Uint8Array(width * height * samples);
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      for (let c = 0; c < samples; c++) data[(row * width + col) * samples + c] = pixelValue(col, row, c);
    }
  }
  return data;
}

function buildTiff({
  width, height, rowsPerStrip = 1, littleEndian = true, ifdAtEnd = true,
  samplesPerPixel = 3, bitsPerSample = 8, compression = 1, photometric = 2, planar = 1,
  extraTags = [], omitTags = [], stripByteCountDelta = 0, magic = 42,
}) {
  const bytesPerPixel = samplesPerPixel * (bitsPerSample / 8);
  const rowBytes = width * bytesPerPixel;
  const pixels = syntheticPixels(width, height, bytesPerPixel);
  const stripCount = Math.ceil(height / rowsPerStrip);
  const stripRows = Array.from({ length: stripCount }, (_, i) => Math.min(rowsPerStrip, height - i * rowsPerStrip));

  const tags = [
    [256, TYPE_LONG, [width]],
    [257, TYPE_LONG, [height]],
    [258, TYPE_SHORT, Array(samplesPerPixel).fill(bitsPerSample)],
    [259, TYPE_SHORT, [compression]],
    [262, TYPE_SHORT, [photometric]],
    [273, TYPE_LONG, Array(stripCount).fill(0)],
    [277, TYPE_SHORT, [samplesPerPixel]],
    [278, TYPE_LONG, [rowsPerStrip]],
    [279, TYPE_LONG, stripRows.map((rows) => rows * rowBytes + stripByteCountDelta)],
    [284, TYPE_SHORT, [planar]],
    [305, TYPE_ASCII, [...Buffer.from('test\0')]],
    ...extraTags,
  ].filter(([tag]) => !omitTags.includes(tag)).sort((a, b) => a[0] - b[0]);

  const ifdBytes = 2 + tags.length * 12 + 4;
  const overflowBytes = tags.reduce((sum, [, type, values]) => {
    const size = values.length * TYPE_BYTES[type];
    return sum + (size > 4 ? size + (size % 2) : 0);
  }, 0);
  const pixelOffset = ifdAtEnd ? 8 : 8 + ifdBytes + overflowBytes;
  const ifdOffset = ifdAtEnd ? 8 + pixels.length + (pixels.length % 2) : 8;
  const stripOffsetsTag = tags.find(([tag]) => tag === 273);
  if (stripOffsetsTag) stripOffsetsTag[2] = stripRows.map((_, i) => pixelOffset + i * rowsPerStrip * rowBytes);

  const total = 8 + ifdBytes + overflowBytes + pixels.length + (pixels.length % 2);
  const buf = Buffer.alloc(total);
  const u16 = (v, p) => (littleEndian ? buf.writeUInt16LE(v, p) : buf.writeUInt16BE(v, p));
  const u32 = (v, p) => (littleEndian ? buf.writeUInt32LE(v, p) : buf.writeUInt32BE(v, p));
  const writeValue = (type, v, p) => {
    if (type === TYPE_LONG) u32(v, p);
    else if (type === TYPE_SHORT) u16(v, p);
    else buf[p] = v;
  };

  buf.write(littleEndian ? 'II' : 'MM', 0, 'latin1');
  u16(magic, 2);
  u32(ifdOffset, 4);
  buf.set(pixels, pixelOffset);

  u16(tags.length, ifdOffset);
  let overflow = ifdOffset + ifdBytes;
  tags.forEach(([tag, type, values], i) => {
    const entry = ifdOffset + 2 + i * 12;
    u16(tag, entry);
    u16(type, entry + 2);
    u32(values.length, entry + 4);
    const size = values.length * TYPE_BYTES[type];
    let at = entry + 8;
    if (size > 4) {
      u32(overflow, entry + 8);
      at = overflow;
      overflow += size + (size % 2);
    }
    values.forEach((v, k) => writeValue(type, v, at + k * TYPE_BYTES[type]));
  });
  u32(0, ifdOffset + 2 + tags.length * 12);
  return buf;
}

function expectedWindow(width, { rowStart, rowEnd, colStart = 0, colEnd = width }) {
  const out = [];
  for (let row = rowStart; row < rowEnd; row++) {
    for (let col = colStart; col < colEnd; col++) {
      for (let c = 0; c < 3; c++) out.push(pixelValue(col, row, c));
    }
  }
  return Uint8Array.from(out);
}

let dir;
let fileCount = 0;
function writeTiff(options) {
  const path = join(dir, `t${fileCount++}.tif`);
  writeFileSync(path, buildTiff(options));
  return path;
}

function withTiff(path, fn) {
  const tiff = openTiff(path);
  try {
    return fn(tiff);
  } finally {
    tiff.close();
  }
}

before(() => {
  dir = mkdtempSync(join(tmpdir(), 'tiff-test-'));
});
after(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('readTiffHeader: 압축 없는 8비트 RGB 스트립 TIFF', () => {
  test('크기, 바이트 순서, 픽셀당 바이트, 행 바이트, 스트립 위치를 읽는다 (IFD가 파일 끝)', () => {
    const h = readTiffHeader(writeTiff({ width: 5, height: 4 }));
    assert.equal(h.width, 5);
    assert.equal(h.height, 4);
    assert.equal(h.littleEndian, true);
    assert.equal(h.bytesPerPixel, 3);
    assert.equal(h.rowBytes, 15);
    assert.equal(h.rowsPerStrip, 1);
    assert.deepEqual(h.stripOffsets, [8, 23, 38, 53]);
    assert.deepEqual(h.stripByteCounts, [15, 15, 15, 15]);
  });

  test('IFD가 픽셀 앞에 있어도 스트립 위치를 태그에서 읽는다', () => {
    const h = readTiffHeader(writeTiff({ width: 3, height: 2, ifdAtEnd: false }));
    assert.ok(h.stripOffsets[0] > 8);
    assert.equal(h.stripOffsets[1] - h.stripOffsets[0], 9);
  });

  test('빅 엔디언(MM)도 읽는다', () => {
    const h = readTiffHeader(writeTiff({ width: 6, height: 3, littleEndian: false }));
    assert.equal(h.littleEndian, false);
    assert.equal(h.width, 6);
    assert.equal(h.height, 3);
    assert.deepEqual(h.stripOffsets, [8, 26, 44]);
  });

  test('RowsPerStrip이 없으면 이미지 전체가 한 스트립이다', () => {
    const h = readTiffHeader(writeTiff({ width: 4, height: 3, rowsPerStrip: 3, omitTags: [278] }));
    assert.equal(h.rowsPerStrip, 3);
    assert.deepEqual(h.stripByteCounts, [36]);
  });
});

describe('openTiff().readWindow: 필요한 픽셀만 읽기', () => {
  test('지정한 행 범위의 픽셀을 행 우선, 픽셀당 3바이트로 돌려준다', () => {
    const path = writeTiff({ width: 5, height: 6 });
    withTiff(path, (tiff) => {
      const w = tiff.readWindow({ rowStart: 2, rowEnd: 5 });
      assert.equal(w.width, 5);
      assert.equal(w.height, 3);
      assert.equal(w.colStart, 0);
      assert.equal(w.rowStart, 2);
      assert.deepEqual(w.data, expectedWindow(5, { rowStart: 2, rowEnd: 5 }));
    });
  });

  test('열 범위를 주면 그 열만 잘라 돌려준다', () => {
    const path = writeTiff({ width: 7, height: 5 });
    withTiff(path, (tiff) => {
      const range = { rowStart: 1, rowEnd: 4, colStart: 2, colEnd: 6 };
      const w = tiff.readWindow(range);
      assert.equal(w.width, 4);
      assert.equal(w.height, 3);
      assert.equal(w.data.length, 4 * 3 * 3);
      assert.deepEqual(w.data, expectedWindow(7, range));
    });
  });

  test('빅 엔디언 파일도 같은 픽셀을 돌려준다', () => {
    const path = writeTiff({ width: 4, height: 4, littleEndian: false });
    withTiff(path, (tiff) => {
      assert.deepEqual(tiff.readWindow({ rowStart: 0, rowEnd: 4 }).data, expectedWindow(4, { rowStart: 0, rowEnd: 4 }));
    });
  });

  test('한 스트립에 여러 행이 들어도 스트립 경계를 넘어 정확히 읽는다', () => {
    const path = writeTiff({ width: 5, height: 7, rowsPerStrip: 3 });
    withTiff(path, (tiff) => {
      assert.equal(tiff.rowsPerStrip, 3);
      assert.deepEqual(tiff.stripByteCounts, [45, 45, 15]);
      const range = { rowStart: 1, rowEnd: 7, colStart: 1, colEnd: 4 };
      assert.deepEqual(tiff.readWindow(range).data, expectedWindow(5, range));
    });
  });

  test('빈 창이나 이미지 밖 창은 오류를 낸다', () => {
    const path = writeTiff({ width: 4, height: 4 });
    withTiff(path, (tiff) => {
      assert.throws(() => tiff.readWindow({ rowStart: 2, rowEnd: 2 }), /창/);
      assert.throws(() => tiff.readWindow({ rowStart: 0, rowEnd: 5 }), /창/);
      assert.throws(() => tiff.readWindow({ rowStart: -1, rowEnd: 2 }), /창/);
      assert.throws(() => tiff.readWindow({ rowStart: 0, rowEnd: 2, colStart: 3, colEnd: 5 }), /창/);
      assert.throws(() => tiff.readWindow({ rowStart: 0.5, rowEnd: 2 }), /창/);
    });
  });

  test('close 뒤에는 읽지 못한다', () => {
    const tiff = openTiff(writeTiff({ width: 2, height: 2 }));
    tiff.close();
    assert.throws(() => tiff.readWindow({ rowStart: 0, rowEnd: 1 }), /닫힌/);
  });
});

describe('지원하지 않는 형식은 원인 한 줄과 함께 멈춘다', () => {
  const rejects = (options, pattern) => {
    const path = writeTiff(options);
    assert.throws(() => readTiffHeader(path), (err) => {
      assert.match(err.message, pattern);
      assert.ok(err.message.includes(path), err.message);
      assert.ok(!err.message.includes('\n'), err.message);
      return true;
    });
  };

  test('TIFF가 아닌 파일', () => {
    const path = join(dir, 'not.tif');
    writeFileSync(path, Buffer.from('PK\x03\x04 not a tiff'));
    assert.throws(() => readTiffHeader(path), /TIFF가 아닙니다/);
  });

  test('BigTIFF', () => rejects({ width: 2, height: 2, magic: 43 }, /BigTIFF/));
  test('압축 TIFF (LZW, Compression 5)', () => rejects({ width: 2, height: 2, compression: 5 }, /압축.*Compression 5/));
  test('16비트 TIFF', () => rejects({ width: 2, height: 2, bitsPerSample: 16 }, /8비트.*BitsPerSample 16/));
  test('팔레트 TIFF (Photometric 3)', () => rejects({ width: 2, height: 2, samplesPerPixel: 1, photometric: 3 }, /RGB.*Photometric 3/));
  test('RGBA (SamplesPerPixel 4)', () => rejects({ width: 2, height: 2, samplesPerPixel: 4 }, /SamplesPerPixel 4/));
  test('planar (PlanarConfiguration 2)', () => rejects({ width: 2, height: 2, planar: 2 }, /PlanarConfiguration 2/));
  test('타일 TIFF', () => rejects({ width: 2, height: 2, extraTags: [[322, TYPE_LONG, [16]]] }, /타일/));
  test('StripOffsets가 없는 파일', () => rejects({ width: 2, height: 2, omitTags: [273] }, /StripOffsets/));
  test('스트립 바이트 수가 행 수와 맞지 않는 파일', () => rejects({ width: 2, height: 2, stripByteCountDelta: 1 }, /StripByteCounts/));
});

describe('받은 정사영상 (있을 때만)', () => {
  test('37611005: 9288 × 11532, RGB 8비트, 압축 없음, 작은 창이 픽셀당 3바이트', { skip: !existsSync(REAL_TIFF) && 'gitignore된 원본이 없음' }, () => {
    withTiff(REAL_TIFF, (tiff) => {
      assert.equal(tiff.width, 9288);
      assert.equal(tiff.height, 11532);
      assert.equal(tiff.bytesPerPixel, 3);
      assert.equal(tiff.rowsPerStrip, 1);
      assert.equal(tiff.stripOffsets[0], 8);

      const range = { rowStart: 5000, rowEnd: 5004, colStart: 4000, colEnd: 4010 };
      const w = tiff.readWindow(range);
      assert.equal(w.data.length, 4 * 10 * 3);

      const direct = Buffer.alloc(10 * 3);
      const fd = openSync(REAL_TIFF, 'r');
      try {
        readSync(fd, direct, 0, direct.length, 8 + (5003 * 9288 + 4000) * 3);
      } finally {
        closeSync(fd);
      }
      assert.deepEqual(Buffer.from(w.data.subarray(3 * 10 * 3)), direct);
    });
  });
});

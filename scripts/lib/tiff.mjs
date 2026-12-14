import { openSync, readSync, closeSync, fstatSync } from 'node:fs';

const CLASSIC_TIFF = 42;
const BIG_TIFF = 43;
const HEADER_BYTES = 8;
const IFD_ENTRY_BYTES = 12;
const INLINE_VALUE_BYTES = 4;

const TYPE_SHORT = 3;
const TYPE_LONG = 4;
const TYPE_BYTES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

const TAG = Object.freeze({
  imageWidth: 256,
  imageLength: 257,
  bitsPerSample: 258,
  compression: 259,
  photometric: 262,
  stripOffsets: 273,
  samplesPerPixel: 277,
  rowsPerStrip: 278,
  stripByteCounts: 279,
  planarConfiguration: 284,
});
const TILE_TAGS = [322, 323, 324, 325];

const SUPPORTED = Object.freeze({
  compression: 1,
  photometric: 2,
  samplesPerPixel: 3,
  bitsPerSample: 8,
  planarConfiguration: 1,
});

function tiffError(path, reason) {
  return new Error(`${path}: ${reason}`);
}

function shortReadError(path, position, length, bytesRead) {
  return tiffError(path, `파일이 짧습니다 (오프셋 ${position}에서 ${length} B 필요, ${bytesRead} B 읽음)`);
}

function readExactly(fd, path, position, length) {
  const buf = Buffer.alloc(length);
  const bytesRead = readSync(fd, buf, 0, length, position);
  if (bytesRead < length) throw shortReadError(path, position, length, bytesRead);
  return buf;
}

function byteOrderReaders(littleEndian) {
  return littleEndian
    ? { u16: (b, p) => b.readUInt16LE(p), u32: (b, p) => b.readUInt32LE(p) }
    : { u16: (b, p) => b.readUInt16BE(p), u32: (b, p) => b.readUInt32BE(p) };
}

function readByteOrder(fd, path) {
  const head = readExactly(fd, path, 0, HEADER_BYTES);
  const mark = head.toString('latin1', 0, 2);
  if (mark !== 'II' && mark !== 'MM') throw tiffError(path, `TIFF가 아닙니다 (바이트 순서 표시 ${JSON.stringify(mark)})`);
  const littleEndian = mark === 'II';
  const read = byteOrderReaders(littleEndian);
  const magic = read.u16(head, 2);
  if (magic === BIG_TIFF) throw tiffError(path, 'BigTIFF(43)는 지원하지 않습니다');
  if (magic !== CLASSIC_TIFF) throw tiffError(path, `TIFF가 아닙니다 (식별값 ${magic})`);
  return { littleEndian, read, ifdOffset: read.u32(head, 4) };
}

function readIfdEntries(fd, path, read, ifdOffset) {
  const count = read.u16(readExactly(fd, path, ifdOffset, 2), 0);
  const table = readExactly(fd, path, ifdOffset + 2, count * IFD_ENTRY_BYTES);
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    const at = i * IFD_ENTRY_BYTES;
    entries.set(read.u16(table, at), {
      type: read.u16(table, at + 2),
      count: read.u32(table, at + 4),
      field: table.subarray(at + 8, at + 8 + INLINE_VALUE_BYTES),
    });
  }
  return entries;
}

function tagReader(fd, path, read, entries) {
  return function values(tag) {
    const entry = entries.get(tag);
    if (!entry) return null;
    if (entry.type !== TYPE_SHORT && entry.type !== TYPE_LONG) throw tiffError(path, `태그 ${tag}의 형식 ${entry.type}은 정수(SHORT·LONG)가 아닙니다`);
    const size = entry.count * TYPE_BYTES[entry.type];
    const buf = size <= INLINE_VALUE_BYTES ? entry.field : readExactly(fd, path, read.u32(entry.field, 0), size);
    const readOne = entry.type === TYPE_SHORT ? read.u16 : read.u32;
    const step = TYPE_BYTES[entry.type];
    return Array.from({ length: entry.count }, (_, k) => readOne(buf, k * step));
  };
}

function requireTag(path, values, tag, name) {
  const found = values(tag);
  if (!found || found.length === 0) throw tiffError(path, `${name}(${tag}) 태그가 없습니다`);
  return found;
}

function checkSupportedFormat(path, values, entries) {
  const compression = (values(TAG.compression) ?? [1])[0];
  if (compression !== SUPPORTED.compression) throw tiffError(path, `압축 없는 TIFF(Compression 1)만 지원합니다 (Compression ${compression})`);
  const [photometric] = requireTag(path, values, TAG.photometric, 'PhotometricInterpretation');
  if (photometric !== SUPPORTED.photometric) throw tiffError(path, `RGB(Photometric 2)만 지원합니다 (Photometric ${photometric})`);
  const samplesPerPixel = (values(TAG.samplesPerPixel) ?? [1])[0];
  if (samplesPerPixel !== SUPPORTED.samplesPerPixel) throw tiffError(path, `RGB 채널 3개만 지원합니다 (SamplesPerPixel ${samplesPerPixel})`);
  const bits = values(TAG.bitsPerSample) ?? [1];
  if (bits.some((b) => b !== SUPPORTED.bitsPerSample)) throw tiffError(path, `8비트 채널만 지원합니다 (BitsPerSample ${bits.join(',')})`);
  const planar = (values(TAG.planarConfiguration) ?? [1])[0];
  if (planar !== SUPPORTED.planarConfiguration) throw tiffError(path, `chunky(PlanarConfiguration 1)만 지원합니다 (PlanarConfiguration ${planar})`);
  if (TILE_TAGS.some((tag) => entries.has(tag))) throw tiffError(path, '스트립 TIFF만 지원합니다 (타일 태그가 있습니다)');
  return { bytesPerPixel: samplesPerPixel * (SUPPORTED.bitsPerSample / 8) };
}

function checkStripLayout(path, { height, rowBytes, rowsPerStrip, stripOffsets, stripByteCounts, fileBytes }) {
  const stripCount = Math.ceil(height / rowsPerStrip);
  if (stripOffsets.length !== stripCount || stripByteCounts.length !== stripCount) {
    throw tiffError(path, `스트립 수가 맞지 않습니다 (StripOffsets ${stripOffsets.length}개, StripByteCounts ${stripByteCounts.length}개, 기대 ${stripCount}개)`);
  }
  for (let i = 0; i < stripCount; i++) {
    const expected = Math.min(rowsPerStrip, height - i * rowsPerStrip) * rowBytes;
    if (stripByteCounts[i] !== expected) throw tiffError(path, `StripByteCounts가 행 수와 맞지 않습니다 (스트립 ${i}: ${stripByteCounts[i]} B, 기대 ${expected} B)`);
    if (stripOffsets[i] + expected > fileBytes) throw tiffError(path, `스트립 ${i}가 파일 밖으로 나갑니다`);
  }
}

function parseHeader(fd, path) {
  const fileBytes = fstatSync(fd).size;
  const { littleEndian, read, ifdOffset } = readByteOrder(fd, path);
  if (ifdOffset < HEADER_BYTES || ifdOffset >= fileBytes) throw tiffError(path, `IFD 위치 ${ifdOffset}가 파일 밖입니다`);
  const entries = readIfdEntries(fd, path, read, ifdOffset);
  const values = tagReader(fd, path, read, entries);

  const { bytesPerPixel } = checkSupportedFormat(path, values, entries);
  const [width] = requireTag(path, values, TAG.imageWidth, 'ImageWidth');
  const [height] = requireTag(path, values, TAG.imageLength, 'ImageLength');
  const rowsPerStrip = Math.min((values(TAG.rowsPerStrip) ?? [height])[0], height);
  const stripOffsets = requireTag(path, values, TAG.stripOffsets, 'StripOffsets');
  const stripByteCounts = requireTag(path, values, TAG.stripByteCounts, 'StripByteCounts');
  const rowBytes = width * bytesPerPixel;
  checkStripLayout(path, { height, rowBytes, rowsPerStrip, stripOffsets, stripByteCounts, fileBytes });

  return { path, littleEndian, width, height, bytesPerPixel, rowBytes, rowsPerStrip, stripOffsets, stripByteCounts };
}

function checkWindow(header, { rowStart, rowEnd, colStart, colEnd }) {
  const inRange = (start, end, size) => Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start < end && end <= size;
  if (!inRange(rowStart, rowEnd, header.height) || !inRange(colStart, colEnd, header.width)) {
    throw tiffError(header.path, `읽을 창이 비었거나 이미지 밖입니다 (행 ${rowStart}~${rowEnd}, 열 ${colStart}~${colEnd}, 이미지 ${header.width} × ${header.height})`);
  }
}

function fileSegments(header, { rowStart, rowEnd, colStart, colEnd }) {
  const length = (colEnd - colStart) * header.bytesPerPixel;
  const segments = [];
  for (let row = rowStart; row < rowEnd; row++) {
    const strip = Math.floor(row / header.rowsPerStrip);
    const rowInStrip = row - strip * header.rowsPerStrip;
    const position = header.stripOffsets[strip] + rowInStrip * header.rowBytes + colStart * header.bytesPerPixel;
    const last = segments.at(-1);
    if (last && last.position + last.length === position) last.length += length;
    else segments.push({ position, length });
  }
  return segments;
}

function readWindowFrom(fd, header, { rowStart, rowEnd, colStart = 0, colEnd = header.width }) {
  const window = { rowStart, rowEnd, colStart, colEnd };
  checkWindow(header, window);
  const width = colEnd - colStart;
  const height = rowEnd - rowStart;
  const data = new Uint8Array(width * height * header.bytesPerPixel);
  let filled = 0;
  for (const { position, length } of fileSegments(header, window)) {
    const bytesRead = readSync(fd, data, filled, length, position);
    if (bytesRead < length) throw shortReadError(header.path, position, length, bytesRead);
    filled += length;
  }
  return { rowStart, colStart, width, height, data };
}

export function readTiffHeader(path) {
  const fd = openSync(path, 'r');
  try {
    return parseHeader(fd, path);
  } finally {
    closeSync(fd);
  }
}

export function openTiff(path) {
  let fd = openSync(path, 'r');
  let header;
  try {
    header = parseHeader(fd, path);
  } catch (err) {
    closeSync(fd);
    throw err;
  }
  return {
    ...header,
    readWindow(window) {
      if (fd === null) throw tiffError(path, '닫힌 TIFF입니다');
      return readWindowFrom(fd, header, window);
    },
    close() {
      if (fd !== null) closeSync(fd);
      fd = null;
    },
  };
}

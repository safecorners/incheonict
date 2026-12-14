import { writeFileSync } from 'node:fs';

const TYPE_SHORT = 3;
const TYPE_LONG = 4;
const TYPE_BYTES = { [TYPE_SHORT]: 2, [TYPE_LONG]: 4 };
const HEADER_BYTES = 8;
const IFD_ENTRY_BYTES = 12;
const CHANNELS = 3;

function tagList(width, height, rowBytes, pixelOffset) {
  return [
    [256, TYPE_LONG, [width]],
    [257, TYPE_LONG, [height]],
    [258, TYPE_SHORT, [8, 8, 8]],
    [259, TYPE_SHORT, [1]],
    [262, TYPE_SHORT, [2]],
    [273, TYPE_LONG, Array.from({ length: height }, (_, row) => pixelOffset + row * rowBytes)],
    [277, TYPE_SHORT, [CHANNELS]],
    [278, TYPE_LONG, [1]],
    [279, TYPE_LONG, Array(height).fill(rowBytes)],
    [284, TYPE_SHORT, [1]],
  ];
}

export function encodeRgbTiff({ width, height, data }) {
  const rowBytes = width * CHANNELS;
  if (data.length !== rowBytes * height) throw new Error(`픽셀 바이트 수가 ${width} × ${height} × 3과 다릅니다 (${data.length})`);
  const pixelOffset = HEADER_BYTES;
  const ifdOffset = pixelOffset + data.length + (data.length % 2);
  const tags = tagList(width, height, rowBytes, pixelOffset);
  const ifdBytes = 2 + tags.length * IFD_ENTRY_BYTES + 4;
  const overflowBytes = tags.reduce((sum, [, type, values]) => {
    const size = values.length * TYPE_BYTES[type];
    return sum + (size > 4 ? size + (size % 2) : 0);
  }, 0);
  const buf = Buffer.alloc(ifdOffset + ifdBytes + overflowBytes);
  buf.write('II', 0, 'latin1');
  buf.writeUInt16LE(42, 2);
  buf.writeUInt32LE(ifdOffset, 4);
  buf.set(data, pixelOffset);
  buf.writeUInt16LE(tags.length, ifdOffset);
  let overflow = ifdOffset + ifdBytes;
  tags.forEach(([tag, type, values], i) => {
    const entry = ifdOffset + 2 + i * IFD_ENTRY_BYTES;
    buf.writeUInt16LE(tag, entry);
    buf.writeUInt16LE(type, entry + 2);
    buf.writeUInt32LE(values.length, entry + 4);
    const size = values.length * TYPE_BYTES[type];
    let at = entry + 8;
    if (size > 4) {
      buf.writeUInt32LE(overflow, entry + 8);
      at = overflow;
      overflow += size + (size % 2);
    }
    values.forEach((v, k) => {
      if (type === TYPE_LONG) buf.writeUInt32LE(v, at + k * 4);
      else buf.writeUInt16LE(v, at + k * 2);
    });
  });
  buf.writeUInt32LE(0, ifdOffset + 2 + tags.length * IFD_ENTRY_BYTES);
  return buf;
}

export function paintRgbImage(width, height, paint) {
  const data = new Uint8Array(width * height * CHANNELS);
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) data.set(paint(col, row), (row * width + col) * CHANNELS);
  }
  return { width, height, data };
}

export function writeRgbTiff(path, image) {
  writeFileSync(path, encodeRgbTiff(image));
}

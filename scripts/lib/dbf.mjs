// 무의존성 dBASE III(.dbf) 파서. 레코드 길이가 고정이므로 번호로 바로 찾아 읽는다(파일 전체를 올리지 않음).
// 문자 필드는 CP949로 디코딩하고, 빈 문자열을 채운 NUL(\0)과 공백을 함께 잘라낸다.
import { open } from 'node:fs/promises';

const decoder = new TextDecoder('euc-kr');
const TRIM_RE = /^[\s\0]+|[\s\0]+$/g;

export function parseDbfHeader(buf) {
  const count = buf.readUInt32LE(4);
  const headerLen = buf.readUInt16LE(8);
  const recordLen = buf.readUInt16LE(10);
  const fields = [];
  let offset = 1; // 레코드 첫 바이트는 삭제 표시
  for (let p = 32; p + 32 <= headerLen && buf[p] !== 0x0d; p += 32) {
    const name = buf.toString('latin1', p, p + 11).replace(/\0.*$/s, '');
    const field = { name, type: String.fromCharCode(buf[p + 11]), len: buf[p + 16], dec: buf[p + 17], offset };
    fields.push(field);
    offset += field.len;
  }
  if (offset !== recordLen) throw new Error(`DBF 필드 길이 합(${offset})이 레코드 길이(${recordLen})와 다릅니다`);
  return { count, headerLen, recordLen, fields };
}

function decodeField(bytes, type) {
  const s = (type === 'C' ? decoder.decode(bytes) : bytes.toString('latin1')).replace(TRIM_RE, '');
  if (type === 'N' || type === 'F') {
    if (s === '' || s.includes('*')) return null; // 빈 값, 자릿수 넘침
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  }
  return s;
}

// 레코드 버퍼 하나를 { deleted, values }로. names를 주면 그 필드만 디코딩한다.
export function decodeRecord(rec, header, names = null) {
  const values = {};
  const fields = names ? names.map((n) => header.fields.find((f) => f.name === n) ?? missing(n)) : header.fields;
  for (const f of fields) values[f.name] = decodeField(rec.subarray(f.offset, f.offset + f.len), f.type);
  return { deleted: rec[0] === 0x2a, values };
}

function missing(name) {
  throw new Error(`DBF에 ${name} 필드가 없습니다`);
}

export async function openDbf(path) {
  const fh = await open(path, 'r');
  const head = Buffer.alloc(32);
  await fh.read(head, 0, 32, 0);
  const full = Buffer.alloc(head.readUInt16LE(8));
  await fh.read(full, 0, full.length, 0);
  const header = parseDbfHeader(full);
  const rec = Buffer.alloc(header.recordLen);
  return {
    header,
    async read(index, names = null) {
      if (!(index >= 0 && index < header.count)) throw new Error(`DBF 레코드 번호 ${index}가 범위(0~${header.count - 1}) 밖입니다`);
      await fh.read(rec, 0, header.recordLen, header.headerLen + index * header.recordLen);
      return decodeRecord(rec, header, names);
    },
    close: () => fh.close(),
  };
}

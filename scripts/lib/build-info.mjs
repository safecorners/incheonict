import { open } from 'node:fs/promises';

export function buildInfo(html) {
  const m = /<meta name="build" content="([^"]*)">/.exec(html);
  if (!m) throw new Error('빌드 결과에 <meta name="build">가 없습니다. scripts/build.mjs로 다시 빌드하세요');
  return JSON.parse(m[1].replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
}

export const BUILD_META_HEAD_BYTES = 64 * 1024;

export async function readBuildInfo(path) {
  const file = await open(path);
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(BUILD_META_HEAD_BYTES), 0, BUILD_META_HEAD_BYTES, 0);
    return buildInfo(buffer.subarray(0, bytesRead).toString('utf8'));
  } finally {
    await file.close();
  }
}

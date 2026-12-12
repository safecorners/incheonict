import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { sameExceptGeneratedAt } from '../scripts/compare-processed.mjs';

describe('정제 결과 비교 (meta.generatedAt 제외 바이트 비교)', () => {
  test('generatedAt만 다르면 같다', () => {
    const a = '{"meta":{"source":"osm","generatedAt":"2026-12-12T11:41:25+09:00","count":1},"x":[1]}\n';
    const b = '{"meta":{"source":"osm","generatedAt":"2026-12-13T09:00:00+09:00","count":1},"x":[1]}\n';
    assert.equal(sameExceptGeneratedAt(a, b), true);
  });

  test('다른 바이트가 하나라도 있으면 다르다', () => {
    const a = '{"meta":{"generatedAt":"2026-12-12T11:41:25+09:00"},"x":[1]}\n';
    const b = '{"meta":{"generatedAt":"2026-12-12T11:41:25+09:00"},"x":[2]}\n';
    assert.equal(sameExceptGeneratedAt(a, b), false);
  });

  test('줄바꿈·공백이 달라도 다르다 (바이트 비교)', () => {
    assert.equal(sameExceptGeneratedAt('{"a":1}\n', '{"a": 1}\n'), false);
  });

  test('generatedAt이 아닌 시각 필드(fetchedAt)는 비교 대상이다', () => {
    const a = '{"meta":{"fetchedAt":"2026-12-12T10:00:00+09:00","generatedAt":"x"}}';
    const b = '{"meta":{"fetchedAt":"2026-12-12T10:00:01+09:00","generatedAt":"y"}}';
    assert.equal(sameExceptGeneratedAt(a, b), false);
  });
});

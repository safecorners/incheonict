import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createWireStage } from '../src/layers/wire-stage.js';

function recordingStage() {
  const scene = new Set();
  const stage = createWireStage({
    attach: (k) => { scene.add(k); return k; },
    detach: (k) => scene.delete(k),
  });
  return { scene, stage };
}

describe('createWireStage (단계 3 와이어의 수명)', () => {
  test('보여 준 와이어를 조각마다 하나씩 거둔다', () => {
    const { scene, stage } = recordingStage();
    stage.show(0, {});
    stage.show(1, {});
    stage.drop(0);
    assert.deepEqual([...scene], [1]);
  });

  test('같은 조각을 두 번 보여 주지 않고, 없는 조각을 거둬도 괜찮다', () => {
    const { scene, stage } = recordingStage();
    assert.equal(stage.show(2, {}), true);
    assert.equal(stage.show(2, {}), false);
    stage.drop(7);
    assert.deepEqual([...scene], [2]);
  });

  test('close는 남은 와이어를 모두 거둔다', () => {
    const { scene, stage } = recordingStage();
    stage.show(0, {});
    stage.show(1, {});
    stage.close();
    assert.equal(scene.size, 0);
  });

  test('close 뒤에 도착한 와이어는 보여 주지 않는다 (면이 다 올라간 뒤 큐에 남은 와이어)', () => {
    const { scene, stage } = recordingStage();
    stage.close();
    assert.equal(stage.show(3, {}), false);
    assert.equal(scene.size, 0);
  });
});

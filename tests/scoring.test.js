import assert from 'node:assert/strict';
import test from 'node:test';
import { settle, tunForHuxi } from '../miniprogram/shared/rules/scoring.js';
import { normalizeSettings } from '../server/src/room-logic.js';

const sixRules = (overrides = {}) => ({ mode: 'six', seats: 4, minimum: 6, sixNames: true, ...overrides });
const tenRules = (overrides = {}) => ({ mode: 'ten', seats: 3, minimum: 10, ...overrides });
const fifteenRules = (overrides = {}) => ({ mode: 'fifteen', seats: 3, minimum: 15, ...overrides });
const hu = (red, huxi) => ({ red, huxi });
const offer = (kind, source) => ({ kind, source });

test('六胡抢名堂：黑胡、点胡、小红（8–9 红）、大红（10 红起）倍率', () => {
  const cases = [
    [0, [['黑胡', 5]]],
    [1, [['点胡', 3]]],
    [2, [['平胡', 1]]],
    [7, [['平胡', 1]]],
    [8, [['小红', 3]]],
    [9, [['小红', 3]]],
    [10, [['大红', 5]]],
    [13, [['大红', 5]]]
  ];
  for (const [red, expected] of cases) {
    const result = settle(2, offer('discard', 1), hu(red, 6), sixRules());
    assert.deepEqual(result.names, expected, `红字 ${red} 张`);
  }
});

test('六胡抢名堂：自摸 ×2 且命中即连乘', () => {
  const result = settle(1, offer('draw', 1), hu(8, 6), sixRules());
  assert.deepEqual(result.names, [['小红', 3], ['自摸', 2]]);
  assert.equal(result.tun, 1);
  assert.deepEqual(result.delta, [-6, 18, -6, -6]);

  const plain = settle(1, offer('draw', 1), hu(3, 6), sixRules());
  assert.deepEqual(plain.names, [['自摸', 2]]);
  assert.deepEqual(plain.delta, [-2, 6, -2, -2]);
});

test('六胡抢名堂：天胡、地胡 ×5 可与红字名堂叠加', () => {
  const sky = settle(0, offer('opening', 0), hu(10, 6), sixRules());
  assert.equal(sky.openingName, '天胡');
  assert.deepEqual(sky.names, [['大红', 5], ['天胡', 5]]);
  assert.deepEqual(sky.delta, [75, -25, -25, -25]);

  const earth = settle(2, offer('opening', 0), hu(0, 6), sixRules());
  assert.equal(earth.openingName, '地胡');
  assert.deepEqual(earth.names, [['黑胡', 5], ['地胡', 5]]);
  assert.deepEqual(earth.delta, [-25, -25, 75, -25]);
});

test('六胡抢关闭名堂：不翻倍，只按囤数计分', () => {
  const rules = sixRules({ sixNames: false });
  const discard = settle(2, offer('discard', 1), hu(8, 6), rules);
  assert.deepEqual(discard.names, []);
  assert.equal(discard.tun, 1);
  assert.deepEqual(discard.delta, [0, -3, 3, 0]);

  const selfDraw = settle(1, offer('draw', 1), hu(8, 6), rules);
  assert.deepEqual(selfDraw.names, []);
  assert.deepEqual(selfDraw.delta, [-1, 3, -1, -1]);

  const opening = settle(0, offer('opening', 0), hu(10, 6), rules);
  assert.deepEqual(opening.names, []);
  assert.equal(opening.openingName, '天胡');
  assert.deepEqual(opening.delta, [3, -1, -1, -1]);
});

test('十胡卡、十五胡：自摸改为 ×2，红字名堂保持十红 ×2 / 十三红 ×5', () => {
  assert.equal(tunForHuxi(10, tenRules()), 3);
  const tenSelf = settle(1, offer('draw', 1), hu(2, 10), tenRules());
  assert.deepEqual(tenSelf.names, [['自摸', 2]]);
  assert.equal(tenSelf.tun, 3);
  assert.deepEqual(tenSelf.delta, [-6, 12, -6]);

  const tenRed = settle(2, offer('discard', 1), hu(10, 10), tenRules());
  assert.deepEqual(tenRed.names, [['十红', 2]]);
  assert.deepEqual(tenRed.delta, [0, -12, 12]);

  const tenBigRed = settle(2, offer('discard', 1), hu(13, 10), tenRules());
  assert.deepEqual(tenBigRed.names, [['十三红', 5]]);

  const fifteenSelf = settle(1, offer('draw', 1), hu(2, 15), fifteenRules());
  assert.deepEqual(fifteenSelf.names, [['自摸', 2]]);
  assert.equal(fifteenSelf.tun, 1);
  assert.deepEqual(fifteenSelf.delta, [-2, 4, -2]);

  const fifteenRed = settle(2, offer('discard', 1), hu(10, 15), fifteenRules());
  assert.deepEqual(fifteenRed.names, [['十红', 2]]);
  assert.deepEqual(fifteenRed.delta, [0, -4, 4]);
});

test('放炮：所有分都由放炮人一人出；自摸和胡墩牌各家均摊', () => {
  const discard = settle(2, offer('discard', 1), hu(8, 6), sixRules());
  assert.deepEqual(discard.delta, [0, -9, 9, 0]);

  const drawnByOther = settle(2, offer('draw', 1), hu(3, 6), sixRules());
  assert.deepEqual(drawnByOther.names, [['平胡', 1]]);
  assert.deepEqual(drawnByOther.delta, [-1, -1, 3, -1]);
});

test('房间设置：六胡抢名堂默认开启，可手动关闭', () => {
  assert.equal(normalizeSettings('six', {}).sixNames, true);
  assert.equal(normalizeSettings('six', { sixNames: false }).sixNames, false);
  assert.equal(normalizeSettings('ten', {}).sixNames, true);
});

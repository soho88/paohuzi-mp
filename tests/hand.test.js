import assert from 'node:assert/strict';
import test from 'node:test';
import { arrangeHand, createHandLayout, handColumnGroup, moveHandCard } from '../miniprogram/shared/hand.js';
import { ownForcedMeld, responses } from '../miniprogram/shared/rules/actions.js';
import { patterns } from '../miniprogram/shared/rules/cards.js';

const columnsOf = (hand, oneFiveTen = false) =>
  createHandLayout(hand, patterns(oneFiveTen)).map(column => column.map(({ card }) => card));

test('自动理牌：提、坎、顺子、对子按类别排列，同类按牌值升序', () => {
  const hand = [0, 0, 0, 0, 2, 2, 2, 5, 5, 1, 6, 9];
  assert.deepEqual(columnsOf(hand), [[0, 0, 0, 0], [2, 2, 2], [1, 6, 9], [5, 5]]);
});

test('自动理牌：二七十优先于一二三，剩余牌组成两张搭子', () => {
  const hand = [0, 1, 2, 6, 9];
  assert.deepEqual(columnsOf(hand), [[1, 6, 9], [0, 2]]);
});

test('自动理牌：绞、大小同点数、相邻两张与隔一张都会成摞', () => {
  assert.deepEqual(columnsOf([4, 4, 14]), [[4, 4, 14]]);
  assert.deepEqual(columnsOf([4, 14]), [[4, 14]]);
  assert.deepEqual(columnsOf([4, 5]), [[4, 5]]);
  assert.deepEqual(columnsOf([4, 6]), [[4, 6]]);
});

test('自动理牌：三连优先成组，剩余杂项按牌值升序每 3 张一摞并排在最后', () => {
  const hand = [3, 8, 5, 6, 7];
  assert.deepEqual(columnsOf(hand), [[5, 6, 7], [3, 8]]);
});

test('自动理牌：一五十开关会影响一五十组与搭子', () => {
  assert.deepEqual(columnsOf([0, 4, 9], true), [[0, 4, 9]]);
  const layout = createHandLayout([0, 4, 9], patterns(true));
  assert.equal(handColumnGroup(layout[0], patterns(true)).type, '吃');
  assert.deepEqual(columnsOf([0, 4, 9, 5], true), [[0, 4, 9], [5]]);
  assert.deepEqual(columnsOf([0, 4, 9, 5], false), [[4, 5], [0, 9]]);
  assert.equal(handColumnGroup(createHandLayout([0, 4, 9], patterns(false))[0], patterns(false)), null);
});

test('自动理牌：三个及以上一样的牌固定放在最左边', () => {
  assert.deepEqual(columnsOf([0, 1, 2, 5, 5, 5]), [[5, 5, 5], [0, 1, 2]]);
});

test('自动理牌：能成对的牌放左边，散牌放在最右边', () => {
  assert.deepEqual(columnsOf([9, 9, 9, 0, 0, 3, 7]), [[9, 9, 9], [0, 0], [3, 7]]);
});

test('自动理牌：三同 → 三连 → 两连 → 散牌的顺序', () => {
  const hand = [11, 11, 11, 5, 6, 7, 0, 0, 3];
  assert.deepEqual(columnsOf(hand), [[11, 11, 11], [5, 6, 7], [0, 0], [3]]);
});

test('自动理牌：三同牌在最左边并按胡息从大到小排序', () => {
  const hand = [0, 0, 0, 0, 10, 10, 10, 10, 11, 11, 11, 2, 2, 2];
  assert.deepEqual(
    columnsOf(hand),
    [[10, 10, 10, 10], [0, 0, 0, 0], [11, 11, 11], [2, 2, 2]]
  );
});

test('拖动理牌：三张及以上同牌不能拖到其他列、新增列，也不能被其他牌插入', () => {
  const layout = [
    [{ id: 0, card: 5 }, { id: 1, card: 5 }, { id: 2, card: 5 }],
    [{ id: 3, card: 0 }]
  ];
  assert.equal(moveHandCard(layout, { column: 0, index: 0 }, { newColumn: true, column: 2 }), layout);
  assert.equal(moveHandCard(layout, { column: 0, index: 0 }, { column: 1, index: 0 }), layout);
  assert.equal(moveHandCard(layout, { column: 1, index: 0 }, { column: 0, index: 0 }), layout);
});

test('拖动理牌：普通手牌仍可换位与新增列', () => {
  const layout = [
    [{ id: 0, card: 0 }, { id: 1, card: 1 }],
    [{ id: 2, card: 5 }]
  ];
  const moved = moveHandCard(layout, { column: 0, index: 1 }, { newColumn: true, column: 1 });
  assert.deepEqual(moved.map(column => column.map(tile => tile.id)), [[0], [1], [2]]);
});

test('自动理牌：麻将模式仍沿用原有整理逻辑', () => {
  const result = arrangeHand([0, 0, 4, 5], patterns(false), true);
  assert.equal(result.stacks.length > 0, true);
});

test('玩法规则：摸到第4张同牌会强制成提/跑，不会留在手牌里', () => {
  const rules = {
    seats: 4, mode: 'six', minimum: 6, oneFiveTen: false,
    discardHu: true, openMelds: true, patterns: patterns(false)
  };
  const player = {
    hand: [5, 5, 5, 0], groups: [],
    passedChi: new Set(), passedPeng: new Set(), ownDiscards: [], chongpao: false
  };
  const forced = ownForcedMeld(player, 5);
  assert.equal(forced.type, '提');
  assert.equal(forced.forced, true);
  assert.deepEqual(forced.cards, [5, 5, 5]);
  const options = responses(player, 0, { card: 5, source: 0, kind: 'draw' }, rules);
  assert.deepEqual(options.map(option => option.type), ['提']);
  assert.equal(options[0].forced, true);
});

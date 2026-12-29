import assert from 'node:assert/strict';
import test from 'node:test';
import { chooseAction } from '../server/src/shared/ai/player.js';
import {
  applyAction, autoStep, joinRoom, leaveRoom, newRoom, roundFromRoom, setReady, startByOwner
} from '../server/src/room-logic.js';
import { OPENING_STAGES, buildEatChoices, buildOpening, buildTableView, displayOrder, MODE_INFO } from '../miniprogram/utils/view.js';
import { cardName } from '../server/src/shared/rules/cards.js';

function makePlayingRoom(mode, settings = {}, humans = 1) {
  const owner = 'user_view_owner';
  const room = newRoom({ mode, settings, profile: { nickname: '房主' }, ownerOpenid: owner });
  room.id = 'room_view_test';
  room.code = '1234';
  const uids = [owner];
  for (let index = 1; index < humans; index++) {
    const uid = `user_view_${index}`;
    joinRoom(room, uid, { nickname: `家人${index}` });
    setReady(room, uid, true);
    uids.push(uid);
  }
  startByOwner(room, owner, () => 0.42);
  return { room, uids };
}

test('牌桌视图：座位按逆时针排布，自己的手牌可见，其他家只显示牌背', () => {
  const { room } = makePlayingRoom('six', {}, 4);
  const view = buildTableView(room, { myUid: 'user_view_owner', myScore: 0 });
  assert.ok(view);
  assert.equal(view.mode, 'six');
  assert.equal(view.ruleText, '6胡起 · 一五十 关 · 放炮胡 开 · 明提明偎 · 名堂 开');
  assert.equal(view.me.pos, 'me');
  assert.deepEqual(view.seats.map(seat => seat.pos), ['right-bottom', 'right-top', 'left']);
  assert.equal(view.seats.length, 3);
  assert.equal(view.me.handStacks.length > 0, true);
  assert.ok(view.me.handStacks.every((stack, stackIndex) => stack.index === stackIndex
    && stack.tiles.every((tile, tileIndex) => tile.index === tileIndex)));
  assert.ok(view.me.handStacks.every(stack => stack.tiles.every(tile => tile.face && tile.face !== '◆')));
  assert.ok(view.seats.every(seat => seat.revealedTiles.length === 0));
  assert.equal(view.center.deckCount, room.state.deck.length);
  assert.equal(view.controls.buttons.length + (view.controls.canDiscard ? 1 : 0) + (view.controls.waitingText ? 1 : 0) > 0, true);
  assert.equal(MODE_INFO.six.seats, 4);
  assert.deepEqual(displayOrder(1, 3), [1, 0, 2]);
  assert.equal(view.me.avatar, '', '未设置头像时显示名字首字');
});

test('牌桌视图：电脑牌友头像用本地 jpg 相对路径，并给出行动箭头角度', () => {
  const { room, uids } = makePlayingRoom('ten', {}, 1);
  const view = buildTableView(room, { myUid: uids[0], myScore: 0 });
  assert.equal(view.seats.length, 2);
  assert.equal(view.ruleText, '10胡起 · 一五十 关 · 放炮胡 开 · 明提明偎');
  assert.ok(view.seats.every(seat => seat.avatar.startsWith('../../assets/avatars/tablemates/')
    && seat.avatar.endsWith('.jpg')));
  assert.equal(typeof view.center.arrowAngle, 'number');
});

test('牌桌视图：打完整局后生成结算数据，积分变化之和为零', () => {
  const { room, uids } = makePlayingRoom('ten', {}, 1);
  let guard = 0;
  while (room.status === 'playing' && guard++ < 4000) {
    const round = roundFromRoom(room);
    if (round.phase === 'finished') break;
    const seat = room.seats[round.seat];
    const autoDraw = round.phase === 'draw' && round.options.every(option => option.type === '摸');
    const forced = round.phase === 'opening-ti' || round.phase === 'last-draw' || autoDraw
      || Boolean(round.options[0]?.forced);
    if (seat.isAI || forced) {
      assert.ok(autoStep(room), '电脑、摸牌或强制动作应自动推进一步');
      continue;
    }
    assert.equal(seat.isAI, false, '轮到真人时才由真人操作');
    const action = chooseAction(round);
    const index = round.options.indexOf(action);
    applyAction(room, uids[0], index >= 0 ? index : 0);
  }
  assert.equal(room.status, 'finished');
  const view = buildTableView(room, { myUid: uids[0], myScore: -3 });
  assert.equal(view.finished, true);
  assert.equal(view.me.showRevealed, true);
  assert.ok(view.me.revealedTiles.length > 0);
  assert.ok(view.settlement);
  assert.equal(view.settlement.deltas.length, 3);
  assert.equal(view.settlement.deltas.reduce((sum, item) => sum + item.value, 0), 0);
  assert.equal(view.settlement.readyText, '0/1 已准备');
  assert.equal(view.review, false);

  const review = buildTableView(room, { myUid: uids[0], myScore: -3, review: true });
  assert.equal(review.center.reviewDeck.length, room.state.deck.length);
});

test('牌桌视图：碰跑偎提胡大字特效映射到对应素材名', () => {
  const { room } = makePlayingRoom('six', {}, 4);
  const round = roundFromRoom(room);
  const targetSeat = 1;
  const expectations = { 碰: 'peng', 跑: 'pao', 偎: 'wei', 提: 'ti', 胡: 'hu' };
  for (const [type, key] of Object.entries(expectations)) {
    round.events.push({ type, seat: targetSeat, card: 1 });
    room.state = round.toSave();
    const view = buildTableView(room, { myUid: 'user_view_owner', myScore: 0 });
    const target = view.seats.find(seat => seat.seat === targetSeat);
    assert.ok(target, '应能按座位找到对应玩家');
    assert.equal(target.callout, type);
    assert.equal(target.calloutType, key);
    round.events.pop();
  }
});

test('牌桌视图：自己的偎/提只亮1张，碰全亮', () => {
  const { room, uids } = makePlayingRoom('six', {}, 2);
  const round = roundFromRoom(room);
  round.players[0].groups = [
    { type: '偎', cards: [5, 5, 5], offeredCard: 5 },
    { type: '碰', cards: [1, 1, 1], offeredCard: 1 },
    { type: '提', cards: [2, 2, 2, 2], offeredCard: 2 }
  ];
  round.players[1].groups = [
    { type: '偎', cards: [6, 6, 6], offeredCard: 6 },
    { type: '提', cards: [3, 3, 3, 3], offeredCard: 3 }
  ];
  room.state = round.toSave();
  const view = buildTableView(room, { myUid: uids[0], myScore: 0 });
  const hiddenOf = meld => meld.tiles.map(tile => tile.hidden);
  assert.deepEqual(hiddenOf(view.me.melds.find(meld => meld.type === '偎')), [false, true, true]);
  assert.deepEqual(hiddenOf(view.me.melds.find(meld => meld.type === '碰')), [false, false, false]);
  assert.deepEqual(hiddenOf(view.me.melds.find(meld => meld.type === '提')), [false, true, true, true]);
  const other = view.seats.find(seat => seat.seat === 1);
  assert.deepEqual(hiddenOf(other.melds.find(meld => meld.type === '偎')), [false, true, true]);
  assert.deepEqual(hiddenOf(other.melds.find(meld => meld.type === '提')), [false, true, true, true]);
});

test('牌桌视图：主动离开的座位显示离线托管，普通电脑不显示', () => {
  const { room, uids } = makePlayingRoom('ten', {}, 2);
  leaveRoom(room, uids[1]);
  const view = buildTableView(room, { myUid: uids[0], myScore: 0 });
  const managed = view.seats.find(seat => seat.seat === 1);
  assert.equal(managed.managed, true);
  assert.equal(managed.isAI, true);
  const aiSeat = view.seats.find(seat => seat.seat === 2);
  assert.equal(aiSeat.managed, false);
  assert.equal(view.me.managed, false);
});

test('牌桌视图：放炮胡在结算中显示放炮人与放炮标记', () => {
  const { room, uids } = makePlayingRoom('six', {}, 2);
  const round = roundFromRoom(room);
  const seats = room.seats.length;
  const delta = Array(seats).fill(0);
  delta[0] = 6;
  delta[1] = -6;
  round.phase = 'finished';
  round.result = {
    winner: 0,
    hu: { huxi: 6, red: 2, groups: [], loose: [], special: null },
    tun: 1,
    names: [['平胡', 1]],
    offer: { source: 1, kind: 'discard', card: 0 },
    delta,
    openingName: null
  };
  room.status = 'finished';
  room.state = round.toSave();
  const view = buildTableView(room, { myUid: uids[0], myScore: 0 });
  assert.ok(view.settlement);
  assert.ok(view.settlement.tags.includes(`放炮 · ${room.seats[1].nickname}`));
  const discarder = view.settlement.deltas.find(item => item.seat === 1);
  assert.equal(discarder.isDiscarder, true);
  assert.equal(view.settlement.deltas.some(item => item.seat !== 1 && item.isDiscarder), false);
});

test('开局动画数据：分阶段给出对家、亮张和自己的手牌', () => {
  const { room } = makePlayingRoom('six', {}, 4);
  const round = roundFromRoom(room);
  assert.deepEqual(OPENING_STAGES.map(stage => stage.key), ['shuffle', 'deal', 'reveal', 'sort']);
  const shuffle = buildOpening(room, round, 0, 0);
  assert.equal(shuffle.stage, 'shuffle');
  assert.equal(shuffle.modeName, '六胡抢');
  assert.equal(shuffle.opponents.length, 3);
  assert.equal(shuffle.opponents.filter(seat => seat.isDealer).length, 1);
  assert.equal(shuffle.flyCards.length, 4 * 5);
  assert.equal(shuffle.openingCard.face, cardName(round.opening));
  assert.equal(shuffle.myTiles.length, round.players[0].hand.length);
  assert.ok(shuffle.opponents.every(seat => seat.backs.length > 0));
  const sort = buildOpening(room, round, 0, 3);
  assert.equal(sort.stage, 'sort');
  assert.equal(sort.stageLabel, '理牌');
  assert.ok(sort.myTiles.every(tile => tile.face && tile.face !== '◆'));
});

test('吃法选择：多组吃法带来源标记', () => {
  const { room } = makePlayingRoom('ten', {}, 1);
  const round = roundFromRoom(room);
  // 直接构造一个带吃选项的回合状态用于检查视图函数
  round.phase = 'response';
  round.offer = { source: 1, card: 3, kind: 'draw' };
  round.options = [
    { type: '吃', cards: [1, 2], groups: [[1, 2, 3]], priority: 5 },
    { type: '吃', cards: [1, 2, 6], groups: [[1, 2, 3], [6, 6, 6]], priority: 5 },
    { type: '过' }
  ];
  const choices = buildEatChoices(round);
  assert.equal(choices.length, 2);
  assert.equal(choices[0].rows.length, 1);
  assert.equal(choices[0].rows[0].groups.length, 1);
  assert.equal(choices[0].rows[0].groups[0].tiles.some(tile => tile.source), true);
  assert.ok(choices[0].label.startsWith('接四'));
  assert.equal(choices[1].rows[0].groups.length, 2);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chooseAction } from '../server/src/shared/ai/player.js';
import { RoomService } from '../server/src/room-service.js';
import { autoDelay, pendingHuman, roundFromRoom } from '../server/src/room-logic.js';

function makeClient(service, uid) {
  const conn = {
    uid,
    roomId: '',
    messages: [],
    send(message) { conn.messages.push(message); }
  };
  service.connect(conn);
  return conn;
}

function send(service, conn, message) {
  service.handleMessage(conn, JSON.stringify(message));
}

function errorsSince(conn, mark) {
  return conn.messages.slice(mark).filter(message => message.type === 'error');
}

function sendOk(service, conn, message) {
  const mark = conn.messages.length;
  send(service, conn, message);
  const errors = errorsSince(conn, mark);
  assert.deepEqual(errors, [], `${message.type} 不应报错`);
}

function lastRoom(conn) {
  for (let index = conn.messages.length - 1; index >= 0; index--) {
    if (conn.messages[index].type === 'room') return conn.messages[index].room;
  }
  return null;
}

function createRoom(service, owner, mode, settings = {}, extra = {}) {
  const mark = owner.messages.length;
  send(service, owner, { type: 'create', mode, settings, profile: { nickname: '房主' }, ...extra });
  const joined = owner.messages.slice(mark).find(message => message.type === 'joined');
  assert.ok(joined, '应当收到 joined');
  return joined;
}

function joinRoom(service, conn, code, nickname) {
  const mark = conn.messages.length;
  send(service, conn, { type: 'join', code, profile: { nickname } });
  const joined = conn.messages.slice(mark).find(message => message.type === 'joined');
  assert.ok(joined, `${nickname} 应当加入成功`);
  return joined;
}

async function settleAuto(service, room) {
  for (let i = 0; i < 2000; i++) {
    if (room.status !== 'playing') return;
    const round = roundFromRoom(room);
    if (round.phase === 'finished') return;
    const seat = room.seats[round.seat];
    const autoDraw = round.phase === 'draw' && round.options.every(option => option.type === '摸');
    const forced = round.phase === 'opening-ti' || round.phase === 'last-draw' || autoDraw
      || Boolean(round.options[0]?.forced);
    if (seat && !seat.isAI && !forced) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  throw new Error('自动推进超时');
}

async function playUntilFinished(service, connByUid) {
  const room = [...service.rooms.values()][0];
  let steps = 0;
  for (;;) {
    await settleAuto(service, room);
    if (room.status !== 'playing') return room;
    const round = roundFromRoom(room);
    if (round.phase === 'finished') return room;
    const seat = room.seats[round.seat];
    assert.ok(seat && !seat.isAI, `不应停在电脑或空座位：${round.phase}`);
    const conn = connByUid.get(seat.openid);
    assert.ok(conn, '等待中的座位必须有连接');
    const action = chooseAction(round);
    const found = round.options.indexOf(action);
    sendOk(service, conn, { type: 'act', index: found >= 0 ? found : 0 });
    assert.ok(stepGuard(++steps), '牌局推进步数异常');
  }
}

function stepGuard(steps) {
  if (steps > 4000) throw new Error('牌局推进步数过多');
  return true;
}

function makeService(extra = {}) {
  return new RoomService({ offlineDelay: 60000, turnDelay: 60000, openingDelay: 0, ...extra });
}

test('六胡抢四人联机：建房、加入、准备、开局、打完整局、再来一局', async () => {
  const service = makeService({ turnDelay: 0 });
  const uidA = 'user_owner_a';
  const uidB = 'user_join_b';
  const uidC = 'user_join_c';
  const uidD = 'user_join_d';
  const owner = makeClient(service, uidA);
  const b = makeClient(service, uidB);
  const c = makeClient(service, uidC);
  const d = makeClient(service, uidD);
  const connByUid = new Map([[uidA, owner], [uidB, b], [uidC, c], [uidD, d]]);

  const created = createRoom(service, owner, 'six');
  assert.match(created.code, /^\d{4}$/);
  joinRoom(service, b, created.code, '二叔');
  joinRoom(service, c, created.code, '三婶');
  joinRoom(service, d, created.code, '四哥');

  let room = lastRoom(owner);
  assert.equal(room.seats.length, 4);
  assert.equal(room.status, 'waiting');
  assert.ok(room.seats.every(seat => seat.online));

  // 未全部准备时不能开始
  const mark = owner.messages.length;
  send(service, owner, { type: 'start' });
  assert.ok(errorsSince(owner, mark).some(error => error.error.includes('准备')));

  for (const conn of [b, c, d]) sendOk(service, conn, { type: 'ready', ready: true });
  sendOk(service, owner, { type: 'start' });
  room = lastRoom(owner);
  assert.equal(room.status, 'playing');
  assert.equal(room.roundNo, 1);
  assert.ok(room.state);

  await playUntilFinished(service, connByUid);
  room = lastRoom(owner);
  assert.equal(room.status, 'finished');
  assert.ok(room.state.result);
  assert.equal(room.state.result.delta.reduce((sum, value) => sum + value, 0), 0);
  assert.ok(room.seats.every(seat => !seat.ready), '结算后需要重新准备');

  for (const conn of [owner, b, c, d]) sendOk(service, conn, { type: 'ready', ready: true });
  room = lastRoom(owner);
  assert.equal(room.status, 'playing');
  assert.equal(room.roundNo, 2);
  service.close();
});

test('电脑出牌节奏符合模拟真人节奏', () => {
  const phase = (name, action = { type: '出' }) => ({ phase: name, options: [action] });
  assert.equal(autoDelay(phase('draw'), () => 0), 950);
  assert.equal(autoDelay(phase('draw'), () => 1), 1600);
  assert.equal(autoDelay(phase('discard'), () => 0), 1800);
  assert.equal(autoDelay(phase('discard'), () => 1), 3500);
  assert.equal(autoDelay(phase('response'), () => 0), 1150);
  assert.equal(autoDelay(phase('response'), () => 1), 1800);
  assert.equal(autoDelay(phase('discard', { type: '过', forced: true }), () => 0.5), 650);
  assert.equal(autoDelay(phase('last-draw'), () => 0.5), 1200);
});

test('自己摸牌由服务端自动完成，不需要手动点摸牌', async () => {
  const service = makeService({ turnDelay: 10, openingDelay: 0 });
  const owner = makeClient(service, 'user_owner_auto_draw');
  createRoom(service, owner, 'six');
  sendOk(service, owner, { type: 'start' });
  let sawHumanDraw = false;
  for (let i = 0; i < 2000 && !sawHumanDraw; i++) {
    const room = [...service.rooms.values()][0];
    if (room.status !== 'playing') break;
    const round = roundFromRoom(room);
    const seat = room.seats[round.seat];
    if (round.phase === 'draw' && seat && !seat.isAI) {
      sawHumanDraw = true;
      const before = round.events.length;
      assert.equal(pendingHuman(room), null, '摸牌阶段不应等真人点击');
      // 不发任何动作，服务端应当自己摸牌并继续推进
      await new Promise(resolve => setTimeout(resolve, 180));
      const afterRoom = [...service.rooms.values()][0];
      const afterRound = roundFromRoom(afterRoom);
      const progressed = afterRoom.status !== 'playing' || afterRound.phase !== 'draw'
        || afterRound.seat !== round.seat || afterRound.events.length > before;
      assert.ok(progressed, '不点摸牌服务端也应自动摸牌并继续');
      break;
    }
    if (seat && !seat.isAI && pendingHuman(room) !== null) {
      assert.notEqual(round.phase, 'draw', '轮到真人决策时不应停在摸牌阶段');
      let index = 0;
      if (round.phase === 'discard') {
        const action = chooseAction(round);
        const found = round.options.indexOf(action);
        index = found >= 0 ? found : 0;
      } else {
        const pass = round.options.findIndex(option => option.type === '过');
        index = pass >= 0 ? pass : 0;
      }
      sendOk(service, owner, { type: 'act', index });
    }
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.equal(sawHumanDraw, true, '应当观察到轮到真人自动摸牌');
  service.close();
});

test('十胡卡三人桌：两人加一个电脑补位也能开局', () => {
  const service = makeService();
  const owner = makeClient(service, 'user_owner_ten');
  const b = makeClient(service, 'user_join_ten');
  const created = createRoom(service, owner, 'ten');
  joinRoom(service, b, created.code, '二叔');
  sendOk(service, b, { type: 'ready', ready: true });
  sendOk(service, owner, { type: 'start' });
  const room = lastRoom(owner);
  assert.equal(room.status, 'playing');
  assert.equal(room.seats.length, 3);
  assert.equal(room.seats.filter(seat => seat.isAI).length, 1);
  service.close();
});

test('十五胡和麻雀牌玩法都能开局', () => {
  for (const [mode, humanCount] of [['fifteen', 2], ['mahjong', 3]]) {
    const service = makeService();
    const conns = Array.from({ length: humanCount }, (_, index) => makeClient(service, `user_${mode}_${index}`));
    const created = createRoom(service, conns[0], mode, { mahjongSeats: 3, oneFiveTen: false });
    for (const conn of conns.slice(1)) joinRoom(service, conn, created.code, '家人');
    for (const conn of conns.slice(1)) sendOk(service, conn, { type: 'ready', ready: true });
    sendOk(service, conns[0], { type: 'start' });
    const room = lastRoom(conns[0]);
    assert.equal(room.status, 'playing', `${mode} 应当正常开局`);
    assert.equal(room.seats.length, 3);
    assert.equal(room.state.rules.mode, mode);
    service.close();
  }
});

test('单人打电脑：电脑按节奏逐步行动并单独广播，轮到真人后停下等待', async () => {
  const service = makeService({ turnDelay: 15, openingDelay: 0 });
  const owner = makeClient(service, 'user_owner_ai_pace');
  createRoom(service, owner, 'six');
  sendOk(service, owner, { type: 'start' });
  const startMark = owner.messages.length;
  for (let guard = 0; guard < 40; guard++) {
    let room = [...service.rooms.values()][0];
    for (let i = 0; i < 200 && room.status === 'playing' && pendingHuman(room) === null; i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
      room = [...service.rooms.values()][0];
    }
    if (room.status !== 'playing') break;
    const round = roundFromRoom(room);
    let index = 0;
    if (round.phase === 'discard') {
      const action = chooseAction(round);
      const found = round.options.indexOf(action);
      index = found >= 0 ? found : 0;
    } else if (round.phase !== 'draw') {
      const pass = round.options.findIndex(option => option.type === '过');
      index = pass >= 0 ? pass : 0;
    }
    sendOk(service, owner, { type: 'act', index });
    await new Promise(resolve => setTimeout(resolve, 40));
    const count = owner.messages.slice(startMark).filter(message => message.type === 'room').length;
    if (count >= 4) break;
  }
  const rooms = owner.messages.slice(startMark)
    .filter(message => message.type === 'room')
    .map(message => message.room);
  assert.ok(rooms.length >= 3, '电脑每个动作都应单独广播给客户端');
  for (let i = 1; i < rooms.length; i++) {
    const before = rooms[i - 1].state.events.length;
    const after = rooms[i].state.events.length;
    assert.ok(after <= before + 1, '一次广播最多推进一个动作');
  }
  const current = [...service.rooms.values()][0];
  if (current.status === 'playing' && pendingHuman(current) !== null) {
    const beforeWait = owner.messages.length;
    await new Promise(resolve => setTimeout(resolve, 100));
    const later = owner.messages.slice(beforeWait).filter(message => message.type === 'room');
    assert.equal(later.length, 0, '轮到真人操作后电脑不能继续行动');
  }
  service.close();
});

test('对局中离开由电脑接管，重新连接可以接回座位', () => {
  const service = makeService();
  const owner = makeClient(service, 'user_owner_leave');
  const b = makeClient(service, 'user_join_leave');
  const created = createRoom(service, owner, 'ten');
  joinRoom(service, b, created.code, '二叔');
  sendOk(service, b, { type: 'ready', ready: true });
  sendOk(service, owner, { type: 'start' });
  let room = lastRoom(owner);
  assert.equal(room.status, 'playing');

  sendOk(service, b, { type: 'leave' });
  room = lastRoom(owner);
  assert.equal(room.seats.some(seat => seat.isAI), true, '离开的座位应变成电脑');
  assert.equal(room.seats.some(seat => seat.humanOpenid === 'user_join_leave'), true);

  // 重新连接并接回座位
  const b2 = makeClient(service, 'user_join_leave');
  sendOk(service, b2, { type: 'rejoin', roomId: room.id, profile: { nickname: '二叔' } });
  room = lastRoom(owner);
  assert.equal(room.seats.filter(seat => !seat.isAI).length, 2);
  service.close();
});

test('房主可以把离线玩家换成电脑，也可解散房间', () => {
  const service = makeService();
  const owner = makeClient(service, 'user_owner_kick');
  const b = makeClient(service, 'user_join_kick');
  const created = createRoom(service, owner, 'ten');
  joinRoom(service, b, created.code, '二叔');
  sendOk(service, b, { type: 'ready', ready: true });
  sendOk(service, owner, { type: 'start' });
  let room = lastRoom(owner);
  const seatOfB = room.seats.findIndex(seat => seat.openid === 'user_join_kick');
  const bMark = b.messages.length;
  sendOk(service, owner, { type: 'kick', seat: seatOfB });
  room = lastRoom(owner);
  assert.equal(room.seats[seatOfB].isAI, true);
  assert.ok(b.messages.slice(bMark).some(message => message.type === 'kicked'));
  assert.equal(lastRoom(owner).status, room.status);

  sendOk(service, owner, { type: 'dissolve' });
  assert.equal(service.rooms.size, 0);
  assert.ok(owner.messages.some(message => message.type === 'dissolved'));
  service.close();
});

test('掉线玩家轮到时由电脑代打，牌局不会卡住', async () => {
  const service = makeService({ offlineDelay: 30, turnDelay: 10 });
  const owner = makeClient(service, 'user_owner_offline');
  const b = makeClient(service, 'user_join_offline');
  const created = createRoom(service, owner, 'ten');
  joinRoom(service, b, created.code, '二叔');
  sendOk(service, b, { type: 'ready', ready: true });
  sendOk(service, owner, { type: 'start' });
  let room = lastRoom(owner);
  const round = roundFromRoom(room);
  const activeSeat = room.seats[round.seat];
  const activeConn = activeSeat.openid === 'user_owner_offline' ? owner : b;

  service.handleClose(activeConn);
  await new Promise(resolve => setTimeout(resolve, 200));
  const after = [...service.rooms.values()][0];
  assert.ok(after, '房间仍然存在');
  const nextRound = roundFromRoom(after);
  assert.ok(
    after.status === 'finished' || nextRound.seat !== round.seat || nextRound.phase !== round.phase || nextRound.events.length > round.events.length,
    '掉线座位应当被电脑代打推进'
  );
  service.close();
});

test('离开等待中的房间会移交房主，房间存档可恢复', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'paohuzi-'));
  const dataFile = path.join(dir, 'rooms.json');
  try {
    const service = makeService({ dataFile });
    const owner = makeClient(service, 'user_owner_handover');
    const b = makeClient(service, 'user_join_handover');
    const created = createRoom(service, owner, 'ten');
    joinRoom(service, b, created.code, '二叔');
    sendOk(service, owner, { type: 'leave' });
    const room = lastRoom(b);
    assert.equal(room.ownerOpenid, 'user_join_handover');
    service.close();

    const saved = JSON.parse(readFileSync(dataFile, 'utf8'));
    assert.equal(saved.rooms.length, 1);
    const reloaded = makeService({ dataFile });
    assert.equal(reloaded.rooms.size, 1);
    reloaded.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

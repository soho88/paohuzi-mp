import { chooseAction } from './shared/ai/player.js';
import { tablemates } from './shared/data/tablemates.js';
import { cutDeck, shuffledDeck } from './shared/game/deck.js';
import { MahjongRound } from './shared/game/mahjong-round.js';
import { Round } from './shared/game/state-machine.js';
import { presets } from './shared/rules/presets.js';

export const MODES = Object.keys(presets);

// 玩家需要自己决策的阶段；其余阶段（摸牌、强制动作、电脑行动）由服务端定时逐步推进
const HUMAN_DECISION_PHASES = ['discard', 'response', 'after-meld', 'claim'];

export function capacityOf(mode, settings = {}) {
  if (mode === 'mahjong') {
    return Math.min(5, Math.max(3, Math.floor(Number(settings.mahjongSeats) || presets.mahjong.seats)));
  }
  return presets[mode].seats;
}

export function normalizeSettings(mode, input = {}) {
  return {
    mode,
    oneFiveTen: input.oneFiveTen === true,
    discardHu: input.discardHu !== false,
    openMelds: input.openMelds !== false,
    sixNames: input.sixNames !== false,
    mahjongSeats: Math.min(5, Math.max(3, Math.floor(Number(input.mahjongSeats) || 3)))
  };
}

export function cleanProfile(profile = {}, fallback = {}) {
  const nickname = String(profile.nickname ?? fallback.nickname ?? '牌友').trim().slice(0, 12) || '牌友';
  const avatar = typeof profile.avatar === 'string' && profile.avatar.length < 500 ? profile.avatar : (fallback.avatar ?? '');
  return { nickname, avatar };
}

function humanSeat(openid, profile) {
  const { nickname, avatar } = cleanProfile(profile);
  return { openid, nickname, avatar, isAI: false, ready: false, tablemateId: -1, humanOpenid: '' };
}

function pickTablemateId(room, random) {
  const used = new Set(room.seats.map(seat => seat.tablemateId).filter(id => id >= 0));
  const available = tablemates.map((_, id) => id).filter(id => !used.has(id));
  if (!available.length) return -1;
  return available.splice(Math.floor(random() * available.length), 1)[0];
}

export function newRoom({ mode, settings, profile, ownerOpenid, now = Date.now() }) {
  if (!MODES.includes(mode)) throw new Error('未知玩法');
  const normalized = normalizeSettings(mode, settings);
  const owner = { ...humanSeat(ownerOpenid, profile), ready: true };
  return {
    code: '',
    mode,
    settings: normalized,
    capacity: capacityOf(mode, normalized),
    status: 'waiting',
    ownerOpenid,
    seats: [owner],
    roundNo: 0,
    state: null,
    version: 0,
    createdAt: now,
    updatedAt: now
  };
}

export function findHumanSeat(room, openid) {
  return room.seats.findIndex(seat => seat.openid === openid && !seat.isAI);
}

export function joinRoom(room, openid, profile) {
  const existing = room.seats.findIndex(seat => seat.openid === openid);
  if (existing >= 0) return existing;
  if (room.status !== 'waiting') throw new Error('房间已经开局了，等下一局再加入');
  if (room.seats.length >= room.capacity) throw new Error('房间已经坐满了');
  room.seats.push(humanSeat(openid, profile));
  return room.seats.length - 1;
}

export function rejoinRoom(room, openid, profile) {
  let index = room.seats.findIndex(seat => seat.openid === openid);
  if (index >= 0) return index;
  index = room.seats.findIndex(seat => seat.isAI && seat.humanOpenid === openid);
  if (index >= 0) {
    const seat = room.seats[index];
    const { nickname, avatar } = cleanProfile(profile ?? {}, seat);
    Object.assign(seat, { isAI: false, openid, humanOpenid: '', nickname, avatar: avatar || seat.avatar, ready: false });
    return index;
  }
  if (room.status === 'waiting') return joinRoom(room, openid, profile);
  throw new Error('你已不在这个房间里');
}

export function fillSeatsWithAI(room, random = Math.random) {
  while (room.seats.length < room.capacity) {
    const tablemateId = pickTablemateId(room, random);
    room.seats.push({
      openid: '',
      nickname: tablemateId >= 0 ? tablemates[tablemateId] : '电脑',
      avatar: '',
      isAI: true,
      ready: true,
      tablemateId,
      humanOpenid: ''
    });
  }
}

export function roundFromRoom(room) {
  if (!room.state) throw new Error('还没有开局');
  return room.state.rules.mode === 'mahjong' ? MahjongRound.fromSave(room.state) : Round.fromSave(room.state);
}

// 当前是否轮到真人做决定（电脑、强制动作、开局提牌、黄庄等由服务端自动推进）
export function pendingHuman(room) {
  if (room.status !== 'playing' || !room.state) return null;
  const round = roundFromRoom(room);
  if (round.phase === 'finished') return null;
  const action = round.options && round.options[0];
  if (!action) return null;
  if (round.phase === 'opening-ti' || round.phase === 'last-draw') return null;
  if (action.forced) return null;
  if (!HUMAN_DECISION_PHASES.includes(round.phase)) return null;
  const seat = room.seats[round.seat];
  if (!seat || seat.isAI) return null;
  return round.seat;
}

// 自动走一步：电脑行动、摸牌，或者强制的动作（提牌、黄庄、开局天胡等）
export function autoStep(room) {
  if (room.status !== 'playing' || !room.state) return null;
  const round = roundFromRoom(room);
  if (round.phase === 'finished') return null;
  const action = round.options && round.options[0];
  if (!action) return null;
  const seat = room.seats[round.seat];
  if (!seat) return null;
  let chosen = null;
  if (round.phase === 'opening-ti' || round.phase === 'last-draw' || action.forced || round.phase === 'draw') chosen = action;
  else if (seat.isAI) chosen = chooseAction(round);
  else return null;
  round.act(chosen);
  room.state = round.toSave();
  if (round.phase === 'finished') finishRoom(room);
  return { round, action: chosen };
}

// 出牌节奏：模拟真人操作节奏：
// 出牌 1.8~3.5s、摸牌 0.95~1.6s、其他 1.15~1.8s、最后一张 1.2s、强制动作 0.65s
export function autoDelay(round, random = Math.random) {
  if (round.phase === 'last-draw') return 1200;
  const action = round.options && round.options[0];
  if (action && action.forced) return 650;
  const [minimum, maximum] = round.phase === 'discard' ? [1800, 3500]
    : round.phase === 'draw' ? [950, 1600] : [1150, 1800];
  return minimum + random() * (maximum - minimum);
}

function finishRoom(room) {
  room.status = 'finished';
  for (const seat of room.seats) seat.ready = seat.isAI;
}

function nextDealerOf(room, fallback = 0) {
  const state = room.state;
  const result = state?.result;
  return result?.nextDealer ?? result?.winner ?? state?.dealer ?? fallback;
}

export function startRound(room, { random = Math.random, dealer } = {}) {
  if (!room.seats.length) throw new Error('房间里还没有玩家');
  fillSeatsWithAI(room, random);
  if (room.seats.length !== room.capacity) throw new Error('人数不匹配');
  const gameSettings = { ...room.settings, mode: room.mode };
  const Game = room.mode === 'mahjong' ? MahjongRound : Round;
  const dealerSeat = dealer ?? (room.roundNo === 0 ? Math.floor(random() * room.seats.length) : nextDealerOf(room));
  const deck = cutDeck(shuffledDeck(random), random);
  const round = new Game(gameSettings, dealerSeat, random, deck, { deferOpening: false });
  room.roundNo += 1;
  room.roundStartedAt = Date.now();
  room.state = round.toSave();
  room.status = round.phase === 'finished' ? 'finished' : 'playing';
  for (const seat of room.seats) seat.ready = seat.isAI;
  return round;
}

function allHumansReady(room) {
  const humans = room.seats.filter(seat => !seat.isAI);
  return humans.length > 0 && humans.every(seat => seat.ready);
}

export function setReady(room, openid, ready, random = Math.random) {
  if (!['waiting', 'finished'].includes(room.status)) throw new Error('牌局进行中');
  const index = findHumanSeat(room, openid);
  if (index < 0) throw new Error('你不在这个房间里');
  if (room.status === 'waiting' && room.ownerOpenid === openid) {
    room.seats[index].ready = true;
    return index;
  }
  room.seats[index].ready = Boolean(ready);
  if (room.status === 'finished' && allHumansReady(room)) {
    startRound(room, { random, dealer: nextDealerOf(room) });
  }
  return index;
}

export function startByOwner(room, openid, random = Math.random) {
  if (room.status !== 'waiting') throw new Error('牌局已经开始了');
  if (room.ownerOpenid !== openid) throw new Error('只有房主可以开始游戏');
  if (!room.seats.every(seat => seat.isAI || seat.ready)) throw new Error('还有家人没准备');
  fillSeatsWithAI(room, random);
  return startRound(room, { random });
}

export function updateSettings(room, openid, settings) {
  if (room.status !== 'waiting') throw new Error('开局后不能修改玩法');
  if (room.ownerOpenid !== openid) throw new Error('只有房主可以修改玩法');
  const normalized = normalizeSettings(room.mode, settings);
  const capacity = capacityOf(room.mode, normalized);
  if (room.seats.length > capacity) throw new Error('当前人数超过所选人数');
  room.settings = normalized;
  room.capacity = capacity;
  return room.settings;
}

export function applyAction(room, openid, index) {
  if (room.status !== 'playing' || !room.state) throw new Error('牌局不在进行中');
  const seatIndex = findHumanSeat(room, openid);
  if (seatIndex < 0) throw new Error('你不在这个牌局里');
  const round = roundFromRoom(room);
  if (round.phase === 'finished') throw new Error('本局已经结束');
  if (round.seat !== seatIndex) throw new Error('还没轮到你');
  if (!HUMAN_DECISION_PHASES.includes(round.phase)) throw new Error('当前动作由系统自动执行');
  const action = round.options[Number(index)];
  if (!action) throw new Error('这个动作已经失效了');
  if (action.forced) throw new Error('当前动作由系统自动执行');
  round.act(action);
  room.state = round.toSave();
  if (round.phase === 'finished') finishRoom(room);
  return round;
}

export function leaveRoom(room, openid, random = Math.random) {
  const index = findHumanSeat(room, openid);
  if (index < 0) throw new Error('你不在这个房间里');
  if (room.status === 'waiting') {
    room.seats.splice(index, 1);
    if (!room.seats.length) return { dissolve: true };
    if (room.ownerOpenid === openid) {
      const nextOwner = room.seats.find(seat => !seat.isAI) ?? room.seats[0];
      room.ownerOpenid = nextOwner.openid;
      nextOwner.ready = true;
    }
    return { dissolve: false };
  }
  // 对局中或结算后离开：由电脑接管这个位置，牌局可以继续
  const seat = room.seats[index];
  seat.isAI = true;
  seat.openid = '';
  seat.humanOpenid = openid;
  seat.ready = true;
  if (seat.tablemateId < 0) seat.tablemateId = pickTablemateId(room, random);
  if (!room.seats.some(item => !item.isAI)) return { dissolve: true };
  if (room.status === 'finished' && allHumansReady(room)) {
    startRound(room, { random, dealer: nextDealerOf(room) });
  }
  return { dissolve: false };
}

// 返回当前正在等待真人决策的座位；没有真人需要决策时返回 null
export function waitingHuman(room) {
  return pendingHuman(room);
}

// 把某个位置的玩家换成电脑（等待中的房间直接移出）；房主可以请出任何玩家，其他玩家只能换掉已掉线的家人
export function kickSeat(room, openid, seatIndex, random = Math.random, allowAnyone = false) {
  if (!allowAnyone && room.ownerOpenid !== openid) throw new Error('只有房主可以请出玩家');
  const seat = room.seats[seatIndex];
  if (!seat) throw new Error('没有这个位置');
  const self = findHumanSeat(room, openid);
  if (seatIndex === self) throw new Error('不能请出自己');
  if (seat.isAI) throw new Error('这个位置已经是电脑了');
  if (room.status === 'waiting') {
    room.seats.splice(seatIndex, 1);
    return { dissolve: false };
  }
  seat.isAI = true;
  seat.openid = '';
  seat.humanOpenid = '';
  seat.ready = true;
  if (seat.tablemateId < 0) seat.tablemateId = pickTablemateId(room, random);
  if (room.status === 'finished' && allHumansReady(room)) {
    startRound(room, { random, dealer: nextDealerOf(room) });
  }
  return { dissolve: false };
}

// 掉线或超时后，用电脑策略替该座位走一步
export function autoPlaySeat(room, seatIndex) {
  if (room.status !== 'playing' || !room.state) return false;
  const round = roundFromRoom(room);
  if (round.phase === 'finished' || round.seat !== seatIndex) return false;
  const seat = room.seats[seatIndex];
  if (!seat || seat.isAI) return false;
  const action = chooseAction(round);
  if (!round.options.includes(action)) return false;
  round.act(action);
  room.state = round.toSave();
  if (round.phase === 'finished') finishRoom(room);
  return true;
}

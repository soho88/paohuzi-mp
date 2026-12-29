import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  MODES, applyAction, autoDelay, autoPlaySeat, autoStep, cleanProfile, joinRoom, kickSeat, leaveRoom, newRoom,
  pendingHuman, rejoinRoom, roundFromRoom, setReady, startByOwner, updateSettings
} from './room-logic.js';

const UID_RE = /^[A-Za-z0-9_-]{6,64}$/;
const MAX_ROOMS = 200;
const STALE_MS = 7 * 24 * 3600 * 1000;
const QUICK_CHATS = ['快点出牌', '打得好', '等等我', '手气不错', '新年快乐', '再来一局'];

export class RoomService {
  constructor({ dataFile = '', offlineDelay = 15000, turnDelay = null, openingDelay = 4200, now = () => Date.now() } = {}) {
    this.dataFile = dataFile;
    this.offlineDelay = offlineDelay;
    this.turnDelay = turnDelay;
    this.openingDelay = openingDelay;
    this.now = now;
    this.rooms = new Map();
    this.connections = new Map();
    this.turnTimers = new Map();
    this.autoHumans = new Map();
    this.saveTimer = null;
    this.load();
    for (const room of this.rooms.values()) this.scheduleTurn(room);
  }

  load() {
    if (!this.dataFile || !existsSync(this.dataFile)) return;
    try {
      const raw = JSON.parse(readFileSync(this.dataFile, 'utf8'));
      const cutoff = this.now() - STALE_MS;
      for (const room of raw.rooms || []) {
        if (!room?.id || !Array.isArray(room.seats) || (room.updatedAt || 0) < cutoff) continue;
        this.rooms.set(room.id, room);
      }
    } catch (error) {
      console.warn('读取房间存档失败：', error.message);
    }
  }

  persist() {
    if (!this.dataFile) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveNow(), 300);
    this.saveTimer.unref?.();
  }

  saveNow() {
    if (!this.dataFile) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    try {
      mkdirSync(path.dirname(this.dataFile), { recursive: true });
      writeFileSync(this.dataFile, JSON.stringify({ rooms: [...this.rooms.values()] }));
    } catch (error) {
      console.warn('保存房间数据失败：', error.message);
    }
  }

  close() {
    clearTimeout(this.saveTimer);
    for (const timer of this.turnTimers.values()) clearTimeout(timer);
    this.turnTimers.clear();
    this.autoHumans.clear();
    this.saveNow();
  }

  // ---------- 连接管理 ----------

  connect(conn) {
    if (conn.uid && UID_RE.test(conn.uid)) this.bindUid(conn, conn.uid);
  }

  bindUid(conn, uid) {
    const value = String(uid || '').trim();
    if (!UID_RE.test(value)) throw new Error('用户标识无效');
    if (conn.uid && conn.uid !== value) this.unbind(conn);
    conn.uid = value;
    if (!this.connections.has(value)) this.connections.set(value, new Set());
    this.connections.get(value).add(conn);
  }

  unbind(conn) {
    if (!conn.uid) return;
    const set = this.connections.get(conn.uid);
    if (!set) return;
    set.delete(conn);
    if (!set.size) this.connections.delete(conn.uid);
  }

  isOnline(roomId, uid) {
    if (!uid) return false;
    for (const conn of this.connections.get(uid) || []) {
      if (conn.roomId === roomId) return true;
    }
    return false;
  }

  roomConnections(roomId) {
    const list = [];
    for (const set of this.connections.values()) {
      for (const conn of set) {
        if (conn.roomId === roomId) list.push(conn);
      }
    }
    return list;
  }

  send(conn, message) {
    try {
      conn.send(message);
    } catch {
      // 单个连接发送失败不影响其他人
    }
  }

  handleClose(conn) {
    this.unbind(conn);
    const room = conn.roomId ? this.rooms.get(conn.roomId) : null;
    conn.roomId = '';
    if (room) this.broadcast(room);
  }

  // ---------- 房间快照与广播 ----------

  snapshot(room) {
    const pendingSeat = pendingHuman(room);
    let autoPlaySeat = null;
    if (pendingSeat !== null) {
      const seat = room.seats[pendingSeat];
      if (seat && !seat.isAI && !this.isOnline(room.id, seat.openid)) autoPlaySeat = pendingSeat;
    }
    return {
      ...room,
      seats: room.seats.map(seat => ({
        ...seat,
        online: seat.isAI ? true : this.isOnline(room.id, seat.openid)
      })),
      autoPlaySeat
    };
  }

  broadcast(room) {
    const message = { type: 'room', room: this.snapshot(room) };
    for (const conn of this.roomConnections(room.id)) this.send(conn, message);
    this.scheduleTurn(room);
    this.persist();
  }

  clearTurn(roomId) {
    const timer = this.turnTimers.get(roomId);
    if (timer) clearTimeout(timer);
    this.turnTimers.delete(roomId);
  }

  // 轮到真人的决定就停下等操作，
  // 电脑、强制动作按节奏一步一步推进，每一步都广播，客户端才能看到对家出牌和报牌
  scheduleTurn(room) {
    this.clearTurn(room.id);
    if (this.rooms.get(room.id) !== room) return;
    if (room.status !== 'playing' || !room.state) return;
    let round;
    try {
      round = roundFromRoom(room);
    } catch {
      return;
    }
    if (round.phase === 'finished') return;

    const pendingSeat = pendingHuman(room);
    if (pendingSeat !== null) {
      const seat = room.seats[pendingSeat];
      if (!seat || seat.isAI) return;
      const autoSet = this.autoHumans.get(room.id);
      if (this.isOnline(room.id, seat.openid)) {
        autoSet?.delete(seat.openid);
        return;
      }
      const auto = Boolean(autoSet && autoSet.has(seat.openid));
      const delay = auto
        ? (this.turnDelay !== null ? Number(this.turnDelay) : 520)
        : this.offlineDelay;
      const timer = setTimeout(() => {
        this.turnTimers.delete(room.id);
        const current = this.rooms.get(room.id);
        if (!current || current.status !== 'playing') return;
        const seatNow = pendingHuman(current);
        if (seatNow === null) {
          this.broadcast(current);
          return;
        }
        const currentSeat = current.seats[seatNow];
        if (!currentSeat || currentSeat.isAI) {
          this.broadcast(current);
          return;
        }
        if (this.isOnline(current.id, currentSeat.openid)) return;
        if (!this.autoHumans.has(current.id)) this.autoHumans.set(current.id, new Set());
        this.autoHumans.get(current.id).add(currentSeat.openid);
        if (autoPlaySeat(current, seatNow)) this.broadcast(current);
        else this.scheduleTurn(current);
      }, Math.max(0, delay));
      timer.unref?.();
      this.turnTimers.set(room.id, timer);
      return;
    }

    const openingLeft = round.events && round.events.length === 0
      ? Math.max(0, this.openingDelay - (Date.now() - (room.roundStartedAt || 0)))
      : 0;
    let delay = this.turnDelay !== null ? Number(this.turnDelay) : autoDelay(round);
    if (!Number.isFinite(delay)) delay = 0;
    delay = Math.max(delay, openingLeft, 40);
    const timer = setTimeout(() => {
      this.turnTimers.delete(room.id);
      const current = this.rooms.get(room.id);
      if (!current || current.status !== 'playing') return;
      const result = autoStep(current);
      if (result) this.broadcast(current);
      else this.scheduleTurn(current);
    }, delay);
    timer.unref?.();
    this.turnTimers.set(room.id, timer);
  }

  // ---------- 消息处理 ----------

  handleMessage(conn, raw) {
    let msg;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : String(raw));
    } catch {
      return this.send(conn, { type: 'error', error: '消息格式错误' });
    }
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'ping') return this.send(conn, { type: 'pong' });
    try {
      if (msg.type === 'hello') {
        this.bindUid(conn, msg.uid);
        return this.send(conn, { type: 'hello' });
      }
      if (!conn.uid) throw new Error('连接还没有初始化，请稍后重试');
      this.dispatch(conn, msg);
    } catch (error) {
      this.send(conn, { type: 'error', error: error?.message || '操作失败', request: msg.type });
    }
  }

  dispatch(conn, msg) {
    const uid = conn.uid;
    switch (msg.type) {
      case 'create': {
        if (!MODES.includes(msg.mode)) throw new Error('未知玩法');
        if (this.rooms.size >= MAX_ROOMS) this.cleanupRooms();
        if (this.rooms.size >= MAX_ROOMS) throw new Error('房间太多了，稍后再试');
        const room = newRoom({
          mode: msg.mode,
          settings: msg.settings,
          profile: cleanProfile(msg.profile || {}),
          ownerOpenid: uid,
          now: this.now()
        });
        room.id = this.newRoomId();
        room.code = this.newCode();
        this.rooms.set(room.id, room);
        conn.roomId = room.id;
        this.send(conn, { type: 'joined', roomId: room.id, code: room.code, seat: 0 });
        this.broadcast(room);
        return;
      }
      case 'join': {
        const code = String(msg.code || '').trim();
        if (!/^\d{4}$/.test(code)) throw new Error('请输入 4 位房间号');
        let target = null;
        for (const room of this.rooms.values()) {
          if (room.code === code && room.status === 'waiting' && (!target || room.createdAt > target.createdAt)) target = room;
        }
        if (!target) throw new Error('没找到等待中的房间');
        const seat = joinRoom(target, uid, cleanProfile(msg.profile || {}));
        conn.roomId = target.id;
        this.send(conn, { type: 'joined', roomId: target.id, code: target.code, seat });
        this.broadcast(target);
        return;
      }
      case 'rejoin': {
        const room = this.requireRoom(msg.roomId);
        const seat = rejoinRoom(room, uid, cleanProfile(msg.profile || {}));
        conn.roomId = room.id;
        this.send(conn, { type: 'joined', roomId: room.id, code: room.code, seat });
        this.autoHumans.get(room.id)?.delete(uid);
        this.broadcast(room);
        return;
      }
      case 'room': {
        const room = this.roomOf(conn);
        this.send(conn, { type: 'room', room: this.snapshot(room) });
        return;
      }
      case 'settings': {
        const room = this.roomOf(conn);
        updateSettings(room, uid, msg.settings);
        this.broadcast(room);
        return;
      }
      case 'ready': {
        const room = this.roomOf(conn);
        setReady(room, uid, Boolean(msg.ready));
        this.broadcast(room);
        return;
      }
      case 'start': {
        const room = this.roomOf(conn);
        startByOwner(room, uid);
        this.broadcast(room);
        return;
      }
      case 'act': {
        const room = this.roomOf(conn);
        applyAction(room, uid, msg.index);
        this.broadcast(room);
        return;
      }
      case 'chat': {
        const room = this.roomOf(conn);
        const text = String(msg.text || '');
        if (!QUICK_CHATS.includes(text)) throw new Error('快捷语无效');
        const seat = room.seats.findIndex(item => !item.isAI && item.openid === uid);
        if (seat < 0) throw new Error('你不在座位上');
        const now = Date.now();
        if (conn.lastChatAt && now - conn.lastChatAt < 500) return;
        conn.lastChatAt = now;
        const message = { type: 'chat', roomId: room.id, seat, text };
        for (const other of this.roomConnections(room.id)) this.send(other, message);
        return;
      }
      case 'kick': {
        const room = this.roomOf(conn);
        const seatIndex = Number(msg.seat);
        const target = room.seats[seatIndex];
        const targetUid = target && !target.isAI ? target.openid : '';
        const offline = targetUid ? !this.isOnline(room.id, targetUid) : false;
        if (room.ownerOpenid !== uid && !offline) throw new Error('只有房主可以请出在线的家人');
        kickSeat(room, uid, seatIndex, Math.random, offline);
        if (targetUid) {
          this.autoHumans.get(room.id)?.delete(targetUid);
          for (const other of [...this.roomConnections(room.id)]) {
            if (other.uid === targetUid) {
              other.roomId = '';
              this.send(other, { type: 'kicked', roomId: room.id });
            }
          }
        }
        this.broadcast(room);
        return;
      }
      case 'leave': {
        const room = this.roomOf(conn);
        const result = leaveRoom(room, uid);
        this.autoHumans.get(room.id)?.delete(uid);
        conn.roomId = '';
        this.send(conn, { type: 'left', roomId: room.id, dissolved: Boolean(result.dissolve) });
        if (result.dissolve) this.deleteRoom(room.id, 'dissolved');
        else this.broadcast(room);
        return;
      }
      case 'dissolve': {
        const room = this.roomOf(conn);
        if (room.ownerOpenid !== uid) throw new Error('只有房主可以解散房间');
        this.deleteRoom(room.id, 'dissolved');
        return;
      }
      default:
        throw new Error('未知操作');
    }
  }

  requireRoom(roomId) {
    const room = this.rooms.get(roomId);
    if (!room) throw new Error('房间不存在或已解散');
    return room;
  }

  roomOf(conn) {
    if (!conn.roomId) throw new Error('你还没有进入房间');
    return this.requireRoom(conn.roomId);
  }

  deleteRoom(roomId, type) {
    const room = this.rooms.get(roomId);
    if (!room) return;
    this.rooms.delete(roomId);
    this.clearTurn(roomId);
    this.autoHumans.delete(roomId);
    for (const conn of [...this.roomConnections(roomId)]) {
      conn.roomId = '';
      this.send(conn, { type, roomId });
    }
    this.persist();
  }

  newRoomId() {
    let id;
    do {
      id = randomBytes(6).toString('hex');
    } while (this.rooms.has(id));
    return id;
  }

  newCode() {
    for (let attempt = 0; attempt < 100; attempt++) {
      const code = String(Math.floor(1000 + Math.random() * 9000));
      let taken = false;
      for (const room of this.rooms.values()) {
        if (room.code === code && room.status === 'waiting') {
          taken = true;
          break;
        }
      }
      if (!taken) return code;
    }
    throw new Error('等待中的房间太多了，稍后再试');
  }

  cleanupRooms() {
    const cutoff = this.now() - STALE_MS;
    for (const [id, room] of this.rooms) {
      if ((room.updatedAt || 0) < cutoff) {
        this.clearTurn(id);
        this.autoHumans.delete(id);
        this.rooms.delete(id);
      }
    }
  }
}

import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function startServer(port, dataFile) {
  const child = spawn(process.execPath, [path.join(root, 'server', 'src', 'index.js')], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_FILE: dataFile, OFFLINE_DELAY_MS: '80' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk.toString(); });
  child.stderr.on('data', chunk => { output += chunk.toString(); });
  const start = Date.now();
  for (;;) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      if (res.ok) return child;
    } catch {
      // 服务端还没启动好，继续等
    }
    if (Date.now() - start > 5000) {
      child.kill();
      throw new Error(`服务端启动失败：${output}`);
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}

function connect(port, uid) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?uid=${uid}`);
  const messages = [];
  const waiters = [];
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    messages.push(message);
    for (const waiter of [...waiters]) {
      if (waiter.match(message)) {
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve(message);
      }
    }
  });
  const client = {
    socket,
    messages,
    open: () => new Promise((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true });
      socket.addEventListener('error', () => reject(new Error('连接失败')), { once: true });
    }),
    send: message => socket.send(JSON.stringify(message)),
    wait: (match, timeout = 3000) => {
      const existing = messages.find(match);
      if (existing) return Promise.resolve(existing);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters.splice(waiters.indexOf(waiter), 1);
          reject(new Error('等待消息超时'));
        }, timeout);
        const waiter = { match, resolve: message => { clearTimeout(timer); resolve(message); } };
        waiters.push(waiter);
      });
    },
    close: () => socket.close()
  };
  return client;
}

test('真实 WebSocket 服务端：建房、加入、准备、开始、实时同步', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'paohuzi-ws-'));
  const dataFile = path.join(dir, 'rooms.json');
  const port = 3900 + Math.floor(Math.random() * 400);
  const child = await startServer(port, dataFile);
  const clients = [];
  try {
    // 背景音乐静态服务（支持 Range）与非法文件名拦截
    const rangeRes = await fetch(`http://127.0.0.1:${port}/media/music/track1.mp3`, { headers: { Range: 'bytes=0-99' } });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('content-type'), 'audio/mpeg');
    assert.equal(rangeRes.headers.get('content-range'), `bytes 0-99/${rangeRes.headers.get('content-range').split('/')[1]}`);
    assert.equal((await rangeRes.arrayBuffer()).byteLength, 100);
    const badRes = await fetch(`http://127.0.0.1:${port}/media/music/secret.txt`);
    assert.equal(badRes.status, 404);

    const owner = connect(port, 'ws_owner_1');
    const member = connect(port, 'ws_member_2');
    clients.push(owner, member);
    await Promise.all([owner.open(), member.open()]);

    owner.send({ type: 'create', mode: 'ten', settings: { oneFiveTen: true, discardHu: true, openMelds: true }, profile: { nickname: '房主' } });
    const joined = await owner.wait(message => message.type === 'joined');
    assert.match(joined.code, /^\d{4}$/);

    member.send({ type: 'join', code: joined.code, profile: { nickname: '二叔' } });
    const memberJoined = await member.wait(message => message.type === 'joined');
    assert.equal(memberJoined.roomId, joined.roomId);

    const roomMsg = await member.wait(message => message.type === 'room' && message.room?.seats?.length === 2);
    assert.equal(roomMsg.room.seats[1].nickname, '二叔');
    assert.equal(roomMsg.room.seats[1].online, true);

    member.send({ type: 'ready', ready: true });
    await owner.wait(message => message.type === 'room' && message.room?.seats?.[1]?.ready === true);

    owner.send({ type: 'start' });
    const playing = await owner.wait(message => message.type === 'room' && message.room?.status === 'playing');
    assert.equal(playing.room.seats.length, 3);
    assert.equal(playing.room.seats.filter(seat => seat.isAI).length, 1);
    assert.ok(playing.room.state);

    // 掉线后重连可以接回座位
    member.close();
    await new Promise(resolve => setTimeout(resolve, 120));
    const reconnected = connect(port, 'ws_member_2');
    clients.push(reconnected);
    await reconnected.open();
    reconnected.send({ type: 'rejoin', roomId: joined.roomId, profile: { nickname: '二叔' } });
    const rejoined = await reconnected.wait(message => message.type === 'room' && message.room?.id === joined.roomId);
    assert.equal(rejoined.room.seats[1].online, true);
    assert.equal(rejoined.room.seats[1].isAI, false);

    // 快捷语：只允许固定短语，并广播给房间内其他玩家
    reconnected.send({ type: 'chat', text: '新年快乐' });
    const chat = await owner.wait(message => message.type === 'chat' && message.text === '新年快乐');
    assert.equal(chat.roomId, joined.roomId);
    assert.equal(chat.seat, 1);
  } finally {
    for (const client of clients) {
      try {
        client.close();
      } catch {
        // 忽略
      }
    }
    child.kill();
    await new Promise(resolve => setTimeout(resolve, 100));
    rmSync(dir, { recursive: true, force: true });
  }
});

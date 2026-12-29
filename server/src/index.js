import http from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { RoomService } from './room-service.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
const dataFile = process.env.DATA_FILE || path.join(root, 'data', 'rooms.json');
const offlineDelay = Number(process.env.OFFLINE_DELAY_MS || 15000);
const musicDir = path.join(root, 'media', 'music');
const MUSIC_FILES = new Set(['track1.mp3', 'track2.mp3', 'track3.mp3', 'track4.mp3']);

const service = new RoomService({ dataFile, offlineDelay });

function serveMusic(req, res, name) {
  if (!MUSIC_FILES.has(name)) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('not found');
    return;
  }
  const file = path.join(musicDir, name);
  if (!existsSync(file)) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('not found');
    return;
  }
  const size = statSync(file).size;
  const headers = {
    'content-type': 'audio/mpeg',
    'accept-ranges': 'bytes',
    'cache-control': 'public, max-age=86400'
  };
  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match && (match[1] || match[2])) {
      let start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
      let end = match[1] && match[2] ? Number(match[2]) : size - 1;
      if (!Number.isFinite(start) || start < 0) start = 0;
      if (!Number.isFinite(end) || end >= size) end = size - 1;
      if (start > end) {
        res.writeHead(416, { 'content-range': `bytes */${size}` });
        res.end();
        return;
      }
      res.writeHead(206, {
        ...headers,
        'content-range': `bytes ${start}-${end}/${size}`,
        'content-length': end - start + 1
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      createReadStream(file, { start, end }).pipe(res);
      return;
    }
  }
  res.writeHead(200, { ...headers, 'content-length': size });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(file).pipe(res);
}

const server = http.createServer((req, res) => {
  let pathname = '/';
  try {
    pathname = new URL(req.url, 'http://localhost').pathname;
  } catch {
    pathname = '/';
  }
  if (pathname === '/' || pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, rooms: service.rooms.size, uptime: Math.round(process.uptime()) }));
    return;
  }
  if (pathname.startsWith('/media/music/')) {
    serveMusic(req, res, decodeURIComponent(pathname.slice('/media/music/'.length)));
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('not found');
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws, req) => {
  let uid = '';
  try {
    const url = new URL(req.url, 'http://localhost');
    uid = String(url.searchParams.get('uid') || '').replace(/[^\w-]/g, '').slice(0, 64);
  } catch {
    uid = '';
  }
  const conn = {
    uid,
    roomId: '',
    send(message) {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
    }
  };
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', data => service.handleMessage(conn, data.toString()));
  ws.on('close', () => service.handleClose(conn));
  ws.on('error', () => {});
  service.connect(conn);
});

// 心跳：清理已经断开但没有正常关闭的连接，触发掉线代打
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000);
heartbeat.unref?.();

server.listen(port, host, () => {
  console.log(`衡阳跑胡子服务端已启动：http://${host}:${port}（WebSocket 同端口）`);
  console.log(`房间存档：${dataFile}`);
  console.log(`背景音乐目录：${musicDir}`);
});

function shutdown() {
  clearInterval(heartbeat);
  service.close();
  wss.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

import { config } from '../config.js';
import { ensureUid } from './store.js';

class RoomClient {
  constructor() {
    this.task = null;
    this.connected = false;
    this.connecting = false;
    this.manualClose = false;
    this.listeners = new Set();
    this.queue = [];
    this.room = null;
    this.roomId = '';
    this.reconnectTimer = null;
    this.heartbeatTimer = null;
    this.lastMessageAt = 0;
    this.reconnectAttempts = 0;
  }

  on(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event) {
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch (error) {
        console.error('[room] listener error', error);
      }
    }
  }

  connect() {
    if (this.connected || this.connecting) return;
    const uid = ensureUid();
    const base = config.serverUrl;
    const url = `${base}${base.includes('?') ? '&' : '?'}uid=${encodeURIComponent(uid)}`;
    this.connecting = true;
    this.manualClose = false;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    let task;
    try {
      task = wx.connectSocket({ url, timeout: 10000 });
    } catch (error) {
      this.connecting = false;
      this.scheduleReconnect();
      return;
    }
    this.task = task;
    const current = () => this.task === task;
    task.onOpen(() => {
      if (!current()) return;
      this.connected = true;
      this.connecting = false;
      this.reconnectAttempts = 0;
      this.lastMessageAt = Date.now();
      this.startHeartbeat();
      this.emit({ type: 'open' });
      const pending = this.queue.splice(0);
      for (const message of pending) this.rawSend(message);
    });
    task.onMessage(({ data }) => {
      if (!current()) return;
      this.lastMessageAt = Date.now();
      let message;
      try {
        message = JSON.parse(data);
      } catch {
        return;
      }
      if (!message || message.type === 'pong' || message.type === 'hello') return;
      if (message.type === 'room') {
        this.room = message.room;
        this.roomId = message.room.id;
      } else if (message.type === 'joined') {
        this.roomId = message.roomId;
      } else if (message.type === 'left' || message.type === 'kicked' || message.type === 'dissolved') {
        this.room = null;
        this.roomId = '';
      }
      this.emit(message);
    });
    const handleClose = () => {
      if (!current()) return;
      this.cleanup();
      this.emit({ type: 'close' });
      if (!this.manualClose) this.scheduleReconnect();
    };
    task.onClose(handleClose);
    task.onError(() => {
      if (!current()) return;
      this.cleanup();
      this.emit({ type: 'close' });
      if (!this.manualClose) this.scheduleReconnect();
    });
  }

  cleanup() {
    this.connected = false;
    this.connecting = false;
    clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
    this.task = null;
  }

  scheduleReconnect() {
    if (this.manualClose) return;
    clearTimeout(this.reconnectTimer);
    const delay = Math.min(5000, config.reconnectDelay * (1 + this.reconnectAttempts * 0.6));
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  startHeartbeat() {
    clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      if (!this.connected) return;
      if (Date.now() - this.lastMessageAt > config.heartbeatInterval * 2.5) {
        const task = this.task;
        try {
          task?.close({ code: 3000 });
        } catch {
          // 忽略关闭异常
        }
        return;
      }
      this.rawSend({ type: 'ping' });
    }, config.heartbeatInterval);
  }

  rawSend(message) {
    if (!this.task) return false;
    try {
      this.task.send({ data: JSON.stringify(message) });
      return true;
    } catch {
      return false;
    }
  }

  send(message) {
    if (this.connected && this.rawSend(message)) return;
    if (this.queue.length > 40) this.queue.shift();
    this.queue.push(message);
    this.connect();
  }

  close() {
    this.manualClose = true;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    const task = this.task;
    this.cleanup();
    try {
      task?.close({});
    } catch {
      // 忽略关闭异常
    }
    this.queue = [];
    this.room = null;
    this.roomId = '';
  }
}

export const roomClient = new RoomClient();

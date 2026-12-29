export const config = {
  // 开发调试：微信开发者工具勾选「不校验合法域名」后可用 ws://127.0.0.1:3000/ws
  // 真机体验版：把 YOUR_DOMAIN 换成已备案域名（例如 wss://paohuzi.example.com/ws）
  serverUrl: 'wss://YOUR_DOMAIN/ws',
  // 背景音乐由服务端 /media/music/ 提供（文件放在 server/media/music/）
  musicTracks: ['track1.mp3', 'track2.mp3', 'track3.mp3', 'track4.mp3'],
  // 手机端会把音乐缓存到本地；以后替换了服务器上的音乐文件，把这里加 1 即可让手机重新下载
  musicCacheVersion: 1,
  // 掉线后重连间隔（毫秒）
  reconnectDelay: 1500,
  heartbeatInterval: 25000
};

export function isServerConfigured() {
  return /^wss?:\/\//.test(config.serverUrl) && !config.serverUrl.includes('YOUR_DOMAIN');
}

// 把 WebSocket 地址换算成同一台服务器的 HTTPS 地址，用于加载背景音乐
export function mediaBaseUrl() {
  if (!isServerConfigured()) return '';
  const url = config.serverUrl.replace(/^ws/, 'http');
  const index = url.indexOf('/ws');
  return index >= 0 ? url.slice(0, index) : url.replace(/\/+$/, '');
}

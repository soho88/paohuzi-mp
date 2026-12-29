import { config, isServerConfigured, mediaBaseUrl } from '../config.js';

const CACHE_KEY = 'pzh_music_cache_v1';

let audio = null;
let enabled = false;
let visible = true;
let volume = 0.2;
let current = '';
let currentSrc = '';
let retryTimer = null;
let playSeq = 0;
let cacheLoaded = false;
let cacheFiles = {};
let prefetching = false;
const inflight = new Map();
const failedTracks = new Set();

function fileManager() {
  try {
    return typeof wx !== 'undefined' && typeof wx.getFileSystemManager === 'function'
      ? wx.getFileSystemManager()
      : null;
  } catch (error) {
    return null;
  }
}

function fileExists(path) {
  if (!path) return false;
  const fs = fileManager();
  if (!fs) return true;
  try {
    fs.accessSync(path);
    return true;
  } catch (error) {
    return false;
  }
}

function removeSaved(path) {
  if (!path) return;
  const fs = fileManager();
  if (!fs || typeof fs.removeSavedFile !== 'function') return;
  try {
    fs.removeSavedFile({ filePath: path, fail: () => {} });
  } catch (error) {
    // 清理失败忽略
  }
}

function loadCache() {
  let saved;
  try {
    saved = wx.getStorageSync(CACHE_KEY);
  } catch (error) {
    return {};
  }
  if (!saved || typeof saved !== 'object' || !saved.files || typeof saved.files !== 'object') return {};
  if (saved.version !== config.musicCacheVersion) {
    for (const path of Object.values(saved.files)) removeSaved(path);
    return {};
  }
  const tracks = new Set(config.musicTracks || []);
  const valid = {};
  for (const [track, path] of Object.entries(saved.files)) {
    if (!tracks.has(track) || typeof path !== 'string' || !fileExists(path)) {
      removeSaved(path);
      continue;
    }
    valid[track] = path;
  }
  return valid;
}

function ensureCache() {
  if (!cacheLoaded) {
    cacheLoaded = true;
    cacheFiles = loadCache();
  }
  return cacheFiles;
}

function persistCache() {
  try {
    wx.setStorageSync(CACHE_KEY, { version: config.musicCacheVersion, files: { ...cacheFiles } });
  } catch (error) {
    // 存储失败不影响播放，下次再试
  }
}

function remoteUrl(track) {
  return `${mediaBaseUrl()}/media/music/${encodeURIComponent(track)}`;
}

function saveTempFile(tempFilePath) {
  return new Promise(resolve => {
    const fs = fileManager();
    if (fs && typeof fs.saveFile === 'function') {
      fs.saveFile({
        tempFilePath,
        success: res => resolve(res && res.savedFilePath ? res.savedFilePath : ''),
        fail: () => resolve('')
      });
      return;
    }
    if (typeof wx.saveFile === 'function') {
      wx.saveFile({
        tempFilePath,
        success: res => resolve(res && res.savedFilePath ? res.savedFilePath : ''),
        fail: () => resolve('')
      });
      return;
    }
    resolve('');
  });
}

// 下载一首到本地持久文件；同一首并发请求会复用
function downloadTrack(track) {
  if (inflight.has(track)) return inflight.get(track);
  const task = new Promise(resolve => {
    if (!isServerConfigured() || typeof wx.downloadFile !== 'function') {
      resolve('');
      return;
    }
    wx.downloadFile({
      url: remoteUrl(track),
      timeout: 20000,
      success: res => {
        if (!res || res.statusCode !== 200 || !res.tempFilePath) {
          failedTracks.add(track);
          resolve('');
          return;
        }
        saveTempFile(res.tempFilePath).then(path => {
          if (path) {
            ensureCache()[track] = path;
            persistCache();
            failedTracks.delete(track);
          } else {
            failedTracks.add(track);
          }
          resolve(path || '');
        });
      },
      fail: () => {
        failedTracks.add(track);
        resolve('');
      }
    });
  });
  const tracked = task.then(path => {
    inflight.delete(track);
    return path;
  });
  inflight.set(track, tracked);
  return tracked;
}

// 第一次启用音乐时，把还没缓存的几首依次悄悄下载好，之后切歌不再走网络
function prefetchTracks() {
  if (prefetching || !isServerConfigured() || typeof wx.downloadFile !== 'function') return;
  const cache = ensureCache();
  const missing = (config.musicTracks || []).filter(track => !cache[track] && !failedTracks.has(track));
  if (!missing.length) return;
  prefetching = true;
  let chain = Promise.resolve();
  for (const track of missing) {
    chain = chain.then(() => {
      if (cache[track] || failedTracks.has(track)) return null;
      return downloadTrack(track);
    });
  }
  chain.then(() => {
    prefetching = false;
  }, () => {
    prefetching = false;
  });
}

function ensureAudio() {
  if (audio) return audio;
  audio = wx.createInnerAudioContext();
  audio.onEnded(() => {
    current = '';
    currentSrc = '';
    if (enabled && visible) playNext();
  });
  audio.onError(() => {
    // 本地缓存文件播不了（比如被系统清理），删掉缓存记录，稍后重新下载
    if (current && currentSrc && cacheFiles[current] === currentSrc) {
      removeSaved(currentSrc);
      delete cacheFiles[current];
      persistCache();
    }
    scheduleRetry();
  });
  return audio;
}

function scheduleRetry() {
  if (retryTimer || !enabled || !visible || !isServerConfigured()) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (enabled && visible) {
      current = '';
      currentSrc = '';
      playNext();
    }
  }, 2500);
}

function startPlayback(src) {
  if (!src) {
    scheduleRetry();
    return;
  }
  const ctx = ensureAudio();
  currentSrc = src;
  ctx.src = src;
  ctx.volume = volume;
  try {
    ctx.play();
  } catch (error) {
    scheduleRetry();
  }
}

function playNext() {
  if (!enabled || !visible || !isServerConfigured()) return;
  const tracks = config.musicTracks || [];
  if (!tracks.length) return;
  const choices = tracks.length > 1 ? tracks.filter(track => track !== current) : tracks;
  const track = choices[Math.floor(Math.random() * choices.length)];
  const seq = ++playSeq;
  current = track;
  currentSrc = '';
  const cache = ensureCache();
  if (cache[track]) {
    startPlayback(cache[track]);
  } else if (failedTracks.has(track)) {
    startPlayback(remoteUrl(track));
  } else {
    // 首次播放这首：先下载到本地再播，避免一边在线播一边下载重复耗流量
    downloadTrack(track).then(path => {
      if (seq !== playSeq || current !== track || !enabled || !visible) return;
      startPlayback(path || remoteUrl(track));
    });
  }
  prefetchTracks();
}

function sync() {
  if (!audio && (!enabled || !visible || !isServerConfigured())) return;
  if (!enabled || !visible || !isServerConfigured()) {
    if (audio) {
      try {
        audio.pause();
      } catch (error) {
        // 忽略暂停异常
      }
    }
    return;
  }
  const ctx = ensureAudio();
  ctx.volume = volume;
  if (current && inflight.has(current)) return;
  if (!current) {
    playNext();
    return;
  }
  if (!ctx.src) {
    const cached = ensureCache()[current];
    if (cached) startPlayback(cached);
    else playNext();
    return;
  }
  try {
    ctx.play();
  } catch (error) {
    scheduleRetry();
  }
}

export function applyMusicSettings(settings) {
  enabled = Boolean(settings && settings.music);
  const value = Number(settings && settings.musicVolume);
  volume = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.2;
  if (audio) audio.volume = volume;
  sync();
}

export function setMusicVisible(value) {
  visible = Boolean(value);
  sync();
}

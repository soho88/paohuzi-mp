import { playerNicknames } from '../shared/data/nicknames.js';
import { tablemates } from '../shared/data/tablemates.js';

const KEYS = {
  uid: 'pzh_uid_v1',
  profile: 'pzh_profile_v1',
  scores: 'pzh_scores_v1',
  settings: 'pzh_settings_v1',
  room: 'pzh_room_v1',
  scored: 'pzh_scored_v1',
  history: 'pzh_history_v1',
  handLayout: 'pzh_hand_layout_v1'
};

export const MODES = ['six', 'ten', 'fifteen', 'mahjong'];
export const AVATAR_COUNT = 50;
export const TABLE_THEMES = [
  { key: 'green', name: '经典深绿' },
  { key: 'red', name: '新年红' },
  { key: 'blue', name: '静雅蓝' },
  { key: 'ink', name: '墨玉黑' }
];
export const CARD_THEMES = [
  { key: 'classic', name: '朱砂楷书' },
  { key: 'ivory', name: '象牙描金' },
  { key: 'jade', name: '青玉瓷白' },
  { key: 'paper', name: '宣纸古籍' }
];

export function avatarPathOfId(id) {
  if (!Number.isInteger(id) || id < 0) return '';
  return `../../assets/avatars/tablemates/${String(id + 1).padStart(2, '0')}.jpg`;
}

export function randomAvatarPath() {
  return avatarPathOfId(Math.floor(Math.random() * AVATAR_COUNT));
}

function fixAvatarPath(value) {
  if (typeof value !== 'string' || !value) return '';
  let path = value;
  if (path.startsWith('/assets/')) path = `../..${path}`;
  return path.replace(/\.webp$/i, '.jpg');
}

export function ensureUid() {
  let uid = wx.getStorageSync(KEYS.uid);
  if (!uid || typeof uid !== 'string') {
    uid = `u${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    wx.setStorageSync(KEYS.uid, uid);
  }
  return uid;
}

const robotNames = new Set(tablemates);
const nicknameChoices = [...new Set(playerNicknames)].filter(name => !robotNames.has(name));

export function randomNickname(random = Math.random) {
  if (!nicknameChoices.length) return '牌友';
  return nicknameChoices[Math.floor(random() * nicknameChoices.length)];
}

export function loadProfile() {
  const saved = wx.getStorageSync(KEYS.profile);
  const data = saved && typeof saved === 'object' ? saved : {};
  let nickname = typeof data.nickname === 'string' ? data.nickname.trim() : '';
  let avatar = fixAvatarPath(data.avatar);
  let changed = false;
  if (!nickname) {
    nickname = randomNickname();
    changed = true;
  }
  if (!avatar) {
    avatar = randomAvatarPath();
    changed = true;
  }
  if (changed) wx.setStorageSync(KEYS.profile, { nickname, avatar });
  return { nickname: nickname.slice(0, 12), avatar };
}

export function saveProfile(profile) {
  const nickname = String(profile?.nickname || '').trim().slice(0, 12) || '牌友';
  const avatar = fixAvatarPath(profile?.avatar);
  const clean = { nickname, avatar };
  wx.setStorageSync(KEYS.profile, clean);
  return clean;
}

export function loadScores() {
  const saved = wx.getStorageSync(KEYS.scores) || {};
  const scores = {};
  for (const mode of MODES) scores[mode] = Number.isFinite(saved[mode]) ? saved[mode] : 0;
  return scores;
}

export function addScore(mode, delta) {
  const scores = loadScores();
  scores[mode] = (scores[mode] || 0) + delta;
  wx.setStorageSync(KEYS.scores, scores);
  return scores;
}

export function resetScore(mode) {
  const scores = loadScores();
  scores[mode] = 0;
  wx.setStorageSync(KEYS.scores, scores);
  return scores;
}

function normalizeSettings(settings) {
  const input = settings || {};
  const soundVolume = Number(input.soundVolume ?? 1);
  const musicVolume = Number(input.musicVolume ?? 0.2);
  const tableTheme = TABLE_THEMES.some(item => item.key === input.tableTheme) ? input.tableTheme : 'green';
  const cardTheme = CARD_THEMES.some(item => item.key === input.cardTheme) ? input.cardTheme : 'classic';
  return {
    sound: input.sound !== false,
    soundVolume: Number.isFinite(soundVolume) ? Math.min(1, Math.max(0, soundVolume)) : 1,
    music: input.music !== false,
    musicVolume: Number.isFinite(musicVolume) ? Math.min(1, Math.max(0, musicVolume)) : 0.2,
    tableTheme,
    cardTheme
  };
}

export function loadSettings() {
  const saved = wx.getStorageSync(KEYS.settings) || {};
  return normalizeSettings(saved);
}

export function saveSettings(settings) {
  const clean = normalizeSettings(settings || {});
  wx.setStorageSync(KEYS.settings, clean);
  return clean;
}

export function loadRoomRef() {
  const saved = wx.getStorageSync(KEYS.room);
  return saved && saved.roomId ? saved : null;
}

export function saveRoomRef(ref) {
  wx.setStorageSync(KEYS.room, {
    roomId: ref.roomId,
    code: ref.code || '',
    mode: ref.mode || '',
    left: Boolean(ref.left)
  });
}

export function clearRoomRef() {
  wx.removeStorageSync(KEYS.room);
}

export function wasScored(roomId, roundNo) {
  const saved = wx.getStorageSync(KEYS.scored) || {};
  return Number(saved[roomId] || 0) >= roundNo;
}

export function markScored(roomId, roundNo) {
  const saved = wx.getStorageSync(KEYS.scored) || {};
  saved[roomId] = roundNo;
  const keys = Object.keys(saved);
  if (keys.length > 30) {
    for (const key of keys.slice(0, keys.length - 30)) delete saved[key];
  }
  wx.setStorageSync(KEYS.scored, saved);
}

export function loadHistory() {
  const saved = wx.getStorageSync(KEYS.history);
  if (!Array.isArray(saved)) return [];
  return saved.filter(item => item && typeof item === 'object');
}

export function addHistory(record) {
  const list = loadHistory();
  list.unshift(record);
  const trimmed = list.slice(0, 60);
  wx.setStorageSync(KEYS.history, trimmed);
  return trimmed;
}

export function clearHistory() {
  wx.removeStorageSync(KEYS.history);
}

// 手动理牌后的手牌排列：按房间+局号保存最后一次，重进页面可恢复
export function loadHandLayout(roundKey) {
  if (!roundKey) return null;
  try {
    const saved = wx.getStorageSync(KEYS.handLayout);
    if (!saved || saved.key !== roundKey || !Array.isArray(saved.layout)) return null;
    return saved.layout;
  } catch (error) {
    return null;
  }
}

export function saveHandLayout(roundKey, layout) {
  if (!roundKey || !Array.isArray(layout) || !layout.length) return;
  try {
    wx.setStorageSync(KEYS.handLayout, { key: roundKey, layout });
  } catch (error) {
    // 存储失败不影响牌局
  }
}

export function clearHandLayout() {
  try {
    wx.removeStorageSync(KEYS.handLayout);
  } catch (error) {
    // 忽略
  }
}

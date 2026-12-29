import { concealedDraw } from '../shared/rules/actions.js';

const numbers = ['yi', 'er', 'san', 'si', 'wu', 'liu', 'qi', 'ba', 'jiu', 'shi'];
const actionNames = { 吃: 'chi', 碰: 'peng', 偎: 'wei', 提: 'ti', 跑: 'pao', 胡: 'hu', 过: 'guo' };
const effects = {
  button: { file: 'button.mp3', volume: 0.48 },
  select: { file: 'select.mp3', volume: 0.38 },
  shuffle: { file: 'shuffle.mp3', volume: 0.51 },
  card: { file: 'card.mp3', volume: 0.48 },
  impact: { file: 'impact.mp3', volume: 0.38 }
};

let currentVoice = null;

// iOS 打开静音开关时也继续播放声音（wx.setInnerAudioOption 基础库 2.3.0+，全局生效）
export function enableSoundInSilentMode() {
  if (typeof wx === 'undefined' || typeof wx.setInnerAudioOption !== 'function') return;
  try {
    wx.setInnerAudioOption({
      obeyMuteSwitch: false,
      fail: () => {}
    });
  } catch {
    // 低版本基础库不支持时忽略
  }
}

export function voiceClip({ type, seat, card }, round, mySeat = 0) {
  const { rules, players } = round;
  if (type === '摸' || type === '出') {
    if (type === '摸' && seat !== mySeat && (rules.mode === 'mahjong' || concealedDraw(round))) return '';
    return `${card < 10 ? 'x' : 'd'}${numbers[card % 10]}`;
  }
  if (type === '跑' && players[seat].groups.filter(group => group.type === '跑').length > 1) return 'cpao';
  return actionNames[type] || '';
}

function createAudio(src, volume, onDone) {
  let ctx;
  try {
    ctx = wx.createInnerAudioContext();
  } catch {
    return null;
  }
  ctx.src = src;
  ctx.volume = Math.min(1, Math.max(0, volume));
  const finish = () => {
    try {
      ctx.destroy();
    } catch {
      // 忽略销毁异常
    }
    if (onDone) onDone(ctx);
  };
  ctx.onEnded(finish);
  ctx.onError(finish);
  try {
    ctx.play();
  } catch {
    finish();
  }
  return ctx;
}

export function playSfx(name, settings) {
  if (!settings || !settings.sound) return;
  const effect = effects[name];
  if (!effect) return;
  createAudio(`/assets/audio/sfx/${effect.file}`, effect.volume * (settings.soundVolume ?? 1));
}

export function stopVoice() {
  if (!currentVoice) return;
  const voice = currentVoice;
  currentVoice = null;
  try {
    voice.stop();
  } catch {
    // 忽略停止异常
  }
  try {
    voice.destroy();
  } catch {
    // 忽略销毁异常
  }
}

export function playAction(event, round, mySeat, settings) {
  if (!settings || !settings.sound || !event) return;
  const name = voiceClip(event, round, mySeat);
  if (event.type === '摸' || event.type === '出') playSfx('card', settings);
  if (!name) return;
  stopVoice();
  currentVoice = createAudio(`/assets/audio/hengyang/${name}.mp3`, settings.soundVolume ?? 1, ctx => {
    if (currentVoice === ctx) currentVoice = null;
  });
}

import { loadProfile, loadScores, loadSettings } from './utils/store.js';
import { applyMusicSettings, setMusicVisible } from './utils/music.js';
import { enableSoundInSilentMode } from './utils/audio.js';

App({
  globalData: {
    profile: null,
    settings: null,
    scores: null
  },
  onLaunch() {
    // 先关闭静音开关限制，再开始播放音乐
    enableSoundInSilentMode();
    this.globalData.profile = loadProfile();
    this.globalData.settings = loadSettings();
    this.globalData.scores = loadScores();
    applyMusicSettings(this.globalData.settings);
  },
  onShow() {
    enableSoundInSilentMode();
    // 进入小程序后保持屏幕常亮，不自动黑屏
    if (typeof wx !== 'undefined' && typeof wx.setKeepScreenOn === 'function') {
      wx.setKeepScreenOn({ keepScreenOn: true, fail: () => {} });
    }
    setMusicVisible(true);
  },
  onHide() {
    setMusicVisible(false);
  }
});

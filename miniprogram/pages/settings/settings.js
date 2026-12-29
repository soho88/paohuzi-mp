import { loadSettings, saveSettings } from '../../utils/store.js';
import { playSfx } from '../../utils/audio.js';
import { applyMusicSettings } from '../../utils/music.js';

Page({
  data: {
    soundOn: true,
    soundVolume: 100,
    musicOn: true,
    musicVolume: 20
  },

  onShow() {
    const settings = loadSettings();
    this.settings = settings;
    this.setData({
      soundOn: settings.sound,
      soundVolume: Math.round(settings.soundVolume * 100),
      musicOn: settings.music,
      musicVolume: Math.round(settings.musicVolume * 100)
    });
  },

  onUnload() {
    if (this.subscribe) this.subscribe();
    this.subscribe = null;
  },

  persist(changes) {
    this.settings = saveSettings({ ...this.settings, ...changes });
    getApp().globalData.settings = this.settings;
    applyMusicSettings(this.settings);
  },

  toggleSound() {
    const next = !this.settings.sound;
    this.persist({ sound: next });
    this.setData({ soundOn: this.settings.sound });
    if (next) playSfx('card', this.settings);
  },

  onVolumeChange(event) {
    const value = Number(event.detail.value) / 100;
    this.persist({ soundVolume: value });
    this.setData({ soundVolume: Number(event.detail.value) });
  },

  toggleMusic() {
    this.persist({ music: !this.settings.music });
    this.setData({ musicOn: this.settings.music });
  },

  onMusicVolumeChange(event) {
    const value = Number(event.detail.value) / 100;
    this.persist({ musicVolume: value });
    this.setData({ musicVolume: Number(event.detail.value) });
  },

  tapTest() {
    playSfx('shuffle', this.settings);
  }
});

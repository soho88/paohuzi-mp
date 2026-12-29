import { isServerConfigured } from '../../config.js';
import { loadProfile, loadScores, loadSettings, saveRoomRef } from '../../utils/store.js';
import { roomClient } from '../../utils/socket.js';
import { MODE_INFO } from '../../utils/view.js';
import { playSfx } from '../../utils/audio.js';

Page({
  data: {
    mode: 'six',
    info: {},
    score: 0,
    seatOptions: [3, 4, 5],
    settings: { oneFiveTen: false, discardHu: true, openMelds: true, sixNames: true, mahjongSeats: 3 },
    creating: false,
    connecting: false,
    serverReady: true,
    dialog: { visible: false, title: '', content: '', confirmText: '确定', cancelText: '取消', showCancel: true, danger: false }
  },

  onLoad(options) {
    const mode = options && MODE_INFO[options.mode] ? options.mode : 'six';
    this.mode = mode;
    this.settings = { oneFiveTen: false, discardHu: true, openMelds: true, sixNames: true, mahjongSeats: 3 };
    this.soundSettings = loadSettings();
    this.setData({
      mode,
      info: MODE_INFO[mode],
      score: loadScores()[mode] || 0,
      settings: this.settings,
      serverReady: isServerConfigured()
    });
    wx.setNavigationBarTitle({ title: `${MODE_INFO[mode].name} · 开局` });
  },

  onShow() {
    this.unsubscribe = roomClient.on(event => this.handleEvent(event));
  },

  onHide() {
    if (this.unsubscribe) this.unsubscribe();
    this.unsubscribe = null;
  },

  onUnload() {
    if (this.unsubscribe) this.unsubscribe();
    this.unsubscribe = null;
  },

  handleEvent(event) {
    if (event.type === 'open') {
      this.setData({ connecting: false });
      if (this.creating) this.sendCreate();
      return;
    }
    if (event.type === 'close') {
      this.setData({ connecting: false });
      return;
    }
    if (event.type === 'joined' && this.creating) {
      saveRoomRef({ roomId: event.roomId, code: event.code || '', mode: this.mode });
      this.creating = false;
      this.setData({ creating: false });
      wx.redirectTo({ url: '/pages/lobby/lobby' });
      return;
    }
    if (event.type === 'error' && event.request === 'create') {
      this.creating = false;
      this.setData({ creating: false, connecting: false });
      this.openDialog({ title: '创建房间失败', content: event.error || '请稍后再试', confirmText: '知道了', showCancel: false });
    }
  },

  openDialog({ title, content, confirmText = '确定', cancelText = '取消', showCancel = true, danger = false, onConfirm = null, onCancel = null }) {
    this.dialogConfirm = onConfirm;
    this.dialogCancel = onCancel;
    this.setData({
      dialog: { visible: true, title, content, confirmText, cancelText, showCancel, danger }
    });
  },

  closeDialog() {
    this.dialogConfirm = null;
    this.dialogCancel = null;
    this.setData({ 'dialog.visible': false });
  },

  onDialogCancel() {
    const callback = this.dialogCancel;
    this.closeDialog();
    if (typeof callback === 'function') callback();
  },

  onDialogConfirm() {
    const callback = this.dialogConfirm;
    this.closeDialog();
    if (typeof callback === 'function') callback();
  },

  toggleSetting(event) {
    const field = event.currentTarget.dataset.field;
    this.settings = { ...this.settings, [field]: !this.settings[field] };
    this.setData({ settings: this.settings });
    playSfx('select', this.soundSettings);
  },

  pickSeats(event) {
    const seats = Number(event.currentTarget.dataset.seats);
    this.settings = { ...this.settings, mahjongSeats: seats };
    this.setData({ settings: this.settings });
    playSfx('select', this.soundSettings);
  },

  tapTutorial() {
    playSfx('button', this.soundSettings);
    wx.navigateTo({ url: `/pages/tutorial/tutorial?mode=${this.mode}` });
  },

  tapCreate() {
    if (this.creating) return;
    playSfx('button', this.soundSettings);
    if (!isServerConfigured()) {
      this.openDialog({ title: '还没配置服务器', content: '请先在 miniprogram/config.js 里填写你的服务器 wss 地址。', confirmText: '知道了', showCancel: false });
      return;
    }
    this.creating = true;
    this.setData({ creating: true, connecting: !roomClient.connected });
    roomClient.connect();
    if (roomClient.connected) this.sendCreate();
  },

  sendCreate() {
    roomClient.send({
      type: 'create',
      mode: this.mode,
      settings: this.settings,
      profile: loadProfile()
    });
  }
});

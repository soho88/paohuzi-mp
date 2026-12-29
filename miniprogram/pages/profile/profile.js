import { AVATAR_COUNT, avatarPathOfId, loadProfile, loadScores, loadSettings, resetScore, saveProfile } from '../../utils/store.js';
import { MODE_INFO, VISIBLE_MODES } from '../../utils/view.js';
import { playSfx } from '../../utils/audio.js';

Page({
  data: {
    nickname: '',
    avatar: '',
    char: '',
    avatarOptions: [],
    scores: [],
    dialog: { visible: false, title: '', content: '', confirmText: '确定', cancelText: '取消', showCancel: true, danger: false }
  },

  onLoad() {
    this.soundSettings = loadSettings();
  },

  onShow() {
    this.soundSettings = loadSettings();
    this.refresh();
  },

  refresh() {
    const profile = loadProfile();
    const scores = loadScores();
    const avatarPaths = this.data.avatar ? [this.data.avatar] : [];
    const options = [];
    for (let id = 0; id < AVATAR_COUNT; id++) {
      const path = avatarPathOfId(id);
      options.push({ path, selected: profile.avatar === path });
      avatarPaths.push(path);
    }
    if (profile.avatar && !avatarPaths.includes(profile.avatar)) {
      options.push({ path: profile.avatar, selected: true });
    }
    this.setData({
      nickname: profile.nickname,
      avatar: profile.avatar,
      char: profile.nickname.slice(0, 1),
      avatarOptions: options,
      scores: VISIBLE_MODES.map(mode => ({
        mode,
        name: MODE_INFO[mode].name,
        score: scores[mode] || 0
      }))
    });
  },

  onNicknameInput(event) {
    this.setData({ nickname: String(event.detail.value || '').slice(0, 12), char: String(event.detail.value || '牌').slice(0, 1) || '牌' });
  },

  tapSaveName() {
    playSfx('button', this.soundSettings);
    const saved = saveProfile({ nickname: this.data.nickname, avatar: this.data.avatar });
    getApp().globalData.profile = saved;
    this.setData({ nickname: saved.nickname });
    wx.showToast({ title: '昵称已保存', icon: 'none' });
  },

  tapAvatar(event) {
    const path = event.currentTarget.dataset.path || '';
    playSfx('select', this.soundSettings);
    const saved = saveProfile({ nickname: this.data.nickname, avatar: path });
    getApp().globalData.profile = saved;
    this.refresh();
    wx.showToast({ title: '头像已保存', icon: 'none' });
  },

  tapReset(event) {
    const mode = event.currentTarget.dataset.mode;
    const info = MODE_INFO[mode];
    if (!info) return;
    this.openDialog({
      title: `清零${info.name}积分？`,
      content: '只清零这一个玩法的累计积分，不影响其他玩法。',
      confirmText: '清零',
      danger: true,
      onConfirm: () => {
        resetScore(mode);
        this.refresh();
        wx.showToast({ title: '已清零', icon: 'none' });
      }
    });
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
  }
});

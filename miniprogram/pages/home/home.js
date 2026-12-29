import { isServerConfigured } from '../../config.js';
import { ensureUid, loadProfile, loadRoomRef, loadScores, saveRoomRef } from '../../utils/store.js';
import { roomClient } from '../../utils/socket.js';
import { MODE_INFO, VISIBLE_MODES } from '../../utils/view.js';
import { playSfx } from '../../utils/audio.js';

// 玩法牌面：icon 为前牌，second 为叠在后方的同花字牌（空则显示牌背）
const MODE_ICONS = {
  six: { icon: '六', red: false, second: '', secondRed: false },
  ten: { icon: '十', red: true, second: '', secondRed: false },
  fifteen: { icon: '五', red: false, second: '十', secondRed: true },
  mahjong: { icon: '麻', red: false, second: '', secondRed: false }
};

function digitsOf(code) {
  const clean = String(code || '').replace(/\D/g, '').slice(0, 4);
  return [0, 1, 2, 3].map(index => clean[index] || '');
}

// 光标停在下一个待输入的数字格；4 位输满后停在最后一格末尾
function caretOf(code) {
  const clean = String(code || '').replace(/\D/g, '').slice(0, 4);
  return Math.min(clean.length, 3);
}

Page({
  data: {
    ready: false,
    stageScale: 1,
    stageX: 0,
    stageY: 0,
    bgX: 0,
    bgY: 0,
    bgScale: 1,
    barScale: 1,
    barCreateLeft: 1140,
    barJoinLeft: 1360,
    barTipWidth: 430,
    hudTop: 84,
    profile: { nickname: '', avatar: '', char: '' },
    uidShort: '',
    totalScore: 0,
    scores: {},
    modes: [],
    roomRef: null,
    roomRefInfo: null,
    joinCode: '',
    joinDigits: ['', '', '', ''],
    joinCaret: 0,
    numpadTop: ['1', '2', '3', '4', '5'],
    numpadBottom: ['6', '7', '8', '9', '0'],
    joining: false,
    connecting: false,
    serverReady: true,
    modal: '',
    dialog: { visible: false, title: '', content: '', confirmText: '确定', cancelText: '取消', showCancel: true, danger: false }
  },

  onLoad(options) {
    this.pendingJoin = options && options.join ? String(options.join).replace(/\D/g, '').slice(0, 4) : '';
    this.uid = ensureUid();
    this.updateStageScale();
  },

  onShow() {
    this.unsubscribe = roomClient.on(event => this.handleEvent(event));
    this.updateStageScale();
    // 重新进入小程序时窗口尺寸/方向可能短暂还是旧值，补几次延迟校正
    this.scheduleLayoutCheck();
    this.refresh();
    if (this.pendingJoin) this.connectForJoin();
  },

  onHide() {
    this.clearLayoutTimers();
    if (this.unsubscribe) this.unsubscribe();
    this.unsubscribe = null;
  },

  onUnload() {
    this.clearLayoutTimers();
    if (this.unsubscribe) this.unsubscribe();
    this.unsubscribe = null;
  },

  onResize() {
    // 弹窗输入时会弹出键盘，避免舞台跟着缩放
    if (this.data.modal) return;
    this.updateStageScale();
  },

  scheduleLayoutCheck() {
    this.clearLayoutTimers();
    this.layoutTimers = [80, 320, 800].map(delay => setTimeout(() => {
      if (this.data.modal) return;
      this.updateStageScale();
    }, delay));
  },

  clearLayoutTimers() {
    if (!this.layoutTimers) return;
    for (const timer of this.layoutTimers) clearTimeout(timer);
    this.layoutTimers = null;
  },

  // UI 舞台按 1560 × 720 设计，按安全区域等比缩放并居中；
  // 场景层（背景+人物）按整个屏幕 cover 铺满；底部栏单独铺满屏幕宽度贴底；HUD 避开微信胶囊
  updateStageScale() {
    let info = null;
    try {
      info = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
    } catch (error) {
      info = null;
    }
    if (!info) {
      if (!this.data.ready) this.setData({ ready: true });
      return;
    }
    const winWidth = info.windowWidth || info.screenWidth || 0;
    const winHeight = info.windowHeight || info.screenHeight || 0;
    // 刚重新进入时可能短暂拿到 0 或旧方向尺寸，跳过本次，等延迟重试拿到正确值
    if (winWidth < 100 || winHeight < 100) return;
    const safe = info.safeArea && info.safeArea.width > 0 && info.safeArea.height > 0 ? info.safeArea : null;
    const width = safe ? safe.width : winWidth;
    const height = safe ? safe.height : winHeight;
    const centerX = safe ? safe.left + safe.width / 2 : winWidth / 2;
    const centerY = safe ? safe.top + safe.height / 2 : winHeight / 2;
    const scale = Math.min(width / 1560, height / 720);
    const cover = Math.max(winWidth / 1560, winHeight / 720);
    const barScale = winWidth / 1560;
    let hudTop = 84;
    try {
      const capsule = typeof wx.getMenuButtonBoundingClientRect === 'function'
        ? wx.getMenuButtonBoundingClientRect()
        : null;
      if (capsule && capsule.bottom > 0 && capsule.height > 0) {
        const stageTop = centerY - 360 * scale;
        hudTop = Math.max(12, Math.min(100, Math.ceil((capsule.bottom - stageTop) / scale) + 12));
      }
    } catch (error) {
      hudTop = 84;
    }
    // 右下角按钮避让手机圆角/刘海：右侧内缩后再留 14px 与“创建房间”间隔
    const safeRightCss = safe ? Math.max(0, winWidth - safe.right) : 0;
    const rightInsetCss = safeRightCss > 0 ? safeRightCss + 6 : 24;
    const rightInset = Math.ceil(rightInsetCss / barScale);
    const barJoinLeft = Math.max(900, 1560 - rightInset - 156);
    const barCreateLeft = barJoinLeft - 14 - 206;
    const barTipWidth = Math.max(180, barCreateLeft - 16 - 690);
    const next = {
      ready: true,
      stageScale: Number(scale.toFixed(4)),
      stageX: Math.round(centerX),
      stageY: Math.round(centerY),
      bgX: Math.round(winWidth / 2),
      bgY: Math.round(winHeight / 2),
      bgScale: Number(cover.toFixed(4)),
      barScale: Number(barScale.toFixed(4)),
      barCreateLeft,
      barJoinLeft,
      barTipWidth,
      hudTop
    };
    const cur = this.data;
    const changed = !cur.ready
      || next.stageScale !== cur.stageScale
      || next.stageX !== cur.stageX
      || next.stageY !== cur.stageY
      || next.bgX !== cur.bgX
      || next.bgY !== cur.bgY
      || next.bgScale !== cur.bgScale
      || next.barScale !== cur.barScale
      || next.barCreateLeft !== cur.barCreateLeft
      || next.barJoinLeft !== cur.barJoinLeft
      || next.barTipWidth !== cur.barTipWidth
      || next.hudTop !== cur.hudTop;
    if (changed) this.setData(next);
  },

  refresh() {
    const profile = loadProfile();
    const scores = loadScores();
    const settings = getApp().globalData.settings || { sound: true, soundVolume: 1 };
    const modes = VISIBLE_MODES.map(key => {
      const visual = MODE_ICONS[key] || { icon: '牌', red: false, second: '', secondRed: false };
      const score = Number(scores[key]) || 0;
      return {
        key,
        name: MODE_INFO[key].name,
        desc: MODE_INFO[key].desc,
        score,
        scoreText: `${score > 0 ? '+' : ''}${score}`,
        scoreTone: score > 0 ? 'win' : score < 0 ? 'loss' : '',
        icon: visual.icon,
        iconRed: visual.red,
        second: visual.second,
        secondRed: visual.secondRed,
        tag: key === 'mahjong' ? '3–5 人' : `${MODE_INFO[key].seats} 人`
      };
    });
    const totalScore = modes.reduce((sum, item) => sum + (Number(item.score) || 0), 0);
    const roomRef = loadRoomRef();
    const roomRefInfo = roomRef ? {
      code: roomRef.code || '',
      modeName: MODE_INFO[roomRef.mode] ? MODE_INFO[roomRef.mode].name : '牌局',
      rejoining: Boolean(roomRef.left)
    } : null;
    this.settings = settings;
    this.setData({
      profile: { ...profile, char: (profile.nickname || '牌').slice(0, 1) },
      uidShort: String(this.uid || '').slice(-6),
      totalScore,
      scores,
      modes,
      roomRef,
      roomRefInfo,
      serverReady: isServerConfigured()
    });
  },

  handleEvent(event) {
    if (event.type === 'open') {
      this.setData({ connecting: false });
      if (this.pendingJoin) this.sendJoin();
      return;
    }
    if (event.type === 'close') {
      this.setData({ connecting: false, joining: false });
      return;
    }
    if (event.type === 'joined') {
      const ref = { roomId: event.roomId, code: event.code || this.joinCode, mode: '' };
      saveRoomRef(ref);
      this.pendingJoin = '';
      this.setData({ joining: false, modal: '', joinCode: '', joinDigits: ['', '', '', ''], joinCaret: 0 });
      wx.navigateTo({ url: '/pages/lobby/lobby' });
      return;
    }
    if (event.type === 'error' && ['join', 'rejoin', 'create'].includes(event.request)) {
      const message = event.error || '加入失败';
      this.pendingJoin = '';
      this.setData({ joining: false, connecting: false });
      this.openDialog({ title: '进不去房间', content: message, confirmText: '知道了', showCancel: false });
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

  connectForJoin() {
    const code = this.pendingJoin || this.data.joinCode || '';
    this.setData({
      modal: 'join',
      joinCode: code,
      joinDigits: digitsOf(code),
      joinCaret: caretOf(code),
      joining: true,
      connecting: !roomClient.connected
    });
    roomClient.connect();
    if (roomClient.connected) this.sendJoin();
  },

  sendJoin() {
    if (!this.pendingJoin) return;
    const code = this.pendingJoin;
    this.setData({ joining: true });
    roomClient.send({ type: 'join', code, profile: loadProfile() });
  },

  tapNumKey(event) {
    const key = String(event.currentTarget.dataset.key || '');
    if (!/^\d$/.test(key) || this.data.joining || this.data.joinCode.length >= 4) return;
    playSfx('select', this.settings);
    const code = `${this.data.joinCode}${key}`.slice(0, 4);
    this.setData({ joinCode: code, joinDigits: digitsOf(code), joinCaret: caretOf(code) });
  },

  tapNumDelete() {
    if (this.data.joining || !this.data.joinCode) return;
    playSfx('button', this.settings);
    const code = this.data.joinCode.slice(0, -1);
    this.setData({ joinCode: code, joinDigits: digitsOf(code), joinCaret: caretOf(code) });
  },

  tapNumClear() {
    if (this.data.joining || !this.data.joinCode) return;
    playSfx('button', this.settings);
    this.setData({ joinCode: '', joinDigits: ['', '', '', ''], joinCaret: 0 });
  },

  tapPasteCode() {
    if (this.data.joining) return;
    playSfx('button', this.settings);
    wx.getClipboardData({
      success: res => {
        const code = String(res.data || '').replace(/\D/g, '').slice(0, 4);
        if (!code) {
          wx.showToast({ title: '剪贴板里没有数字房间号', icon: 'none' });
          return;
        }
        this.setData({ joinCode: code, joinDigits: digitsOf(code), joinCaret: caretOf(code) });
      },
      fail: () => wx.showToast({ title: '读取剪贴板失败', icon: 'none' })
    });
  },

  tapJoin() {
    const code = this.data.joinCode.trim();
    if (!/^\d{4}$/.test(code)) {
      wx.showToast({ title: '请输入 4 位房间号', icon: 'none' });
      return;
    }
    if (this.data.joining) return;
    playSfx('button', this.settings);
    if (!isServerConfigured()) {
      this.openDialog({ title: '还没配置服务器', content: '请先在 miniprogram/config.js 里填写你的服务器 wss 地址。', confirmText: '知道了', showCancel: false });
      return;
    }
    this.pendingJoin = code;
    this.setData({ joining: true, connecting: !roomClient.connected });
    roomClient.connect();
    if (roomClient.connected) this.sendJoin();
  },

  tapFamily() {
    playSfx('button', this.settings);
    this.setData({ modal: 'join', joinDigits: digitsOf(this.data.joinCode), joinCaret: caretOf(this.data.joinCode) });
  },

  tapModes() {
    playSfx('button', this.settings);
    this.setData({ modal: 'modes' });
  },

  tapBottomCreate() {
    playSfx('button', this.settings);
    this.setData({ modal: 'modes' });
  },

  tapBottomJoin() {
    playSfx('button', this.settings);
    this.setData({ modal: 'join', joinDigits: digitsOf(this.data.joinCode), joinCaret: caretOf(this.data.joinCode) });
  },

  tapCreateFromModal() {
    playSfx('button', this.settings);
    this.setData({ modal: 'modes' });
  },

  closeModal() {
    playSfx('button', this.settings);
    this.pendingJoin = '';
    this.setData({ modal: '', joining: false });
  },

  noop() {},

  tapMode(event) {
    playSfx('select', this.settings);
    const mode = event.currentTarget.dataset.mode;
    this.setData({ modal: '' });
    wx.navigateTo({ url: `/pages/setup/setup?mode=${mode}` });
  },

  tapContinue() {
    playSfx('button', this.settings);
    wx.navigateTo({ url: '/pages/lobby/lobby' });
  },

  tapHistory() {
    playSfx('button', this.settings);
    wx.navigateTo({ url: '/pages/history/history' });
  },

  tapProfile() {
    playSfx('button', this.settings);
    wx.navigateTo({ url: '/pages/profile/profile' });
  },

  tapSettings() {
    playSfx('button', this.settings);
    wx.navigateTo({ url: '/pages/settings/settings' });
  },

  tapTutorial() {
    playSfx('button', this.settings);
    this.setData({ modal: '' });
    wx.navigateTo({ url: '/pages/tutorial/tutorial' });
  },

  onShareAppMessage() {
    return {
      title: '过年啦，来打衡阳跑胡子！',
      path: '/pages/home/home'
    };
  }
});

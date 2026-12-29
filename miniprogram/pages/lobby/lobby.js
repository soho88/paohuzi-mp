import { isServerConfigured } from '../../config.js';
import { ensureUid, clearRoomRef, loadProfile, loadRoomRef, loadSettings, saveRoomRef } from '../../utils/store.js';
import { roomClient } from '../../utils/socket.js';
import { MODE_INFO, avatarPath } from '../../utils/view.js';
import { playSfx } from '../../utils/audio.js';

function seatSummary(room, uid) {
  const mySeat = room.seats.findIndex(seat => !seat.isAI && seat.openid === uid);
  const seats = room.seats.map((seat, index) => ({
    seat: index,
    name: seat.nickname || '牌友',
    avatar: avatarPath(seat),
    char: (seat.nickname || '牌').slice(0, 1),
    isAI: Boolean(seat.isAI),
    isOwner: seat.openid === room.ownerOpenid,
    isMe: index === mySeat,
    ready: Boolean(seat.ready),
    online: seat.isAI || seat.online !== false
  }));
  const isOwner = room.ownerOpenid === uid;
  const canStart = isOwner && room.status === 'waiting'
    && room.seats.every(seat => seat.isAI || seat.ready || seat.openid === room.ownerOpenid);
  return { mySeat, seats, isOwner, canStart };
}

Page({
  data: {
    connected: true,
    roomId: '',
    code: '',
    mode: '',
    modeName: '',
    status: 'waiting',
    seats: [],
    isOwner: false,
    mySeat: -1,
    myReady: false,
    canStart: false,
    capacity: 0,
    filled: 0,
    seatOptions: [3, 4, 5],
    settings: { oneFiveTen: false, discardHu: true, openMelds: true, sixNames: true, mahjongSeats: 3 },
    dialog: { visible: false, title: '', content: '', confirmText: '确定', cancelText: '取消', showCancel: true, danger: false }
  },

  onLoad() {
    this.uid = ensureUid();
    const ref = loadRoomRef();
    this.roomId = ref ? ref.roomId : '';
    this.soundSettings = loadSettings();
  },

  onShow() {
    this.unsubscribe = roomClient.on(event => this.handleEvent(event));
    this.soundSettings = loadSettings();
    if (!this.roomId) {
      this.leaveToHome('还没有房间信息');
      return;
    }
    if (!roomClient.connected) this.setData({ connected: false });
    roomClient.connect();
    if (roomClient.connected) this.sendRejoin();
    if (roomClient.room && roomClient.room.id === this.roomId) {
      this.applyRoom(roomClient.room);
    }
  },

  onHide() {
    if (this.unsubscribe) this.unsubscribe();
    this.unsubscribe = null;
  },

  onUnload() {
    if (this.unsubscribe) this.unsubscribe();
    this.unsubscribe = null;
  },

  sendRejoin() {
    roomClient.send({ type: 'rejoin', roomId: this.roomId, profile: loadProfile() });
  },

  leaveToHome(message) {
    if (message) wx.showToast({ title: message, icon: 'none' });
    setTimeout(() => wx.reLaunch({ url: '/pages/home/home' }), message ? 800 : 0);
  },

  handleEvent(event) {
    if (event.type === 'open') {
      this.setData({ connected: true });
      this.sendRejoin();
      return;
    }
    if (event.type === 'close') {
      this.setData({ connected: false });
      return;
    }
    if (event.type === 'room') {
      if (!event.room || event.room.id !== this.roomId) return;
      if (event.room.status === 'playing' || event.room.status === 'finished') {
        this.applyRoom(event.room);
        this.enterTable();
        return;
      }
      this.applyRoom(event.room);
      return;
    }
    if (event.type === 'left') {
      clearRoomRef();
      wx.reLaunch({ url: '/pages/home/home' });
      return;
    }
    if (event.type === 'kicked' || event.type === 'dissolved') {
      clearRoomRef();
      const content = event.type === 'kicked' ? '你已被房主请出房间' : '房间已解散';
      this.openDialog({
        title: '房间已结束',
        content,
        confirmText: '知道了',
        showCancel: false,
        onConfirm: () => wx.reLaunch({ url: '/pages/home/home' })
      });
      return;
    }
    if (event.type === 'error') {
      if (['rejoin', 'room', 'join'].includes(event.request)) {
        clearRoomRef();
        this.openDialog({
          title: '进不去房间',
          content: event.error || '房间不存在或已解散',
          confirmText: '知道了',
          showCancel: false,
          onConfirm: () => wx.reLaunch({ url: '/pages/home/home' })
        });
        return;
      }
      wx.showToast({ title: event.error || '操作失败', icon: 'none' });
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

  applyRoom(room) {
    this.room = room;
    this.roomId = room.id;
    saveRoomRef({ roomId: room.id, code: room.code, mode: room.mode });
    const summary = seatSummary(room, this.uid);
    this.setData({
      roomId: room.id,
      code: room.code,
      mode: room.mode,
      modeName: MODE_INFO[room.mode] ? MODE_INFO[room.mode].name : '',
      status: room.status,
      seats: summary.seats,
      isOwner: summary.isOwner,
      mySeat: summary.mySeat,
      myReady: summary.mySeat >= 0 ? Boolean(room.seats[summary.mySeat].ready) : false,
      canStart: summary.canStart,
      capacity: room.capacity,
      filled: room.seats.length,
      settings: { sixNames: true, ...room.settings }
    });
  },

  enterTable() {
    if (this.entering) return;
    this.entering = true;
    wx.redirectTo({
      url: '/pages/table/table',
      complete: () => { this.entering = false; }
    });
  },

  toggleReady() {
    if (this.data.isOwner || this.data.mySeat < 0) return;
    playSfx('button', this.soundSettings);
    roomClient.send({ type: 'ready', ready: !this.data.myReady });
  },

  tapStart() {
    if (!this.data.canStart) {
      wx.showToast({ title: '等家人都准备再开始', icon: 'none' });
      return;
    }
    playSfx('button', this.soundSettings);
    roomClient.send({ type: 'start' });
  },

  tapLeave() {
    playSfx('button', this.soundSettings);
    this.openDialog({
      title: '离开房间？',
      content: this.data.isOwner ? '房主离开后会自动转给下一位家人。' : '离开后这个位置会空出来。',
      confirmText: '离开',
      cancelText: '再等等',
      onConfirm: () => roomClient.send({ type: 'leave' })
    });
  },

  tapDissolve() {
    playSfx('button', this.soundSettings);
    this.openDialog({
      title: '解散房间？',
      content: '房间里的所有家人都会被请出。',
      confirmText: '解散',
      danger: true,
      onConfirm: () => roomClient.send({ type: 'dissolve' })
    });
  },

  tapKick(event) {
    const seat = Number(event.currentTarget.dataset.seat);
    const target = this.data.seats.find(item => item.seat === seat);
    if (!target) return;
    this.openDialog({
      title: '请出玩家？',
      content: `把 ${target.name} 移出房间？`,
      confirmText: '请出',
      danger: true,
      onConfirm: () => roomClient.send({ type: 'kick', seat })
    });
  },

  toggleSetting(event) {
    if (!this.data.isOwner) {
      wx.showToast({ title: '只有房主可以改玩法', icon: 'none' });
      return;
    }
    const field = event.currentTarget.dataset.field;
    const settings = { ...this.data.settings, [field]: !this.data.settings[field] };
    this.setData({ settings });
    playSfx('select', this.soundSettings);
    roomClient.send({ type: 'settings', settings });
  },

  pickSeats(event) {
    if (!this.data.isOwner) return;
    const mahjongSeats = Number(event.currentTarget.dataset.seats);
    const settings = { ...this.data.settings, mahjongSeats };
    this.setData({ settings });
    playSfx('select', this.soundSettings);
    roomClient.send({ type: 'settings', settings });
  },

  tapCopy() {
    playSfx('button', this.soundSettings);
    wx.setClipboardData({
      data: this.data.code,
      success: () => wx.showToast({ title: '房间号已复制', icon: 'none' })
    });
  },

  onShareAppMessage() {
    const code = this.data.code;
    return {
      title: `来打衡阳跑胡子！房间号 ${code}`,
      path: `/pages/home/home?join=${code}`
    };
  }
});

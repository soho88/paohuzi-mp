import {
  CARD_THEMES, TABLE_THEMES, addHistory, addScore, clearHandLayout, clearRoomRef, ensureUid, loadHandLayout, loadHistory, loadProfile, loadRoomRef, loadScores, loadSettings, markScored, saveHandLayout, saveRoomRef, saveSettings, wasScored
} from '../../utils/store.js';
import { roomClient } from '../../utils/socket.js';
import { OPENING_STAGES, buildEatChoices, buildOpening, buildTableView, roundFromState } from '../../utils/view.js';
import { buildRoomSummary } from '../../utils/room-summary.js';
import { playAction, playSfx, stopVoice } from '../../utils/audio.js';
import { applyMusicSettings } from '../../utils/music.js';
import { createHandLayout, moveHandCard, syncHandLayout } from '../../shared/hand.js';
import { cardName, isRed } from '../../shared/rules/cards.js';

function layoutSignature(layout) {
  if (!Array.isArray(layout) || !layout.length) return '';
  return layout
    .map(column => (Array.isArray(column) ? column : []).map(tile => `${tile && tile.id}:${tile && tile.card}`).join(','))
    .join('|');
}

function layoutMatchesHand(layout, hand) {
  if (!Array.isArray(layout) || !layout.length || !Array.isArray(hand)) return false;
  const saved = [];
  const ids = new Set();
  for (const column of layout) {
    if (!Array.isArray(column)) return false;
    for (const tile of column) {
      if (!tile || !Number.isInteger(tile.card) || !Number.isInteger(tile.id)) return false;
      if (ids.has(tile.id)) return false;
      ids.add(tile.id);
      saved.push(tile.card);
    }
  }
  if (saved.length !== hand.length) return false;
  const a = saved.slice().sort((x, y) => x - y);
  const b = hand.slice().sort((x, y) => x - y);
  return a.every((card, index) => card === b[index]);
}

Page({
  data: {
    view: null,
    stageScale: 1,
    connected: true,
    eatOpen: false,
    eatChoices: [],
    review: false,
    manualLayout: false,
    dragGhost: null,
    dragGuide: null,
    discardZone: null,
    flyGhost: null,
    opening: null,
    pauseOpen: false,
    chatOpen: false,
    chatBubble: null,
    quickChats: ['快点出牌', '打得好', '等等我', '手气不错', '新年快乐', '再来一局'],
    roomSummaryOpen: false,
    roomSummary: null,
    dialog: { visible: false, title: '', content: '', confirmText: '确定', cancelText: '取消', showCancel: true, danger: false },
    soundOn: true,
    soundVolume: 100,
    musicOn: true,
    musicVolume: 20,
    tableTheme: 'green',
    tableThemes: TABLE_THEMES,
    cardTheme: 'classic',
    cardThemes: CARD_THEMES
  },

  onLoad(options) {
    this.uid = ensureUid();
    const ref = loadRoomRef();
    this.roomId = (options && options.roomId) || roomClient.roomId || (ref ? ref.roomId : '');
    this.layout = null;
    this.layoutSignature = '';
    this.selectedCard = null;
    this.actPending = false;
    this.eatOpen = false;
    this.review = false;
    this.touch = null;
    this.openingTimers = [];
    this.openingActive = false;
    this.flySeq = 0;
    this.stageScale = 0;
    this.updateStageScale();
    this.soundSettings = loadSettings();
    if (!this.roomId) {
      wx.reLaunch({ url: '/pages/home/home' });
    }
  },

  updateStageScale() {
    let info = null;
    try {
      info = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
    } catch (error) {
      info = null;
    }
    if (!info) return;
    const width = info.windowWidth || info.screenWidth || 375;
    const height = info.windowHeight || info.screenHeight || 375;
    const scale = Math.min(width / 960, height / 480);
    if (Math.abs(scale - this.stageScale) > 0.002) {
      this.stageScale = scale;
      this.setData({ stageScale: Number(scale.toFixed(4)) });
    }
  },

  onResize() {
    this.updateStageScale();
  },

  onShow() {
    this.updateStageScale();
    this.unsubscribe = roomClient.on(event => this.handleEvent(event));
    this.soundSettings = loadSettings();
    this.setData({
      soundOn: this.soundSettings.sound,
      soundVolume: Math.round(this.soundSettings.soundVolume * 100),
      musicOn: this.soundSettings.music,
      musicVolume: Math.round(this.soundSettings.musicVolume * 100),
      tableTheme: this.soundSettings.tableTheme || 'green',
      cardTheme: this.soundSettings.cardTheme || 'classic'
    });
    if (!roomClient.connected) this.setData({ connected: false });
    roomClient.connect();
    if (roomClient.connected) this.sendRejoin();
    if (roomClient.room && roomClient.room.id === this.roomId) this.applyRoom(roomClient.room);
  },

  onHide() {
    this.clearHandTouch();
    if (this.unsubscribe) this.unsubscribe();
    this.unsubscribe = null;
    stopVoice();
    this.clearChatBubble();
    if (this.openingActive) this.finishOpening();
  },

  onUnload() {
    this.clearHandTouch();
    if (this.unsubscribe) this.unsubscribe();
    this.unsubscribe = null;
    stopVoice();
    this.clearChatBubble();
    if (this.scorePulseTimer) {
      clearTimeout(this.scorePulseTimer);
      this.scorePulseTimer = null;
    }
    this.clearOpeningTimers();
    // 按系统返回键离开牌桌时，通知服务端由电脑托管，并保留首页“重新加入”入口
    if (this.room && roomClient.roomId === this.roomId) {
      saveRoomRef({ roomId: this.room.id, code: this.room.code, mode: this.room.mode, left: true });
      roomClient.send({ type: 'leave' });
    }
  },

  sendRejoin() {
    roomClient.send({ type: 'rejoin', roomId: this.roomId, profile: loadProfile() });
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
    if (event.type === 'joined') {
      this.roomId = event.roomId;
      return;
    }
    if (event.type === 'room') {
      if (!event.room || event.room.id !== this.roomId) return;
      this.applyRoom(event.room);
      return;
    }
    if (event.type === 'chat') {
      if (event.roomId && event.roomId !== this.roomId) return;
      this.showChatBubble(Number(event.seat), String(event.text || ''));
      return;
    }
    if (event.type === 'left') {
      const room = this.room;
      if (event.dissolved || !room) {
        clearRoomRef();
      } else {
        saveRoomRef({ roomId: room.id, code: room.code, mode: room.mode, left: true });
      }
      wx.reLaunch({ url: '/pages/home/home' });
      return;
    }
    if (event.type === 'kicked' || event.type === 'dissolved') {
      clearRoomRef();
      this.openDialog({
        title: '房间已结束',
        content: event.type === 'kicked' ? '你已被房主请出房间' : '房间已解散',
        confirmText: '知道了',
        showCancel: false,
        onConfirm: () => wx.reLaunch({ url: '/pages/home/home' })
      });
      return;
    }
    if (event.type === 'error') {
      this.actPending = false;
      const message = event.error || '操作失败';
      if (['rejoin', 'room'].includes(event.request) && /房间|不在/.test(message)) {
        clearRoomRef();
        this.openDialog({
          title: '进不去房间',
          content: message,
          confirmText: '知道了',
          showCancel: false,
          onConfirm: () => wx.reLaunch({ url: '/pages/home/home' })
        });
        return;
      }
      wx.showToast({ title: message, icon: 'none' });
    }
  },

  applyRoom(room) {
    this.room = room;
    this.roomId = room.id;
    this.actPending = false;
    saveRoomRef({ roomId: room.id, code: room.code, mode: room.mode });
    if (!room.state) {
      if (room.status === 'waiting') {
        this.room = null;
        wx.redirectTo({ url: '/pages/lobby/lobby' });
      }
      return;
    }
    const round = roundFromState(room.state);
    const mySeat = room.seats.findIndex(seat => !seat.isAI && seat.openid === this.uid);
    if (mySeat < 0) return;
    const rules = round.rules;
    const mahjong = rules.mode === 'mahjong';

    const identity = `${room.id}:${room.roundNo}`;
    const isNewRound = this.roundIdentity !== identity;
    const hand = round.players[mySeat].hand;
    if (isNewRound) {
      this.roundIdentity = identity;
      this.layout = null;
      this.layoutSignature = '';
      const savedLayout = loadHandLayout(identity);
      if (savedLayout && layoutMatchesHand(savedLayout, hand)) {
        this.layout = savedLayout;
        this.layoutSignature = layoutSignature(savedLayout);
      } else if (savedLayout) {
        clearHandLayout();
      }
      this.selectedCard = null;
      this.eatOpen = false;
      this.review = false;
    }

    if (this.layout) {
      this.layout = syncHandLayout(this.layout, hand, rules.patterns, new Set(), mahjong);
      if (!this.layout.length) {
        this.layout = null;
        this.layoutSignature = '';
      } else {
        const signature = layoutSignature(this.layout);
        if (signature !== this.layoutSignature) {
          this.layoutSignature = signature;
          saveHandLayout(this.roundIdentity, this.layout);
        }
      }
    }
    if (this.selectedCard !== null && this.selectedCard !== undefined) {
      const canDiscard = round.phase === 'discard' && round.seat === mySeat;
      const valid = canDiscard && round.options.some(option => option.type === '出' && option.card === this.selectedCard);
      if (!valid) this.selectedCard = null;
    }
    if (this.eatOpen) {
      const canEat = round.phase === 'response' && round.seat === mySeat
        && round.options.some(option => option.type === '吃');
      if (!canEat) this.eatOpen = false;
    }

    let newlyFinished = false;
    if (round.phase === 'finished' && room.state.result && room.roundNo) {
      const result = room.state.result;
      const deltas = Array.isArray(result.delta) ? result.delta : [];
      const needsScore = !wasScored(room.id, room.roundNo);
      if (needsScore) addScore(rules.mode, deltas[mySeat] || 0);
      const recorded = loadHistory().some(item => item && (
        (item.roomId === room.id && item.roundNo === room.roundNo)
        || (typeof item.id === 'string' && item.id.endsWith(`_${room.id}_${room.roundNo}`))
      ));
      if (!recorded) {
        addHistory({
          id: `${Date.now()}_${room.id}_${room.roundNo}`,
          roomId: room.id,
          time: Date.now(),
          mode: rules.mode,
          modeName: rules.name || rules.mode,
          code: room.code || '',
          roundNo: room.roundNo,
          winner: result.winner === undefined ? null : result.winner,
          winnerName: result.winner !== null && result.winner !== undefined && room.seats[result.winner]
            ? room.seats[result.winner].nickname : '',
          huxi: result.hu && Number.isFinite(result.hu.huxi) ? result.hu.huxi : 0,
          kind: result.kind || '',
          myDelta: deltas[mySeat] || 0,
          players: room.seats.map((seat, index) => ({
            name: seat.nickname || (index === mySeat ? '我' : '牌友'),
            isMe: index === mySeat,
            isAI: Boolean(seat.isAI),
            delta: deltas[index] || 0
          }))
        });
        console.info('[history] 已记录本局', room.code || room.id, room.roundNo);
      }
      if (needsScore) markScored(room.id, room.roundNo);
      newlyFinished = needsScore || !recorded;
    }
    if (newlyFinished) this.pulseScorePoints();

    const events = room.state.events || [];
    const roundKey = `${room.id}:${room.roundNo}`;
    let flyEvent = null;
    if (this.seenRoundKey !== roundKey) {
      this.seenRoundKey = roundKey;
      this.lastEventCount = events.length;
    } else if (events.length > this.lastEventCount) {
      const last = events[events.length - 1];
      this.lastEventCount = events.length;
      if (!this.openingActive) {
        playAction(last, round, mySeat, this.soundSettings);
        flyEvent = last;
      }
    }

    this.round = round;
    this.mySeat = mySeat;
    this.renderView();

    if (this.openingActive && round.phase === 'finished') this.finishOpening();
    if (flyEvent) {
      const event = flyEvent;
      wx.nextTick(() => this.animateEvent(event));
    }
    if (isNewRound && !this.openingActive && room.status === 'playing' && round.phase !== 'finished'
      && Number.isFinite(room.roundStartedAt) && Date.now() - room.roundStartedAt < 8000) {
      this.beginOpening();
    }
  },

  // ---------- 开局动画 ----------

  clearOpeningTimers() {
    if (!this.openingTimers) return;
    for (const timer of this.openingTimers) clearTimeout(timer);
    this.openingTimers = [];
  },

  beginOpening() {
    if (!this.room || !this.round) return;
    this.clearOpeningTimers();
    this.openingActive = true;
    this.lastEventCount = (this.room.state.events || []).length;
    playSfx('shuffle', this.soundSettings);
    this.showOpeningStage(0);
  },

  showOpeningStage(index) {
    if (!this.openingActive || !this.room || !this.round) return;
    if (index >= OPENING_STAGES.length) {
      this.finishOpening();
      return;
    }
    const stage = OPENING_STAGES[index];
    const opening = buildOpening(this.room, this.round, this.mySeat, index);
    this.setData({ opening });
    if (stage.key === 'deal') {
      for (let step = 0; step < 4; step++) {
        const timer = setTimeout(() => playSfx('card', this.soundSettings), 120 + step * 260);
        this.openingTimers.push(timer);
      }
    }
    const timer = setTimeout(() => this.showOpeningStage(index + 1), stage.duration);
    this.openingTimers.push(timer);
  },

  finishOpening() {
    this.clearOpeningTimers();
    this.openingActive = false;
    const events = this.room && this.room.state ? this.room.state.events || [] : [];
    this.lastEventCount = events.length;
    if (this.data.opening) this.setData({ opening: null });
  },

  skipOpening() {
    if (!this.openingActive) return;
    playSfx('button', this.soundSettings);
    this.finishOpening();
  },

  // ---------- 飞牌动画 ----------

  animateEvent(event) {
    if (!event || !this.view || this.openingActive) return;
    const type = event.type;
    if (!['摸', '出', '吃', '碰', '偎', '提', '跑', '胡'].includes(type)) return;
    const seatSelector = seat => (seat === this.mySeat ? '.seat-me' : `.seat-n${seat}`);
    let fromSelector;
    let toSelector;
    if (type === '摸') {
      fromSelector = '.deck-tile';
      toSelector = '.last-play';
    } else if (type === '出') {
      fromSelector = seatSelector(event.seat);
      toSelector = '.last-play';
    } else {
      fromSelector = '.last-play';
      toSelector = seatSelector(event.seat);
    }
    const card = event.card;
    const face = Number.isInteger(card) ? cardName(card) : '牌';
    const red = Number.isInteger(card) && isRed(card);
    wx.createSelectorQuery()
      .select(fromSelector).boundingClientRect()
      .select(toSelector).boundingClientRect()
      .exec(result => {
        const from = result && result[0];
        const to = result && result[1];
        if (!from || !to || !from.width || !to.width || !this.view) return;
        const x = from.left + from.width / 2;
        const y = from.top + from.height / 2;
        const dx = to.left + to.width / 2 - x;
        const dy = to.top + to.height / 2 - y;
        const id = (this.flySeq = (this.flySeq || 0) + 1);
        this.setData({ flyGhost: { id, face, red, x, y, transform: 'translate(0px, 0px)' } });
        wx.nextTick(() => {
          if (this.flySeq !== id) return;
          this.setData({ flyGhost: { id, face, red, x, y, transform: `translate(${dx}px, ${dy}px)` } });
        });
        setTimeout(() => {
          if (this.flySeq === id) this.setData({ flyGhost: null });
        }, 360);
      });
  },

  roomScores(roomId) {
    const totals = {};
    if (!roomId) return totals;
    for (const item of loadHistory()) {
      if (!item || item.roomId !== roomId || !Array.isArray(item.players)) continue;
      item.players.forEach((player, index) => {
        totals[index] = (totals[index] || 0) + (Number(player && player.delta) || 0);
      });
    }
    return totals;
  },

  pulseScorePoints() {
    const seats = this.room && Array.isArray(this.room.seats) ? this.room.seats.map((_, index) => index) : [];
    this.scorePulseSeats = new Set(seats);
    if (this.scorePulseTimer) clearTimeout(this.scorePulseTimer);
    this.scorePulseTimer = setTimeout(() => {
      this.scorePulseTimer = null;
      this.scorePulseSeats = null;
      if (this.view && this.room && this.round) this.renderView();
    }, 1500);
  },

  renderView() {
    if (!this.room || !this.round) return;
    const mode = this.round.rules.mode;
    const scores = loadScores();
    const view = buildTableView(this.room, {
      myUid: this.uid,
      layout: this.layout,
      selectedCard: this.selectedCard,
      review: this.review,
      myScore: scores[mode] || 0,
      roomScores: this.roomScores(this.room.id),
      scorePulseSeats: this.scorePulseSeats
    });
    if (!view) return;
    this.view = view;
    let eatChoices = [];
    if (this.eatOpen && view.controls.myTurn) eatChoices = buildEatChoices(this.round);
    const eatOpen = this.eatOpen && eatChoices.length > 0;
    this.eatOpen = eatOpen;
    this.setData({
      view,
      eatOpen,
      eatChoices,
      review: this.review,
      manualLayout: Boolean(this.layout)
    });
  },

  noop() {},

  // ---------- 手牌点选与拖动理牌 ----------

  findTile(column, index) {
    if (!this.view) return null;
    const stack = this.view.me.handStacks.find(item => item.index === column);
    return stack ? stack.tiles.find(tile => tile.index === index) : null;
  },

  clearHandTouch() {
    this.touch = null;
    if (this.data.dragGhost || this.data.dragGuide || this.data.discardZone) {
      this.setData({ dragGhost: null, dragGuide: null, discardZone: null });
    }
  },

  onHandTouchStart(event) {
    if (!this.view || this.view.finished) return;
    const touch = event.touches && event.touches[0];
    if (!touch) return;
    const data = event.currentTarget.dataset;
    this.clearHandTouch();
    const state = {
      id: Number(data.id),
      card: Number(data.card),
      col: Number(data.col),
      idx: Number(data.idx),
      startX: touch.clientX,
      startY: touch.clientY,
      moved: false,
      canDiscard: false,
      discardActive: false,
      discardZone: null,
      rects: null,
      felt: null,
      scale: this.data.stageScale || 1,
      lockedStack: false
    };
    const stack = this.view.me.handStacks.find(item => item.index === state.col);
    const stackTiles = stack ? stack.tiles : [];
    state.lockedStack = stackTiles.length >= 3 && stackTiles.every(tile => tile.card === stackTiles[0].card);
    // 轮到出牌且这张牌允许出时，拖到上方区域松手即可直接出牌
    const tile = this.view.controls.canDiscard ? this.findTile(state.col, state.idx) : null;
    state.canDiscard = Boolean(tile && tile.selectable);
    if (state.lockedStack && !state.canDiscard) return;
    this.touch = state;
    // 提前量好牌桌和每张手牌的位置，拖动松手时才能马上算出落点
    wx.createSelectorQuery().select('.felt').boundingClientRect()
      .selectAll('.hand-card').fields({ rect: true, dataset: true, size: true })
      .exec(result => {
        const felt = result && result[0];
        if (felt && Number.isFinite(felt.top) && Number.isFinite(felt.bottom)) {
          state.felt = { left: felt.left, right: felt.right, top: felt.top, bottom: felt.bottom, width: felt.width };
        }
        const rects = (result && result[1]) || [];
        state.rects = rects.map(rect => ({
          id: Number(rect.dataset.id),
          col: Number(rect.dataset.col),
          idx: Number(rect.dataset.idx),
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom
        })).filter(rect => Number.isFinite(rect.id) && Number.isFinite(rect.col) && Number.isFinite(rect.idx));
        const first = rects[0];
        if (first && first.width) state.scale = first.width / 46;
      });
  },

  buildDiscardZone(state) {
    const scale = state.scale || this.data.stageScale || 1;
    let felt = state.felt;
    if (!felt) {
      try {
        const info = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync();
        const width = 960 * scale;
        const height = 480 * scale;
        const left = (info.windowWidth - width) / 2;
        const top = (info.windowHeight - height) / 2;
        felt = { left, top, right: left + width, bottom: top + height };
      } catch (error) {
        return null;
      }
    }
    const left = felt.left + 60 * scale;
    const top = felt.top + 66 * scale;
    const width = 840 * scale;
    const height = 126 * scale;
    return { left, top, width, height, right: left + width, bottom: top + height, active: false };
  },

  onHandTouchMove(event) {
    const state = this.touch;
    if (!state) return;
    const touch = event.touches && event.touches[0];
    if (!touch) return;
    const dx = touch.clientX - state.startX;
    const dy = touch.clientY - state.startY;
    if (!state.moved && Math.hypot(dx, dy) < 10) return;
    if (!state.moved) {
      state.moved = true;
      if (state.canDiscard) {
        // 可出牌时拖动即出现上方出牌区，直接拖进去松手即可出牌
        const zone = this.buildDiscardZone(state);
        if (zone) {
          state.discardZone = zone;
          this.setData({
            dragGuide: null,
            discardZone: { left: zone.left, top: zone.top, width: zone.width, height: zone.height, active: false }
          });
        } else if (!state.lockedStack) {
          const dragGuide = this.buildDragGuide(state);
          if (dragGuide) this.setData({ dragGuide });
        }
      } else if (!state.lockedStack) {
        const dragGuide = this.buildDragGuide(state);
        if (dragGuide) this.setData({ dragGuide });
      }
    }
    const tile = this.findTile(state.col, state.idx);
    const patch = {};
    if (tile) {
      patch.dragGhost = { face: tile.face, red: tile.red, x: touch.clientX - 21, y: touch.clientY - 58 };
    }
    if (state.canDiscard && state.discardZone) {
      const zone = state.discardZone;
      const active = touch.clientX >= zone.left && touch.clientX <= zone.right
        && touch.clientY >= zone.top && touch.clientY <= zone.bottom;
      if (active !== state.discardActive) {
        state.discardActive = active;
        patch['discardZone.active'] = active;
      }
    }
    if (patch.dragGhost || patch['discardZone.active'] !== undefined) this.setData(patch);
  },

  onHandTouchEnd(event) {
    const state = this.touch;
    this.touch = null;
    if (!state) return;
    const touch = event.changedTouches && event.changedTouches[0];
    const zone = state.canDiscard ? state.discardZone : null;
    const inZone = Boolean(zone && touch && event.type !== 'touchcancel'
      && touch.clientX >= zone.left && touch.clientX <= zone.right
      && touch.clientY >= zone.top && touch.clientY <= zone.bottom);
    if (!state.moved) {
      const tile = this.findTile(state.col, state.idx);
      if (!this.view || !this.view.controls.canDiscard || !tile || !tile.selectable) return;
      this.selectedCard = this.selectedCard === state.card ? null : state.card;
      playSfx('select', this.soundSettings);
      this.renderView();
      return;
    }
    this.setData({ dragGhost: null, dragGuide: null, discardZone: null });
    if (inZone) {
      this.discardHandCard(state.card);
      return;
    }
    if (state.lockedStack) return;
    if (event.type === 'touchcancel' || !touch || !state.rects || !state.rects.length) return;
    const target = this.findDropTarget(state, touch.clientX, touch.clientY);
    if (!target) return;
    const currentLayout = this.layout
      || createHandLayout(this.round.players[this.mySeat].hand, this.round.rules.patterns, this.round.rules.mode === 'mahjong');
    const moved = moveHandCard(currentLayout, { column: state.col, index: state.idx }, target);
    if (moved !== currentLayout) {
      this.layout = moved;
      this.layoutSignature = layoutSignature(moved);
      saveHandLayout(this.roundIdentity, moved);
      playSfx('select', this.soundSettings);
      this.renderView();
    }
  },

  // 拖动时在上方标出「取消」和「新增一列」两个区域，和原版一致
  buildDragGuide(state) {
    if (!state.rects || !state.rects.length || !state.felt) return null;
    const scale = state.scale || this.data.stageScale || 1;
    const felt = state.felt;
    const handTop = Math.min(...state.rects.map(rect => rect.top));
    const insertionTop = handTop - 24 * scale;
    const cancel = (felt.top + insertionTop) / 2;
    const cancelHeight = Math.max(0, cancel - felt.top);
    const newHeight = Math.max(0, insertionTop - cancel);
    if (cancelHeight + newHeight < 8) return null;
    return { left: felt.left, top: felt.top, width: felt.width, cancelHeight, newHeight };
  },

  // 手牌拖动落点规则：
  // 拖到上方空白处取消；手牌上方/左右两侧松手新增一列；拖到某一摞上按位置插入（每摞最多 4 张）
  findDropTarget(state, x, y) {
    const rects = state.rects;
    if (!rects || !rects.length) return null;
    const columns = new Map();
    for (const rect of rects) {
      if (!columns.has(rect.col)) columns.set(rect.col, []);
      columns.get(rect.col).push(rect);
    }
    const stacks = [...columns.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([column, tiles]) => {
        tiles.sort((a, b) => a.idx - b.idx);
        return {
          column,
          tiles,
          left: Math.min(...tiles.map(tile => tile.left)),
          right: Math.max(...tiles.map(tile => tile.right)),
          top: Math.min(...tiles.map(tile => tile.top)),
          bottom: Math.max(...tiles.map(tile => tile.bottom))
        };
      });
    const scale = state.scale || this.data.stageScale || 1;
    const handTop = Math.min(...stacks.map(stack => stack.top));
    const insertionTop = handTop - 24 * scale;
    if (state.felt) {
      const cancel = (state.felt.top + insertionTop) / 2;
      if (y < cancel || y > state.felt.bottom) return null;
    }
    if (y < insertionTop || x < stacks[0].left || x > stacks[stacks.length - 1].right) {
      const next = stacks.find(stack => x < (stack.left + stack.right) / 2);
      return { newColumn: true, column: next ? next.column : stacks.length };
    }
    let stack = stacks[stacks.length - 1];
    for (let index = 0; index < stacks.length - 1; index++) {
      if (x < (stacks[index].right + stacks[index + 1].left) / 2) {
        stack = stacks[index];
        break;
      }
    }
    if (stack.tiles.length >= 4) return null;
    const slot = stack.tiles.filter(tile => (tile.top + tile.bottom) / 2 < y).length;
    return {
      column: stack.column,
      index: slot + (stack.column === state.col && slot >= state.idx ? 1 : 0)
    };
  },

  tapAutoHand() {
    this.layout = null;
    this.layoutSignature = '';
    clearHandLayout();
    playSfx('select', this.soundSettings);
    this.renderView();
  },

  // ---------- 出牌与响应 ----------

  tapAction(event) {
    const data = event.currentTarget.dataset;
    if (data.type === 'eat') {
      this.openEatChooser();
      return;
    }
    this.sendAct(Number(data.index));
  },

  discardHandCard(card) {
    if (!this.view || !this.view.controls.canDiscard || !this.round) return;
    const optionIndex = this.round.options.findIndex(option => option.type === '出' && option.card === card);
    if (optionIndex < 0) return;
    this.sendAct(optionIndex);
  },

  tapDiscard() {
    if (!this.view || !this.view.controls.canDiscard || this.selectedCard === null || this.selectedCard === undefined) return;
    this.discardHandCard(this.selectedCard);
  },

  openEatChooser() {
    if (!this.round) return;
    const choices = buildEatChoices(this.round);
    if (!choices.length) return;
    playSfx('select', this.soundSettings);
    this.eatOpen = true;
    this.setData({ eatOpen: true, eatChoices: choices });
  },

  closeEat() {
    this.eatOpen = false;
    this.setData({ eatOpen: false, eatChoices: [] });
  },

  tapEatChoice(event) {
    const index = Number(event.currentTarget.dataset.index);
    this.eatOpen = false;
    this.setData({ eatOpen: false, eatChoices: [] });
    this.sendAct(index);
  },

  sendAct(index) {
    if (this.actPending) return;
    this.actPending = true;
    playSfx('button', this.soundSettings);
    roomClient.send({ type: 'act', index });
  },

  // ---------- 结算与回看 ----------

  tapAgain() {
    if (!this.view || !this.view.settlement || this.view.settlement.myReady) return;
    playSfx('button', this.soundSettings);
    roomClient.send({ type: 'ready', ready: true });
  },

  tapReview() {
    this.review = !this.review;
    playSfx('button', this.soundSettings);
    this.renderView();
  },

  tapKick(event) {
    const seat = Number(event.currentTarget.dataset.seat);
    const target = this.view && this.view.settlement
      ? this.view.settlement.kickable.find(item => item.seat === seat)
      : null;
    if (!target) return;
    this.openDialog({
      title: '换成电脑？',
      content: `把 ${target.name} 的位置换成电脑牌友，然后开始下一局。`,
      confirmText: '换电脑',
      onConfirm: () => roomClient.send({ type: 'kick', seat })
    });
  },

  tapHome() {
    if (!this.view) return;
    playSfx('button', this.soundSettings);
    const finished = this.view.finished;
    this.openDialog({
      title: finished ? '返回首页？' : '离开牌桌？',
      content: finished
        ? '返回首页后，你的位置会由电脑托管，之后可在首页点「重新加入」回来。'
        : '离开后你的位置会由电脑托管，本局继续打完；之后可在首页点「重新加入」回来。',
      confirmText: '返回首页',
      onConfirm: () => {
        playSfx('button', this.soundSettings);
        roomClient.send({ type: 'leave' });
      }
    });
  },

  // ---------- 本房总榜 ----------

  openRoomSummary() {
    if (!this.room) return;
    playSfx('button', this.soundSettings);
    const modeName = this.round && this.round.rules ? this.round.rules.name || this.view.modeName : (this.view ? this.view.modeName : '');
    const summary = buildRoomSummary(loadHistory(), this.room.id);
    this.setData({
      roomSummaryOpen: true,
      roomSummary: {
        ...summary,
        modeName: summary.modeName || modeName || '牌局',
        code: this.room.code || ''
      }
    });
  },

  closeRoomSummary() {
    playSfx('button', this.soundSettings);
    this.setData({ roomSummaryOpen: false });
  },

  // ---------- 快捷语 ----------

  openQuickChat() {
    playSfx('button', this.soundSettings);
    this.setData({ chatOpen: true });
  },

  closeQuickChat() {
    this.setData({ chatOpen: false });
  },

  sendQuickChat(event) {
    const text = String(event.currentTarget.dataset.text || '');
    if (!this.data.quickChats.includes(text)) return;
    this.setData({ chatOpen: false });
    if (!roomClient.connected) {
      wx.showToast({ title: '网络断开中，稍后再发', icon: 'none' });
      return;
    }
    playSfx('button', this.soundSettings);
    this.showChatBubble(this.mySeat, text);
    roomClient.send({ type: 'chat', text });
  },

  showChatBubble(seat, text) {
    if (!Number.isInteger(seat) || !text) return;
    if (this.chatTimer) clearTimeout(this.chatTimer);
    this.setData({ chatBubble: { key: Date.now(), seat, text: String(text).slice(0, 12) } });
    this.chatTimer = setTimeout(() => {
      this.chatTimer = null;
      this.setData({ chatBubble: null });
    }, 2600);
  },

  clearChatBubble() {
    if (this.chatTimer) {
      clearTimeout(this.chatTimer);
      this.chatTimer = null;
    }
    if (this.data.chatBubble) this.setData({ chatBubble: null });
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

  tapTutorial() {
    if (!this.view) return;
    wx.navigateTo({ url: `/pages/tutorial/tutorial?mode=${this.view.mode}` });
  },

  openSettings() {
    this.setData({ pauseOpen: true });
  },

  closeSettings() {
    this.setData({ pauseOpen: false });
  },

  toggleSound() {
    this.soundSettings = saveSettings({ ...this.soundSettings, sound: !this.soundSettings.sound });
    getApp().globalData.settings = this.soundSettings;
    this.setData({ soundOn: this.soundSettings.sound });
    playSfx('button', { sound: true, soundVolume: this.soundSettings.soundVolume });
  },

  onVolumeChange(event) {
    const value = Number(event.detail.value) / 100;
    this.soundSettings = saveSettings({ ...this.soundSettings, soundVolume: value });
    getApp().globalData.settings = this.soundSettings;
    this.setData({ soundVolume: Number(event.detail.value) });
  },

  toggleMusic() {
    this.soundSettings = saveSettings({ ...this.soundSettings, music: !this.soundSettings.music });
    getApp().globalData.settings = this.soundSettings;
    applyMusicSettings(this.soundSettings);
    this.setData({ musicOn: this.soundSettings.music });
  },

  onMusicVolumeChange(event) {
    const value = Number(event.detail.value) / 100;
    this.soundSettings = saveSettings({ ...this.soundSettings, musicVolume: value });
    getApp().globalData.settings = this.soundSettings;
    applyMusicSettings(this.soundSettings);
    this.setData({ musicVolume: Number(event.detail.value) });
  },

  pickTheme(event) {
    const theme = event.currentTarget.dataset.theme;
    if (!TABLE_THEMES.some(item => item.key === theme) || theme === this.soundSettings.tableTheme) return;
    this.soundSettings = saveSettings({ ...this.soundSettings, tableTheme: theme });
    getApp().globalData.settings = this.soundSettings;
    this.setData({ tableTheme: this.soundSettings.tableTheme });
    playSfx('select', this.soundSettings);
  },

  pickCardTheme(event) {
    const theme = event.currentTarget.dataset.theme;
    if (!CARD_THEMES.some(item => item.key === theme) || theme === this.soundSettings.cardTheme) return;
    this.soundSettings = saveSettings({ ...this.soundSettings, cardTheme: theme });
    getApp().globalData.settings = this.soundSettings;
    this.setData({ cardTheme: this.soundSettings.cardTheme });
    playSfx('select', this.soundSettings);
  },

  onShareAppMessage() {
    const code = this.room ? this.room.code : '';
    return {
      title: `来打衡阳跑胡子！房间号 ${code}`,
      path: `/pages/home/home?join=${code}`
    };
  }
});

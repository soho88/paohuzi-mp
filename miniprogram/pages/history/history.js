import { clearHistory, loadHistory, loadScores, loadSettings } from '../../utils/store.js';
import { MODE_INFO, VISIBLE_MODES } from '../../utils/view.js';
import { playSfx } from '../../utils/audio.js';

function pad(value) {
  return String(value).padStart(2, '0');
}

function timeText(ts) {
  const date = new Date(Number(ts) || Date.now());
  return `${date.getMonth() + 1}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

Page({
  data: {
    filter: 'all',
    filters: [],
    records: [],
    total: 0,
    scores: {},
    dialog: { visible: false, title: '', content: '', confirmText: '确定', cancelText: '取消', showCancel: true, danger: false }
  },

  onLoad() {
    this.soundSettings = loadSettings();
    this.setData({
      filters: [
        { key: 'all', label: '全部' },
        ...VISIBLE_MODES.map(key => ({ key, label: MODE_INFO[key].name }))
      ]
    });
  },

  onShow() {
    this.refresh();
  },

  refresh() {
    const raw = loadHistory();
    const records = raw.map(item => ({
      ...item,
      timeText: timeText(item.time),
      winnerText: item.winnerName ? `胡家 ${item.winnerName} · ${item.huxi || 0} 胡息` : '黄庄',
      players: Array.isArray(item.players) ? item.players : [],
      myDelta: Number(item.myDelta) || 0
    })).sort((a, b) => (b.time || 0) - (a.time || 0));
    const filter = this.data.filter;
    const visible = filter === 'all' ? records : records.filter(item => item.mode === filter);
    this.setData({ records: visible, total: records.length, scores: loadScores() });
  },

  pickFilter(event) {
    const key = event.currentTarget.dataset.key;
    if (key === this.data.filter) return;
    playSfx('select', this.soundSettings);
    this.setData({ filter: key }, () => this.refresh());
  },

  tapClear() {
    playSfx('button', this.soundSettings);
    this.openDialog({
      title: '清空战绩',
      content: '确定清空本机记录的所有对局吗？',
      confirmText: '清空',
      danger: true,
      onConfirm: () => {
        clearHistory();
        this.refresh();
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

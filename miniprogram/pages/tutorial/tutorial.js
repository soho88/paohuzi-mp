import { buildTutorial } from '../../utils/tutorial-data.js';
import { MODE_INFO, VISIBLE_MODES } from '../../utils/view.js';

function decorate(passages) {
  return passages.map((block, blockIndex) => {
    const key = `b${blockIndex}`;
    if (block.type === 'table') {
      return {
        ...block,
        key,
        head: block.head.map((cell, cellIndex) => ({ key: `h${cellIndex}`, text: cell })),
        rows: block.rows.map((row, rowIndex) => ({
          key: `r${rowIndex}`,
          cells: row.map((cell, cellIndex) => ({ key: `c${cellIndex}`, text: cell }))
        }))
      };
    }
    if (block.type === 'list') {
      return {
        ...block,
        key,
        items: block.items.map((item, itemIndex) => ({ key: `i${itemIndex}`, text: item }))
      };
    }
    return { ...block, key };
  });
}

Page({
  data: {
    modes: [],
    mode: 'six',
    tabs: [],
    tab: 'start',
    tabLabel: '',
    page: 0,
    pageCount: 0,
    pageDots: [],
    blocks: []
  },

  onLoad(options) {
    const mode = options && VISIBLE_MODES.includes(options.mode) ? options.mode : 'six';
    const modes = VISIBLE_MODES.map(key => ({ key, name: MODE_INFO[key].name }));
    this.setData({ modes });
    this.setMode(mode);
  },

  setMode(mode) {
    const target = VISIBLE_MODES.includes(mode) ? mode : 'six';
    this.fullTabs = buildTutorial(target);
    const activeTab = this.fullTabs.find(tab => tab.key === this.data.tab) || this.fullTabs[0];
    this.openTab(target, activeTab);
    wx.setNavigationBarTitle({ title: `${MODE_INFO[target].name} · 教程` });
  },

  openTab(mode, tab) {
    this.tabPages = tab.blocks.map(block => decorate([block])[0]);
    const total = this.tabPages.length;
    this.setData({
      mode,
      tab: tab.key,
      tabLabel: tab.label,
      tabs: this.fullTabs.map(item => ({ key: item.key, label: item.label })),
      page: 0,
      pageCount: total,
      pageDots: Array.from({ length: total }, (_, index) => ({
        key: `d${index}`,
        index,
        active: index === 0
      })),
      blocks: total ? [this.tabPages[0]] : []
    });
  },

  pickMode(event) {
    const mode = event.currentTarget.dataset.mode;
    if (mode === this.data.mode || !MODE_INFO[mode]) return;
    this.setMode(mode);
  },

  pickTab(event) {
    const key = event.currentTarget.dataset.tab;
    const tab = this.fullTabs.find(item => item.key === key);
    if (!tab || tab.key === this.data.tab) return;
    this.openTab(this.data.mode, tab);
  },

  showPage(index) {
    const pages = this.tabPages || [];
    if (!pages.length || index < 0 || index >= pages.length) return;
    this.setData({
      page: index,
      pageDots: pages.map((_, pageIndex) => ({
        key: `d${pageIndex}`,
        index: pageIndex,
        active: pageIndex === index
      })),
      blocks: [pages[index]]
    });
  },

  prevPage() {
    this.showPage(this.data.page - 1);
  },

  nextPage() {
    if (this.data.page >= this.data.pageCount - 1) {
      this.finishTutorial();
      return;
    }
    this.showPage(this.data.page + 1);
  },

  goPage(event) {
    this.showPage(Number(event.currentTarget.dataset.index));
  },

  finishTutorial() {
    if (getCurrentPages().length > 1) wx.navigateBack();
    else wx.reLaunch({ url: '/pages/home/home' });
  }
});

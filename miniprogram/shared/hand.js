import { countCard, hasCards, huxi, sortCards, takeCards } from './rules/cards.js';
import { findMahjongHu } from './rules/mahjong.js';

function toAewCode(card) {
  return card < 10 ? card + 1 : card + 7;
}

function fromAewCode(code) {
  return code <= 10 ? code - 1 : code - 7;
}

// 与参考端默认理牌（GetCanCardDataOne）一致：先成组，再按每组首张牌值升序排列，杂项每 3 张一摞
function arrangePaohuzi(hand, patterns) {
  const counts = new Array(48).fill(0);
  for (const card of hand) {
    const code = toAewCode(card);
    if (code >= 1 && code <= 26) counts[code]++;
  }
  const yiWuShi = Array.isArray(patterns) && patterns.some(pattern =>
    pattern.length === 3 && pattern[0] === 0 && pattern[1] === 4 && pattern[2] === 9);
  const threeCardSets = [[2, 7, 10], [18, 23, 26], [1, 2, 3], [17, 18, 19]];
  if (yiWuShi) threeCardSets.push([1, 5, 10], [17, 21, 26]);
  const groups = [];
  const doubles = [];
  for (let i = 1; i <= 26; i++) {
    if (counts[i] === 4) {
      groups.push([i, i, i, i]);
      counts[i] = 0;
    }
    if (counts[i] === 3) {
      groups.push([i, i, i]);
      counts[i] = 0;
    }
    if (counts[i] === 2) {
      doubles.push(i);
      counts[i] = 0;
    }
    for (const [a, b, c] of threeCardSets) {
      if (counts[a] === 1 && counts[b] === 1 && counts[c] === 1) {
        groups.push([c, b, a]);
        counts[a] = 0;
        counts[b] = 0;
        counts[c] = 0;
      }
    }
    if (counts[i] === 1 && counts[i + 1] === 1 && counts[i + 2] === 1) {
      groups.push([i + 2, i + 1, i]);
      counts[i] = 0;
      counts[i + 1] = 0;
      counts[i + 2] = 0;
    }
  }
  // 绞：一对 + 同点数另一字号单张
  for (let index = 0; index < doubles.length; index++) {
    const pair = doubles[index];
    for (let i = 1; i <= 26; i++) {
      if ((pair === i + 16 || pair === i - 16) && counts[i] === 1) {
        groups.push([pair, pair, i]);
        counts[i] = 0;
        doubles[index] = 0;
        break;
      }
    }
  }
  for (const pair of doubles) {
    if (pair) groups.push([pair, pair]);
  }
  // 带胡息的两张搭子
  const twoCardSets = [
    [1, 2], [2, 3], [1, 3], [17, 18], [18, 19], [17, 19],
    [2, 7], [2, 10], [7, 10], [18, 23], [18, 26], [23, 26]
  ];
  if (yiWuShi) twoCardSets.push([1, 5], [1, 10], [5, 10], [17, 21], [17, 26], [21, 26]);
  for (const [a, b] of twoCardSets) {
    if (counts[a] === 1 && counts[b] === 1) {
      groups.push([b, a]);
      counts[a] = 0;
      counts[b] = 0;
    }
  }
  // 大小同点数两张
  for (let i = 1; i <= 26; i++) {
    if ((counts[i + 16] === 1 || counts[i - 16] === 1) && counts[i] === 1) {
      const pair = i > 16 ? [i, i - 16] : [i + 16, i];
      counts[pair[0]] = 0;
      counts[pair[1]] = 0;
      groups.push(pair);
    }
  }
  // 相邻两张、隔一张
  for (let i = 1; i <= 26; i++) {
    if (counts[i] === 1 && counts[i + 1] === 1) {
      groups.push([i + 1, i]);
      counts[i] = 0;
      counts[i + 1] = 0;
    }
  }
  for (let i = 1; i <= 26; i++) {
    if (counts[i] === 1 && counts[i + 2] === 1) {
      groups.push([i + 2, i]);
      counts[i] = 0;
      counts[i + 2] = 0;
    }
  }
  const valueOf = group => (group[0] > 16 ? group[0] - 16 + 0.5 : group[0]);
  const byValue = (a, b) => valueOf(a) - valueOf(b);
  const isSameThree = group => group.length >= 3 && group.every(code => code === group[0]);
  const lockedHuxi = group => {
    const big = group[0] > 16;
    if (group.length >= 4) return big ? 12 : 9;
    return big ? 6 : 3;
  };
  const lockedGroups = groups.filter(isSameThree)
    .sort((a, b) => lockedHuxi(b) - lockedHuxi(a) || byValue(a, b));
  const threeGroups = groups.filter(group => !isSameThree(group) && group.length >= 3).sort(byValue);
  const twoGroups = groups.filter(group => !isSameThree(group) && group.length === 2).sort(byValue);
  const orderedGroups = [...lockedGroups, ...threeGroups, ...twoGroups];
  // 杂项按牌值升序，每 3 张一摞
  const looseCards = [];
  for (let i = 1; i <= 26; i++) {
    for (let n = 0; n < counts[i]; n++) looseCards.push(i);
    counts[i] = 0;
  }
  for (let i = 0; i < looseCards.length; i += 3) orderedGroups.push(looseCards.slice(i, i + 3));
  return orderedGroups.map(group => group.map(fromAewCode).sort((a, b) => a - b));
}

export function arrangeHand(hand, patterns, mahjong = false) {
  if (!mahjong) return { stacks: arrangePaohuzi(hand, patterns), loose: [] };
  const hu = findMahjongHu(hand);
  if (hu) return { stacks: hu.groups.map(({ cards }) => cards), loose: [] };
  let remaining = hand;
  const stacks = [];
  for (const cards of patterns) {
    while (hasCards(remaining, cards)) {
      stacks.push(cards);
      remaining = takeCards(remaining, cards);
    }
  }
  for (const card of new Set(remaining)) {
    if (countCard(remaining, card) === 2) {
      const cards = [card, card];
      stacks.push(cards);
      remaining = takeCards(remaining, cards);
    }
  }
  const loose = [];
  for (let index = 0; index < remaining.length; index += 3) {
    loose.push(remaining.slice(index, index + 3));
  }
  return { stacks, loose };
}

export function createHandLayout(hand, patterns, mahjong = false) {
  const { stacks, loose } = arrangeHand(hand, patterns, mahjong);
  let id = 0;
  return [...stacks, ...loose].map(column => column.map(card => ({ id: id++, card })));
}

export function handColumnGroup(column, patterns, mahjong = false) {
  const cards = sortCards(column.map(({ card }) => card));
  if (cards.length > 1 && (!mahjong || cards.length === 2) && cards.every(card => card === cards[0])) {
    return { type: ['对', '坎', '提'][cards.length - 2], cards };
  }
  if (cards.length === 3 && patterns.some(pattern => pattern.every((card, index) => card === cards[index]))) {
    return { type: '吃', cards };
  }
  return null;
}

export function eatPreviewIds(layout, patterns, cards) {
  const copies = new Map();
  const groups = [];
  for (const column of layout) {
    const group = handColumnGroup(column, patterns);
    if (group) groups.push({ column, points: huxi(group) });
    for (const { card, id } of column) {
      if (!copies.has(card)) copies.set(card, []);
      copies.get(card).push(id);
    }
  }

  const needed = sortCards([...cards]);
  const selected = new Set();
  let best = new Set();
  let bestScore;
  function scoreSelection() {
    let wholeGroups = 0;
    let looseCards = selected.size;
    let splitGroups = 0;
    let lostPoints = 0;
    for (const { column, points } of groups) {
      const taken = column.filter(({ id }) => selected.has(id)).length;
      looseCards -= taken;
      if (taken === column.length) wholeGroups++;
      else if (taken > 0) {
        splitGroups++;
        lostPoints += points;
      }
    }
    return [wholeGroups, looseCards, -splitGroups, -lostPoints];
  }

  // A legal eat can use at most two copies of each hand card.
  function chooseCopies(index, start) {
    if (index === needed.length) {
      const score = scoreSelection();
      const difference = bestScore ? score.findIndex((value, i) => value !== bestScore[i]) : -1;
      if (!bestScore || (difference >= 0 && score[difference] > bestScore[difference])) {
        best = new Set(selected);
        bestScore = score;
      }
      return;
    }
    const card = needed[index];
    const ids = copies.get(card) ?? [];
    for (let i = start; i < ids.length; i++) {
      selected.add(ids[i]);
      chooseCopies(index + 1, needed[index + 1] === card ? i + 1 : 0);
      selected.delete(ids[i]);
    }
  }
  chooseCopies(0, 0);
  return best;
}

export function moveHandCard(layout, source, target) {
  const sameThree = column => column.length >= 3 && column.every(tile => tile.card === column[0].card);
  const fromColumn = layout[source.column] || [];
  if (sameThree(fromColumn) && (target.newColumn || target.column !== source.column)) return layout;
  const toColumn = target.newColumn ? null : layout[target.column];
  if (toColumn && target.column !== source.column && sameThree(toColumn)
      && toColumn[0].card !== fromColumn[source.index].card) return layout;
  const next = layout.map(column => [...column]);
  const [card] = next[source.column].splice(source.index, 1);
  if (target.newColumn) next.splice(target.column, 0, [card]);
  else {
    const index = target.index - Number(target.column === source.column && source.index < target.index);
    next[target.column].splice(index, 0, card);
  }
  const columns = next.filter(column => column.length);
  if (columns.length === layout.length && columns.every((column, i) =>
    column.length === layout[i].length && column.every((tile, j) => tile === layout[i][j]))) return layout;
  return columns;
}

export function syncHandLayout(layout, hand, patterns, preferredIds, mahjong = false) {
  const previous = layout.flat();
  const remaining = new Map();
  for (const card of hand) remaining.set(card, (remaining.get(card) ?? 0) + 1);
  const remove = new Map();
  for (const { card } of previous) remove.set(card, (remove.get(card) ?? 0) + 1);
  for (const [card, count] of remaining) remove.set(card, (remove.get(card) ?? 0) - count);

  // When copies are interchangeable, use the previewed card or a loose card first.
  const loose = layout.filter(column => !handColumnGroup(column, patterns, mahjong)).flat();
  const candidates = [...previous.filter(({ id }) => preferredIds.has(id)), ...loose, ...previous];
  const removed = new Set();
  for (const { id, card } of candidates) {
    if (!removed.has(id) && remove.get(card) > 0) {
      removed.add(id);
      remove.set(card, remove.get(card) - 1);
    }
  }
  const columns = layout.map(column => column.filter(({ id }) => !removed.has(id))).filter(column => column.length);
  let id = Math.max(-1, ...previous.map(tile => tile.id)) + 1;
  for (const [card, count] of remove) {
    for (let added = 0; added < -count; added++) {
      columns.push([{ id: id++, card }]);
    }
  }
  return columns;
}

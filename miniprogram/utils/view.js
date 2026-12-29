import { cardName, huxi, isRed } from '../shared/rules/cards.js';
import { concealedDraw, nextSeat } from '../shared/rules/actions.js';
import { Round } from '../shared/game/state-machine.js';
import { MahjongRound } from '../shared/game/mahjong-round.js';
import { createHandLayout, handColumnGroup } from '../shared/hand.js';

export const MODE_INFO = {
  six: { name: '六胡抢', seats: 4, dealt: 14, minimum: 6, desc: '4 人 · 每人 14 张 · 6 胡起胡' },
  ten: { name: '十胡卡', seats: 3, dealt: 20, minimum: 10, desc: '3 人 · 每人 20 张 · 10 胡起胡' },
  fifteen: { name: '十五胡', seats: 3, dealt: 20, minimum: 15, desc: '3 人 · 每人 20 张 · 15 胡起胡' },
  mahjong: { name: '麻雀牌', seats: 3, dealt: 10, desc: '3–5 人 · 每人 10 张' }
};

// 首页选玩法、教程、资料页、战绩筛选展示的玩法；麻雀牌暂时隐藏，恢复时把 'mahjong' 加回来即可
export const VISIBLE_MODES = ['six', 'ten', 'fifteen'];

const POSITIONS = {
  3: ['me', 'right', 'left'],
  4: ['me', 'right-bottom', 'right-top', 'left'],
  5: ['me', 'right', 'top-right', 'top-left', 'left']
};

function seatNameView(nickname) {
  const raw = String(nickname || '牌友');
  const chars = Array.from(raw);
  const name = chars.length > 6 ? `${chars.slice(0, 6).join('')}…` : raw;
  return { name, nameLong: chars.length > 4 };
}

export function roundFromState(state) {
  return state.rules.mode === 'mahjong' ? MahjongRound.fromSave(state) : Round.fromSave(state);
}

export function avatarPath(seat) {
  if (seat.avatar) {
    let raw = String(seat.avatar);
    if (raw.startsWith('/assets/')) raw = `../..${raw}`;
    raw = raw.replace(/\.webp$/i, '.jpg');
    return raw;
  }
  if (Number.isInteger(seat.tablemateId) && seat.tablemateId >= 0) {
    return `../../assets/avatars/tablemates/${String(seat.tablemateId + 1).padStart(2, '0')}.jpg`;
  }
  return '';
}

const ARROW_ANGLES = {
  me: 90,
  left: 180,
  right: 0,
  top: 270,
  'right-top': 0,
  'right-bottom': 28,
  'top-right': -55,
  'top-left': -125
};

const CALLOUT_ART = { 碰: 'peng', 跑: 'pao', 偎: 'wei', 提: 'ti', 胡: 'hu' };

export function displayOrder(mySeat, count) {
  const order = [mySeat];
  for (let index = 1; index < count; index++) {
    order.push(nextSeat(order[index - 1], count));
  }
  return order;
}

function tileView(card, key = '') {
  return { key, face: cardName(card), red: isRed(card), hidden: false };
}

function hiddenTile() {
  return { key: 'hidden', face: '◆', red: false, hidden: true };
}

function meldView(group, { openMelds, showAll, reveal }) {
  const weiOrTi = group.type === '偎' || group.type === '提';
  const showTop = weiOrTi && (openMelds || group.stinky || showAll);
  const visibleCount = reveal || !weiOrTi ? group.cards.length : Number(Boolean(showTop));
  const offeredIndex = showTop ? group.cards.indexOf(group.offeredCard) : group.cards.lastIndexOf(group.offeredCard);
  return {
    type: group.type,
    tiles: group.cards.map((card, index) => {
      const hidden = !reveal && index >= visibleCount;
      return {
        face: hidden ? '◆' : cardName(card),
        red: !hidden && isRed(card),
        hidden,
        offered: index === offeredIndex
      };
    })
  };
}

function centerOffer(round) {
  if (round.rules.mode === 'mahjong') return round.offer;
  if (['response', 'opening-ti', 'last-draw'].includes(round.phase)) return round.offer;
  if (round.phase !== 'draw') return null;
  const last = round.events[round.events.length - 1];
  if (last && (last.type === '摸' || last.type === '出')) {
    return { source: last.seat, card: last.card, kind: last.type === '摸' ? 'draw' : 'discard', parked: true };
  }
  return null;
}

function tableDiscards(round, seat, offer) {
  const { discards } = round.players[seat];
  if (round.rules.mode === 'mahjong') return discards;
  return offer && offer.source === seat && (offer.parked || offer.kind === 'discard')
    ? discards.slice(0, -1)
    : discards;
}

function layoutMatches(layout, hand) {
  if (!Array.isArray(layout)) return false;
  const cards = layout.flat().map(tile => tile.card).sort((a, b) => a - b);
  const sorted = [...hand].sort((a, b) => a - b);
  return cards.length === sorted.length && cards.every((card, index) => card === sorted[index]);
}

function ruleSummary(rules, mahjong) {
  if (mahjong) return '';
  const items = [
    `${rules.minimum}胡起`,
    `一五十 ${rules.oneFiveTen ? '开' : '关'}`,
    `放炮胡 ${rules.discardHu === false ? '关' : '开'}`,
    rules.openMelds === false ? '暗提暗偎' : '明提明偎'
  ];
  if (rules.mode === 'six') items.push(`名堂 ${rules.sixNames === false ? '关' : '开'}`);
  return items.join(' · ');
}

export function buildTableView(room, ctx) {
  if (!room || !room.state) return null;
  const myUid = ctx.myUid;
  const mySeat = room.seats.findIndex(seat => !seat.isAI && seat.openid === myUid);
  if (mySeat < 0) return null;

  const round = roundFromState(room.state);
  const { rules } = round;
  const mahjong = rules.mode === 'mahjong';
  const seatsCount = room.seats.length;
  const phase = round.phase;
  const finished = phase === 'finished';
  const result = finished ? round.result : null;
  const order = displayOrder(mySeat, seatsCount);
  const positions = POSITIONS[seatsCount] || POSITIONS[3];
  const offer = centerOffer(round);
  const activeSeat = finished || round.seat === undefined
    ? null
    : offer && (phase === 'response' || phase === 'claim') ? offer.source : round.seat;
  const lastEvent = round.events.length ? round.events[round.events.length - 1] : null;
  const hideOffer = Boolean(offer && offer.source !== mySeat && concealedDraw(round));

  const canDiscard = !finished && phase === 'discard' && round.seat === mySeat;
  let hint = null;
  if (!finished && round.seat === mySeat && (phase === 'response' || phase === 'after-meld')) {
    hint = round.options[0] || null;
  }
  const matchingCards = hint && hint.type !== '吃' && Array.isArray(hint.cards) ? [...hint.cards] : [];

  const myPlayer = round.players[mySeat];
  const myHand = myPlayer.hand;
  const myLayout = layoutMatches(ctx.layout, myHand)
    ? ctx.layout
    : createHandLayout(myHand, rules.patterns, mahjong);

  let myHandStacks = [];
  if (!finished) {
    myHandStacks = myLayout.map((column, columnIndex) => {
      const group = handColumnGroup(column, rules.patterns, mahjong);
      const points = group && !mahjong ? huxi(group) : 0;
      return {
        index: columnIndex,
        score: points > 0 ? points : 0,
        tiles: column.map(({ id, card }, tileIndex) => {
          const optionIndex = canDiscard
            ? round.options.findIndex(option => option.type === '出' && option.card === card)
            : -1;
          return {
            index: tileIndex,
            id,
            card,
            face: cardName(card),
            red: isRed(card),
            selectable: optionIndex >= 0,
            selected: canDiscard && ctx.selectedCard === card,
            hinted: matchingCards.includes(card)
          };
        })
      };
    });
  }

  function buildSeat(seatIndex) {
    const meta = room.seats[seatIndex];
    const player = round.players[seatIndex];
    const isMe = seatIndex === mySeat;
    const rawName = meta.nickname || '牌友';
    const { name, nameLong } = seatNameView(rawName);
    const roomScore = Number(ctx.roomScores && ctx.roomScores[seatIndex]) || 0;
    const scoreText = roomScore > 0 ? `+${roomScore}分` : `${roomScore}分`;
    const scoreTone = roomScore > 0 ? 'win' : (roomScore < 0 ? 'loss' : 'zero');
    const winner = Boolean(finished && result && result.winner === seatIndex);
    const groups = winner ? (result.hu.groups || []) : player.groups;
    const openMelds = rules.openMelds !== false;
    const melds = mahjong && !winner
      ? []
      : groups.map(group => meldView(group, { openMelds, showAll: isMe, reveal: finished }));
    const discards = tableDiscards(round, seatIndex, offer).map(tileView);

    let huxiText = '';
    if (!mahjong) {
      if (!finished) {
        huxiText = `${groups.reduce((sum, group) => sum + huxi(group), 0)}胡息`;
      } else if (winner) {
        huxiText = `${result.hu.huxi}胡息`;
      } else {
        const handGroups = createHandLayout(player.hand, rules.patterns)
          .map(column => handColumnGroup(column, rules.patterns))
          .filter(Boolean);
        const total = groups.reduce((sum, group) => sum + huxi(group), 0)
          + handGroups.reduce((sum, group) => sum + huxi(group), 0);
        huxiText = `${total}胡息`;
      }
    }

    let callout = '';
    let calloutType = '';
    if (lastEvent && lastEvent.seat === seatIndex && !['摸', '出'].includes(lastEvent.type)) {
      callout = lastEvent.type;
      calloutType = CALLOUT_ART[lastEvent.type] || '';
      if (lastEvent.type === '偎' && player.groups.some(group =>
        group.type === '偎' && group.offeredCard === lastEvent.card && group.stinky)) {
        callout = '臭偎';
      }
      if (winner && result.openingName) {
        callout = result.openingName;
        calloutType = '';
      }
    }

    const revealedHand = winner ? (result.hu.loose || []) : player.hand;
    const revealedTiles = finished ? revealedHand.map((card, index) => tileView(card, `r${index}`)) : [];
    const handCount = player.hand.length;
    const backs = finished ? [] : Array.from({ length: handCount }, (_, index) => index);

    return {
      seat: seatIndex,
      name,
      nameLong,
      scoreText,
      scoreTone,
      scorePulse: Boolean(ctx.scorePulseSeats && ctx.scorePulseSeats.has && ctx.scorePulseSeats.has(seatIndex)),
      avatar: avatarPath(meta),
      char: rawName.slice(0, 1),
      isMe,
      isAI: Boolean(meta.isAI),
      managed: Boolean(meta.isAI && meta.humanOpenid),
      online: meta.online !== false,
      isOwner: room.ownerOpenid === meta.openid,
      isDealer: round.dealer === seatIndex,
      isActive: activeSeat === seatIndex,
      isWinner: winner,
      callout,
      calloutType,
      melds,
      discards,
      huxiText,
      handCount,
      backs,
      revealedTiles,
      ready: Boolean(meta.ready)
    };
  }

  const seats = order.map((seatIndex, displayIndex) => {
    const seat = buildSeat(seatIndex);
    seat.pos = positions[displayIndex];
    seat.displayIndex = displayIndex;
    return seat;
  });
  const me = seats.find(seat => seat.isMe);
  me.handStacks = myHandStacks;
  me.showRevealed = finished;
  const others = seats.filter(seat => !seat.isMe);

  // 中央出牌区
  const arrowPos = activeSeat === null ? '' : positions[order.indexOf(activeSeat)];
  const center = {
    card: offer ? (hideOffer ? hiddenTile() : tileView(offer.card, 'offer')) : null,
    label: offer ? (offer.kind === 'draw' ? '摸牌' : offer.kind === 'discard' ? '出牌' : '庄家亮张') : '',
    deckCount: round.deck.length,
    arrowPos,
    arrowAngle: activeSeat === null ? null : (ARROW_ANGLES[arrowPos] ?? 0),
    arrowDist: arrowPos === 'me' ? 36 : 49,
    activeName: activeSeat !== null && room.seats[activeSeat] ? room.seats[activeSeat].nickname : '',
    reviewDeck: finished && ctx.review
      ? [...round.deck].reverse().map((card, index) => tileView(card, `k${index}`))
      : []
  };

  // 操作区
  const myTurn = !finished && round.seat === mySeat;
  const controls = {
    myTurn,
    canDiscard,
    confirmDiscard: canDiscard && ctx.selectedCard !== null && ctx.selectedCard !== undefined,
    selectedCard: ctx.selectedCard ?? null,
    buttons: [],
    waitingText: ''
  };
  if (myTurn) {
    if (phase === 'draw') {
      // 摸牌只有「摸」一个选择，服务端会自动摸牌，这里只提示等待
      controls.waitingText = '正在摸牌…';
    } else if (phase === 'response' || phase === 'after-meld' || phase === 'claim') {
      const groups = {};
      round.options.forEach((option, index) => {
        if (option.type === '出') return;
        if (!groups[option.type]) groups[option.type] = [];
        groups[option.type].push(index);
      });
      const buttonOrder = ['胡', '跑', '提', '碰', '偎', '吃', '摸'];
      for (const type of buttonOrder) {
        const indices = groups[type];
        if (!indices) continue;
        if (type === '吃' && !mahjong) {
          controls.buttons.push({ type: 'eat', label: '吃', kind: 'primary', count: indices.length, index: indices[0] });
        } else {
          controls.buttons.push({ index: indices[0], label: type === '摸' ? '摸牌' : type, kind: type === '胡' ? 'win' : 'primary' });
        }
      }
      if (groups['过']) controls.buttons.push({ index: groups['过'][0], label: '过', kind: 'pass' });
      if (!controls.buttons.length && round.options.length) {
        controls.buttons.push({ index: 0, label: round.options[0].type, kind: 'primary' });
      }
    } else if (phase === 'discard' && mahjong) {
      const huIndex = round.options.findIndex(option => option.type === '胡');
      if (huIndex >= 0) controls.buttons.push({ index: huIndex, label: '胡', kind: 'win' });
    }
  } else if (!finished && round.seat !== undefined && round.seat !== null && room.seats[round.seat]) {
    const waitingMeta = room.seats[round.seat];
    if (room.autoPlaySeat === round.seat) controls.waitingText = `${waitingMeta.nickname} 掉线了，电脑马上代打`;
    else controls.waitingText = `等待 ${waitingMeta.nickname} 出牌…`;
  }

  // 结算
  let settlement = null;
  if (finished && result) {
    const winnerSeat = result.winner;
    const hasWinner = winnerSeat !== null && winnerSeat !== undefined;
    let title = '黄庄';
    let note = '牌墩摸完，没有人胡牌，本局黄庄（不输不赢）';
    let winnerAvatar = '';
    let winner = null;
    if (hasWinner) {
      note = '';
      const winnerMeta = room.seats[winnerSeat];
      title = `${winnerMeta.nickname} 胡牌`;
      winnerAvatar = avatarPath(winnerMeta);
      winner = {
        seat: winnerSeat,
        name: winnerMeta.nickname || '牌友',
        avatar: winnerAvatar,
        char: (winnerMeta.nickname || '牌').slice(0, 1),
        isMe: winnerSeat === mySeat
      };
    }
    let groups = [];
    let loose = [];
    let scoring = '';
    const tags = [];
    const stats = [];
    const discarderSeat = !mahjong && hasWinner && result.offer && result.offer.kind === 'discard'
      && result.offer.source !== winnerSeat ? result.offer.source : null;
    if (hasWinner && result.hu) {
      groups = (result.hu.groups || []).map((group, index) => ({
        key: `r${index}`,
        ...meldView(group, { openMelds: rules.openMelds !== false, showAll: true, reveal: true })
      }));
      loose = (result.hu.loose || []).map((card, index) => tileView(card, `l${index}`));
      if (mahjong) {
        const kindText = result.kind === 'self' ? '自摸' : '接炮';
        scoring = kindText;
        tags.push(kindText);
      } else {
        const parts = [`${result.hu.huxi} 胡息`, `${result.tun} 囤`];
        stats.push({ label: '胡息', value: result.hu.huxi });
        stats.push({ label: '囤数', value: result.tun });
        if (result.names && result.names.length) {
          for (const [name, multiple] of result.names) tags.push(`${name} ×${multiple}`);
        } else if (result.openingName) {
          tags.push(result.openingName);
        } else if (result.offer && result.offer.kind === 'draw' && result.offer.source === winnerSeat) {
          tags.push('自摸');
        }
        if (discarderSeat !== null) {
          const discarderMeta = room.seats[discarderSeat];
          tags.push(`放炮 · ${(discarderMeta && discarderMeta.nickname) || '牌友'}`);
        }
        if (result.hu.special) tags.push(result.hu.special);
        if (tags.length) parts.push(tags.join(' · '));
        scoring = parts.join(' · ');
      }
    }
    const deltas = order.map(seatIndex => {
      const meta = room.seats[seatIndex];
      const value = result.delta[seatIndex];
      return {
        seat: seatIndex,
        name: meta.nickname || '牌友',
        avatar: avatarPath(meta),
        char: (meta.nickname || '牌').slice(0, 1),
        isMe: seatIndex === mySeat,
        isWinner: seatIndex === winnerSeat,
        isDiscarder: seatIndex === discarderSeat,
        value,
        text: `${value > 0 ? '+' : ''}${value}`,
        win: value > 0,
        loss: value < 0,
        zero: !value
      };
    });
    const humanSeats = room.seats
      .map((seat, index) => ({ ...seat, seatIndex: index }))
      .filter(seat => !seat.isAI);
    const readyCount = humanSeats.filter(seat => seat.ready).length;
    const mySeatMeta = room.seats[mySeat];
    const isOwner = room.ownerOpenid === myUid;
    const myReady = Boolean(mySeatMeta.ready);
    const readyText = `${readyCount}/${humanSeats.length} 已准备`;
    const myDelta = Number(result.delta[mySeat]) || 0;
    settlement = {
      title,
      note,
      isHuang: !hasWinner,
      winner,
      winnerAvatar,
      groups,
      loose,
      scoring,
      tags,
      stats,
      myDelta,
      myResultText: myDelta > 0 ? `本局赢 +${myDelta}` : (myDelta < 0 ? `本局输 ${myDelta}` : '本局平'),
      deltas,
      myReady,
      readyText,
      againLabel: myReady ? `等待家人 · ${readyText}` : '再来一局',
      allReady: readyCount === humanSeats.length,
      kickable: humanSeats
        .filter(seat => seat.seatIndex !== mySeat && !seat.ready && (isOwner || seat.online === false))
        .map(seat => ({
          seat: seat.seatIndex,
          name: seat.nickname,
          online: seat.online !== false
        }))
    };
  }

  return {
    mode: rules.mode,
    modeName: rules.name || (MODE_INFO[rules.mode]?.name ?? ''),
    ruleText: ruleSummary(rules, mahjong),
    phase,
    finished,
    seats: others,
    me,
    center,
    controls,
    settlement,
    mySeat,
    code: room.code || '',
    roundNo: room.roundNo || 0,
    score: ctx.myScore ?? 0,
    review: Boolean(ctx.review)
  };
}

function eatRow(groups, startIndex, offered, offeredIndex) {
  return groups.map((cards, offset) => {
    const groupIndex = startIndex + offset;
    return {
      tiles: cards.map((card, cardIndex) => ({
        face: cardName(card),
        red: isRed(card),
        source: groupIndex === 0 && cardIndex === offeredIndex
      }))
    };
  });
}

export function buildEatChoices(round) {
  const offered = round.offer ? round.offer.card : null;
  const choices = [];
  round.options.forEach((action, index) => {
    if (action.type !== '吃') return;
    const groups = action.groups || [];
    const offeredIndex = groups[0] ? groups[0].lastIndexOf(offered) : -1;
    const rows = groups.length > 3
      ? [
        { key: 'r0', groups: eatRow(groups.slice(0, 2), 0, offered, offeredIndex) },
        { key: 'r1', groups: eatRow(groups.slice(2), 2, offered, offeredIndex) }
      ]
      : [{ key: 'r0', groups: eatRow(groups, 0, offered, offeredIndex) }];
    const label = `接${cardName(offered)}，${groups.map(group => group.map(cardName).join('')).join('、')}`;
    choices.push({ index, key: `c${index}`, label, rows, compact: groups.length > 3 });
  });
  return choices;
}

export const OPENING_STAGES = [
  { key: 'shuffle', label: '洗牌', duration: 700 },
  { key: 'deal', label: '发牌', duration: 1500 },
  { key: 'reveal', label: '亮张', duration: 950 },
  { key: 'sort', label: '理牌', duration: 850 }
];

export function buildOpening(room, round, mySeat, stageIndex = 0) {
  const stage = OPENING_STAGES[stageIndex] || OPENING_STAGES[0];
  const seatsCount = room.seats.length;
  const order = displayOrder(mySeat, seatsCount);
  const positions = POSITIONS[seatsCount] || POSITIONS[3];
  const rules = round.rules;
  const myHand = round.players[mySeat].hand;
  const opponents = [];
  const flyCards = [];
  let myItem = null;
  const backCount = rules.dealt;
  order.forEach((seatIndex, displayIndex) => {
    const pos = positions[displayIndex];
    const meta = room.seats[seatIndex];
    const isMe = seatIndex === mySeat;
    const name = meta.nickname || '牌友';
    const item = {
      seat: seatIndex,
      pos,
      name,
      avatar: avatarPath(meta),
      char: name.slice(0, 1),
      isDealer: round.dealer === seatIndex,
      isMe,
      backs: Array.from({ length: backCount }, (_, index) => index),
      backsDelay: 620 + displayIndex * 70
    };
    if (isMe) myItem = item;
    else opponents.push(item);
    for (let index = 0; index < 5; index++) {
      flyCards.push({ key: `f${displayIndex}_${index}`, pos, delay: displayIndex * 70 + index * 60 });
    }
  });
  const openingCard = Number.isInteger(round.opening)
    ? { face: cardName(round.opening), red: isRed(round.opening) }
    : null;
  return {
    stage: stage.key,
    stageLabel: stage.label,
    modeName: rules.name || (MODE_INFO[rules.mode]?.name ?? ''),
    opponents,
    me: myItem,
    flyCards,
    deckStack: ['deck-1', 'deck-2', 'deck-3', 'deck-4'],
    openingCard,
    myTiles: myHand.map((card, index) => ({
      key: `mt${index}`,
      face: cardName(card),
      red: isRed(card),
      delay: index * 16
    }))
  };
}

// 拖动理牌时，把屏幕坐标换算到最近的手牌位置
export function findDropTarget(stacks, x, y) {
  if (!Array.isArray(stacks) || !stacks.length) return null;
  let best = null;
  for (const stack of stacks) {
    for (const tile of stack.tiles || []) {
      if (!tile.rect) continue;
      const { left, right, top, bottom } = tile.rect;
      const dx = x < left ? left - x : x > right ? x - right : 0;
      const dy = y < top ? top - y : y > bottom ? y - bottom : 0;
      const distance = dx * dx + dy * dy;
      if (!best || distance < best.distance) best = { distance, stackIndex: stack.index, tileIndex: tile.index, midX: (left + right) / 2 };
    }
  }
  if (!best) return null;
  return {
    column: best.stackIndex,
    index: best.tileIndex + (x > best.midX ? 1 : 0)
  };
}

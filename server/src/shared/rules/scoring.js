export function tunForHuxi(huxi, rules) {
  if (rules.mode === 'ten') {
    const scoringHuxi = huxi === 10 ? 15 : huxi;
    return scoringHuxi === 11 ? 1 : 2 + Math.floor((scoringHuxi - 12) / 3);
  }
  return 1 + Math.floor((huxi - rules.minimum) / 3);
}

export function settle(winner, offer, hu, rules) {
  const names = [];
  const openingName = offer.kind === 'opening' ? (winner === offer.source ? '天胡' : '地胡') : null;
  const selfDraw = offer.kind === 'draw' && winner === offer.source;
  const push = (name, multiple) => names.push([name, multiple]);
  if (rules.mode === 'six') {
    // 六胡抢：建房开启「名堂」时计翻倍（小红 8–9 红 ×3、大红 10 红起 ×5）；关闭后只按囤数计分
    if (rules.sixNames !== false) {
      if (hu.red === 0) push('黑胡', 5);
      if (hu.red === 1) push('点胡', 3);
      if (hu.red >= 10) push('大红', 5);
      else if (hu.red >= 8) push('小红', 3);
      if (openingName) push(openingName, 5);
      if (selfDraw) push('自摸', 2);
      if (!names.length) push('平胡', 1);
    }
  } else {
    if (hu.red === 0) push('黑胡', 5);
    if (hu.red === 1) push('点胡', 3);
    if (hu.red >= 13) push('十三红', 5);
    else if (hu.red >= 10) push('十红', 2);
    if (openingName) push(openingName, 5);
    if (selfDraw) push('自摸', 2);
    if (!names.length) push('平胡', 1);
  }

  const tun = tunForHuxi(hu.huxi, rules);
  const unit = names.reduce((value, [, multiplier]) => value * multiplier, tun);
  const seats = rules.seats ?? 3;
  const payout = (seats - 1) * unit;
  // 放炮：由放炮人一人包付全部分数；自摸 / 胡墩牌 / 开局胡：其余每家各付一份
  const delta = Array(seats).fill(offer.kind === 'discard' ? 0 : -unit);
  if (offer.kind === 'discard') delta[offer.source] = -payout;
  delta[winner] = payout;
  return { winner, hu, tun, names, delta, offer, openingName };
}

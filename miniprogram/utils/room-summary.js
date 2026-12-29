// 汇总某个房间内已打完的对局，生成「本房总榜」数据（纯函数，便于测试）
export function buildRoomSummary(history, roomId) {
  const rounds = (Array.isArray(history) ? history : [])
    .filter(item => item && item.roomId === roomId)
    .slice()
    .sort((a, b) => (Number(a.time) || 0) - (Number(b.time) || 0));
  const players = new Map();
  const roundIndices = new Set();
  let modeName = '';

  for (const item of rounds) {
    if (!modeName && item.modeName) modeName = item.modeName;
    const list = Array.isArray(item.players) ? item.players : [];
    if (Number.isInteger(item.roundNo)) roundIndices.add(item.roundNo);
    list.forEach((player, index) => {
      if (!player) return;
      if (!players.has(index)) {
        players.set(index, {
          index,
          name: '',
          isMe: false,
          isAI: false,
          total: 0,
          wins: 0,
          losses: 0,
          huCount: 0,
          best: 0
        });
      }
      const row = players.get(index);
      const delta = Number(player.delta) || 0;
      if (player.name) row.name = player.name;
      if (player.isMe) row.isMe = true;
      row.isAI = Boolean(player.isAI);
      row.total += delta;
      if (delta > 0) row.wins += 1;
      else if (delta < 0) row.losses += 1;
      if (delta > row.best) row.best = delta;
      if (item.winner === index) row.huCount += 1;
    });
  }

  const sorted = [...players.values()].sort((a, b) =>
    b.total - a.total || b.wins - a.wins || a.index - b.index);
  const rows = sorted.map((row, order) => ({
    ...row,
    rank: order + 1,
    name: row.name || `牌友${order + 1}`,
    medal: order === 0 ? 'gold' : order === 1 ? 'silver' : order === 2 ? 'bronze' : '',
    totalText: `${row.total > 0 ? '+' : ''}${row.total}`,
    tone: row.total > 0 ? 'win' : row.total < 0 ? 'loss' : 'zero'
  }));

  return {
    roomId,
    rounds: roundIndices.size || rounds.length,
    modeName,
    rows,
    winner: rows[0] && rows[0].total > 0 ? rows[0] : null
  };
}

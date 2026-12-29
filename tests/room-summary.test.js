import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRoomSummary } from '../miniprogram/utils/room-summary.js';

test('本房总榜：只统计当前房间并按累计分排序', () => {
  const history = [
    {
      roomId: 'roomA',
      roundNo: 1,
      time: 1,
      modeName: '十五胡',
      winner: 1,
      players: [
        { name: '我', isMe: true, delta: -4 },
        { name: '二叔', delta: 8 },
        { name: '电脑', isAI: true, delta: -4 }
      ]
    },
    {
      roomId: 'roomA',
      roundNo: 2,
      time: 2,
      modeName: '十五胡',
      winner: 0,
      players: [
        { name: '我', isMe: true, delta: 6 },
        { name: '二叔', delta: -3 },
        { name: '电脑', isAI: true, delta: -3 }
      ]
    },
    {
      roomId: 'roomB',
      roundNo: 1,
      time: 3,
      modeName: '六胡抢',
      winner: 0,
      players: [
        { name: '我', isMe: true, delta: 100 },
        { name: '路人', delta: -100 }
      ]
    }
  ];

  const summary = buildRoomSummary(history, 'roomA');
  assert.equal(summary.rounds, 2);
  assert.equal(summary.modeName, '十五胡');
  assert.equal(summary.rows.length, 3);
  assert.deepEqual(summary.rows.map(row => row.name), ['二叔', '我', '电脑']);
  assert.deepEqual(summary.rows.map(row => row.total), [5, 2, -7]);
  assert.equal(summary.rows[1].isMe, true);
  assert.equal(summary.rows[1].huCount, 1);
  assert.equal(summary.winner.name, '二叔');
  assert.equal(summary.rows[0].medal, 'gold');
});

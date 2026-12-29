import assert from 'node:assert/strict';
import test from 'node:test';
import { playerNicknames } from '../miniprogram/shared/data/nicknames.js';
import { tablemates } from '../miniprogram/shared/data/tablemates.js';
import { randomNickname } from '../miniprogram/utils/store.js';

test('随机昵称池：2–6 个字、几百个、不重复、不与机器人昵称重复', () => {
  assert.ok(playerNicknames.length >= 300);
  assert.equal(new Set(playerNicknames).size, playerNicknames.length);
  assert.ok(playerNicknames.every(name => name.length >= 2 && name.length <= 6));
  assert.deepEqual(playerNicknames.filter(name => tablemates.includes(name)), []);
});

test('随机昵称：从昵称池里选并避开机器人昵称', () => {
  const name = randomNickname(() => 0.5);
  assert.ok(playerNicknames.includes(name));
  assert.equal(tablemates.includes(name), false);
});

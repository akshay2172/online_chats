const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('room access denial and personal history both expose room appeals', () => {
  const page = read('pages/room/[id].tsx');
  assert.match(page, /setDeniedRoom\(bannedRoom\)/);
  assert.match(page, /setDeniedRoom\(room \|\| id\)/);
  assert.match(page, /<RoomAppeals [^>]*roomName=\{deniedRoom\}/);
  assert.match(read('components/SidebarMenu.tsx'), /!props.isGuest \? <RoomAppeals/);
  const form = read('components/RoomAppeals.tsx');
  assert.match(form, /row.active && row.status !== 'pending'/);
  assert.match(form, /'POST', \{ banType: 'room', roomName: selected, reason: reason.trim\(\) \}/);
  assert.match(form, /appealRequest\('\/me\/rooms'\)/);
});

test('shared queue gates both decisions and explains blocked reviews', () => {
  const queue = read('components/SidebarMenu.tsx');
  assert.match(queue, /item.banType === 'room'.*item.roomName.*'Platform'/);
  assert.match(queue, /item.canReview \?[\s\S]*decide\(item, 'approved'\)[\s\S]*decide\(item, 'rejected'\)[\s\S]*: <p role="status">\{item.blocked\}/);
  assert.match(queue, /'PATCH', \{ decision, adminNote \}/);
});

test('login keeps platform appeal and status separate from room submissions', () => {
  const login = read('pages/index.tsx');
  assert.match(login, /\/api\/auth\/appeal/);
  assert.match(login, /requestAppeal\(false\)/);
  assert.match(login, /requestAppeal\(true\)/);
  assert.match(login, /Platform ban active/);
});

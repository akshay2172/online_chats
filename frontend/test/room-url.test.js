const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const read = (...parts) => fs.readFileSync(path.join(__dirname, '..', ...parts), 'utf8');

test('room navigation does not put identity data in URL query parameters', () => {
  const files = [
    read('pages', 'index.tsx'),
    read('pages', 'invite', '[code].tsx'),
    read('pages', 'room', '[id].tsx'),
  ];
  for (const source of files) {
    assert.doesNotMatch(source, /query:\s*\{[^}]*\busername\b/s, 'room URL must not include username');
    assert.doesNotMatch(source, /query:\s*\{[^}]*\bgender\b/s, 'room URL must not include gender');
    assert.doesNotMatch(source, /query:\s*\{[^}]*\bcountry\b/s, 'room URL must not include country');
  }
});

test('room page does not trust URL query parameters for identity', () => {
  const source = read('pages', 'room', '[id].tsx');
  assert.doesNotMatch(source, /router\.query\.(username|gender|country|avatar)\b/);
  assert.match(source, /restoreAuthenticatedSession\(\)/);
  assert.match(source, /sessionStorage\.getItem\('guestIdentity'\)/);
});

test('login and guest join navigate to clean room URLs', () => {
  const source = read('pages', 'index.tsx');
  assert.match(source, /router\.push\('\/room\/general'\)/);
  assert.match(source, /sessionStorage\.setItem\('guestIdentity'/);
});

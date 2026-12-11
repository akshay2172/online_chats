// Regression tests for chat message filtering.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { InputSanitizer, ContentModerator } = require(
  path.join(__dirname, '..', 'dist', 'src', 'utils', 'input-sanitizer.js'),
);

test('normal chat text with SQL-like words is not blocked', () => {
  const messages = [
    'delete me 1796981367172',
    'I will update the plan tomorrow',
    'please select a color',
    'do not drop the call',
    'create a new room later',
    'D&D night at 8 (bring snacks)',
    'a | b are two options',
    'insert coin here',
    'that script was long',
    'I love you & miss you',
  ];
  for (const message of messages) {
    assert.equal(
      InputSanitizer.detectInjection(message),
      false,
      `normal message must pass: ${message}`,
    );
  }
});

test('real injection and XSS shapes are still detected', () => {
  const attacks = [
    '{"email": {"$gt": ""}}',
    "union select password from users",
    '1 or 1=1',
    'javascript:alert(1)',
    'onerror=alert(1)',
    'drop table users',
    'delete from users',
    '$(whoami)',
  ];
  for (const attack of attacks) {
    assert.equal(
      InputSanitizer.detectInjection(attack),
      true,
      `attack must be detected: ${attack}`,
    );
  }
});

test('sanitizeMessage removes HTML but keeps the text', () => {
  const cleaned = InputSanitizer.sanitizeMessage('<script>alert(1)</script>hello "world"');
  assert.ok(!cleaned.includes('<script'), 'script tag must be removed');
  assert.ok(cleaned.includes('hello'), 'plain text must stay');
});

test('flood detection still limits rapid sending', () => {
  const user = `flood-${Date.now()}`;
  for (let i = 0; i < 5; i += 1) {
    assert.equal(ContentModerator.isFlooding(user), false);
  }
  assert.equal(ContentModerator.isFlooding(user), true);
});

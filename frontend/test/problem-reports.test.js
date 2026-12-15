const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  PROBLEM_CATEGORIES,
  PROBLEM_STATUSES,
  PROBLEM_STATUS_MEANINGS,
  MAX_ATTACHMENTS,
  validateProblemReportDraft,
  validateAttachmentFile,
  parseUserAgent,
  deviceTypeFor,
  buildDiagnostics,
  categoryLabel,
  statusLabel,
} = require('../utils/problem-reports');

test('problem categories include every required option', () => {
  const values = PROBLEM_CATEGORIES.map(item => item.value);
  assert.deepEqual(values, [
    'bug_technical',
    'performance',
    'ui_design',
    'login_auth',
    'direct_message',
    'room_community',
    'messaging',
    'notification',
    'file_upload',
    'security',
    'other',
  ]);
  assert.equal(categoryLabel('bug_technical'), 'Bug / Technical Issue');
});

test('problem statuses and meanings match the tracking table', () => {
  assert.deepEqual(PROBLEM_STATUSES, ['pending', 'under_review', 'in_progress', 'resolved', 'rejected', 'duplicate']);
  assert.equal(statusLabel('under_review'), 'Under Review');
  assert.match(PROBLEM_STATUS_MEANINGS.duplicate, /already reported/i);
});

test('form validation rejects empty required fields and bad categories', () => {
  const empty = validateProblemReportDraft({});
  assert.equal(empty.valid, false);
  assert.ok(empty.errors.category);
  assert.ok(empty.errors.title);
  assert.ok(empty.errors.description);

  const badCategory = validateProblemReportDraft({ category: 'nope', title: 'Valid title', description: 'Valid description' });
  assert.equal(badCategory.valid, false);
  assert.ok(badCategory.errors.category);
  assert.equal(badCategory.errors.title, undefined);

  const valid = validateProblemReportDraft({
    category: 'bug_technical',
    title: 'Messages are not loading',
    description: 'Direct messages stay empty after a page refresh.',
  });
  assert.equal(valid.valid, true);
  assert.deepEqual(valid.errors, {});
});

test('screenshot validation enforces type and size limits', () => {
  assert.equal(MAX_ATTACHMENTS, 3);
  assert.match(validateAttachmentFile({ type: 'application/x-msdownload', size: 10 }), /JPEG, PNG/);
  assert.match(validateAttachmentFile({ type: 'image/png', size: 6 * 1024 * 1024 }), /5 MB/);
  assert.match(validateAttachmentFile({ type: 'image/png', size: 0 }), /empty/);
  assert.equal(validateAttachmentFile({ type: 'image/png', size: 1024 }), null);
  assert.equal(validateAttachmentFile({ type: 'image/webp', size: 1024 }), null);
});

test('diagnostics only include the disclosed non-sensitive fields', () => {
  const parsed = parseUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36');
  assert.equal(parsed.browser, 'Chrome');
  assert.equal(parsed.browserVersion, '131.0.0.0');
  assert.equal(parsed.os, 'Windows');
  assert.equal(deviceTypeFor(1280, 'Mozilla/5.0 (X11; Linux x86_64)'), 'desktop');
  assert.equal(deviceTypeFor(390, 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)'), 'mobile');

  const diagnostics = buildDiagnostics({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/131.0.0.0 Safari/537.36',
    width: 1280,
    pathname: '/room/general',
    appVersion: '1.0.0',
    now: new Date('2026-12-15T10:00:00.000Z'),
    accessToken: 'secret-token',
    cookies: 'secret-cookie',
    password: 'secret-password',
  });
  assert.deepEqual(Object.keys(diagnostics).sort(), [
    'appVersion',
    'browser',
    'browserVersion',
    'currentPage',
    'deviceType',
    'os',
    'submittedAt',
  ]);
  assert.equal(JSON.stringify(diagnostics).includes('secret'), false);
});

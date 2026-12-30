require('ts-node/register/transpile-only');
require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const jwt = require('jsonwebtoken');
const sharp = require('sharp');
const { ValidationPipe, BadRequestException, ForbiddenException, UnauthorizedException, ServiceUnavailableException } = require('@nestjs/common');

const { AuthService } = require('../src/auth/auth.service');
const {
  getPasswordPolicyError,
  assertDevLoginConfiguration,
  assertProductionSecrets,
  secretsMatch,
} = require('../src/auth/auth-security');
const { checkSessionRevocation } = require('../src/auth/session-check');
const { JwtAuthGuard } = require('../src/auth/jwt-auth.guard');
const { getAllowedOrigins, socketOriginGuard } = require('../src/utils/allowed-origins');
const { csrfOriginProtection } = require('../src/utils/csrf-origin.middleware');
const {
  isPublicAddress,
  validatePreviewUrl,
  resolvePinnedTarget,
  createPinnedLookup,
} = require('../src/link-preview/safe-url');
const { LinkPreviewService } = require('../src/link-preview/link-preview.service');
const { UploadService } = require('../src/upload/upload.service');
const {
  DevOwnerLoginDto,
  UpdateAccountDto,
  UpdatePrivacySettingsDto,
  ChangePasswordDto,
  ResetPasswordDto,
  SendOtpDto,
} = require('../src/auth/dto/auth.dto');
const { SignupDto } = require('../src/auth/dto/signup.dto');
const { SubmitAppealDto, ReviewAppealDto } = require('../src/appeal/dto/appeal.dto');
const { CreateInviteDto } = require('../src/invite/dto/invite.dto');
const {
  SubmitProfileReportDto,
  SubmitMessageReportDto,
  ResolveReportDto,
} = require('../src/report/dto/report.dto');
const {
  SubmitProblemReportDto,
  AdminUpdateProblemReportDto,
} = require('../src/problem-report/dto/problem-report.dto');

function withEnv(vars, fn) {
  const previous = {};
  for (const key of Object.keys(vars)) {
    previous[key] = process.env[key];
    if (vars[key] === undefined) delete process.env[key];
    else process.env[key] = vars[key];
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const key of Object.keys(vars)) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
    });
}

function makeFakeRedis({ isOpen = true } = {}) {
  const store = new Map();
  const ttls = new Map();
  return {
    store,
    isOpen,
    async get(key) {
      return store.has(key) ? store.get(key) : null;
    },
    async set(key, value, options) {
      store.set(key, String(value));
      if (options && options.EX !== undefined) ttls.set(key, options.EX);
      return 'OK';
    },
    async del(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      list.forEach((key) => {
        store.delete(key);
        ttls.delete(key);
      });
      return list.length;
    },
    async incr(key) {
      const next = Number(store.get(key) || 0) + 1;
      store.set(key, String(next));
      return next;
    },
    async ttl(key) {
      return ttls.get(key) || 0;
    },
    async eval(_script, { keys, arguments: args }) {
      const key = keys[0];
      if (store.get(key) === args[0]) {
        store.delete(key);
        return 1;
      }
      return 0;
    },
  };
}

function makeAuthService({
  redis = makeFakeRedis(),
  user = { _id: { toString: () => '507f1f77bcf86cd799439011' }, username: 'qaalice', email: 'qaalice@qa.test', isVerified: false },
  userModel,
  emailService,
} = {}) {
  const service = Object.create(AuthService.prototype);
  service.JWT_SECRET = 'test-access-secret';
  service.JWT_REFRESH_SECRET = 'test-refresh-secret';
  service.redisService = { getClient: () => redis };
  service.emailService = emailService || {
    sendOtpEmail: async () => true,
    sendPasswordResetOtpEmail: async () => true,
  };
  service.userModel = userModel || {
    findOne: async () => user,
    findById: async () => user,
    findByIdAndUpdate: () => ({ exec: async () => user }),
  };
  const emptyQuery = () => {
    const chain = {
      select() { return chain; },
      lean() { return chain; },
      exec: async () => [],
    };
    return chain;
  };
  service.refreshSessionModel = {
    find: () => emptyQuery(),
    deleteMany: () => ({ exec: async () => ({}) }),
    deleteOne: () => ({ exec: async () => ({}) }),
  };
  return service;
}

// ------------------------------------------------------------------ FINDING 1

test('SECURITY: developer owner login stays disabled by default', async () => {
  await withEnv({ DEV_LOGIN_ENABLED: undefined, DEV_LOGIN_SECRET: undefined }, async () => {
    const service = makeAuthService();
    let sessions = 0;
    service.createRefreshSession = async () => { sessions += 1; return {}; };
    await assert.rejects(() => service.devOwnerLogin('any-secret'), (error) => {
      assert.ok(error instanceof ForbiddenException);
      return true;
    });
    assert.equal(sessions, 0);
  });
});

test('SECURITY: developer owner login fails closed when the secret is missing or weak', async () => {
  await withEnv({ DEV_LOGIN_ENABLED: 'true', DEV_LOGIN_SECRET: undefined, NODE_ENV: 'test' }, async () => {
    const service = makeAuthService();
    let sessions = 0;
    service.createRefreshSession = async () => { sessions += 1; return {}; };
    await assert.rejects(() => service.devOwnerLogin(undefined), (error) => {
      assert.ok(error instanceof ForbiddenException);
      return true;
    });
    await assert.rejects(() => service.devOwnerLogin('anything'), /not configured/i);
    assert.equal(sessions, 0);
  });

  await withEnv({ DEV_LOGIN_ENABLED: 'true', DEV_LOGIN_SECRET: 'short-secret', NODE_ENV: 'test' }, async () => {
    const service = makeAuthService();
    let sessions = 0;
    service.createRefreshSession = async () => { sessions += 1; return {}; };
    await assert.rejects(() => service.devOwnerLogin('short-secret'), /not configured/i);
    assert.equal(sessions, 0);
  });
});

test('SECURITY: production disables developer login even with a configured secret', async () => {
  const env = { NODE_ENV: 'production', DEV_LOGIN_ENABLED: 'true', DEV_LOGIN_SECRET: 'a'.repeat(32) };
  assert.throws(() => assertDevLoginConfiguration(env), /disabled in production/i);
  assert.doesNotThrow(() => assertDevLoginConfiguration({ ...env, DEV_LOGIN_ENABLED: 'false' }));
  await withEnv(env, async () => {
    const service = makeAuthService();
    await assert.rejects(() => service.devOwnerLogin(env.DEV_LOGIN_SECRET), /disabled/i);
  });
});

test('SECURITY: developer owner login rejects a wrong secret and never logs it', async () => {
  const secret = 'correct-horse-battery-staple-secret-value';
  await withEnv({ DEV_LOGIN_ENABLED: 'true', DEV_LOGIN_SECRET: secret, NODE_ENV: 'test', OWNER_ID: 'owner' }, async () => {
    const service = makeAuthService();
    let sessions = 0;
    service.createRefreshSession = async () => {
      sessions += 1;
      return { sessionId: 'sid-1', refreshToken: 'refresh-1', expiresAt: new Date() };
    };
    service.generateAccessToken = () => 'access-token-1';

    await assert.rejects(() => service.devOwnerLogin('wrong-secret'), (error) => {
      assert.ok(error instanceof UnauthorizedException);
      return true;
    });
    assert.equal(sessions, 0);

    const logs = [];
    const originalLog = console.log;
    console.log = (...args) => logs.push(args.join(' '));
    try {
      const result = await service.devOwnerLogin(secret);
      assert.equal(result.accessToken, 'access-token-1');
      assert.equal(result.isOwner, true);
      assert.equal(sessions, 1);
      await assert.rejects(() => service.devOwnerLogin(`wrong-${secret}`), /Invalid developer login secret/i);
    } finally {
      console.log = originalLog;
    }
    assert.equal(logs.some((line) => line.includes(secret)), false, 'logs must not contain the developer secret');
    assert.equal(secretsMatch(secret, secret), true);
    assert.equal(secretsMatch(secret, `${secret}x`), false);
  });
});

// ------------------------------------------------------------------ FINDING 8

test('SECURITY: password policy requires 12 characters and rejects overlong bcrypt input', async () => {
  assert.ok(getPasswordPolicyError('short'));
  assert.ok(getPasswordPolicyError('12345678901'));
  assert.equal(getPasswordPolicyError('123456789012'), null);
  assert.equal(getPasswordPolicyError('correct horse battery staple'), null);
  assert.ok(getPasswordPolicyError('a'.repeat(100)));
  // 40 two-byte characters = 80 bytes, above bcrypt's 72-byte limit.
  assert.ok(getPasswordPolicyError('é'.repeat(40)));
  assert.equal(getPasswordPolicyError('é'.repeat(30)), null);

  const redis = makeFakeRedis();
  const service = makeAuthService({ redis });
  await assert.rejects(
    () => service.signup({ username: 'u', email: 'u@qa.test', password: '123456' }),
    /at least 12 characters/i,
  );

  const user = {
    username: 'qaalice',
    password: 'hash',
    save: async () => {},
  };
  service.userModel = { findById: async () => user };
  service.verifyPassword = async () => true;
  service.hashPassword = async (value) => `hashed:${value}`;
  await assert.rejects(
    () => service.changePassword('507f1f77bcf86cd799439011', 'old-password', '123456'),
    /at least 12 characters/i,
  );
  await assert.rejects(
    () => service.resetPasswordWithOtp('qaalice@qa.test', '123456', '123456'),
    /at least 12 characters/i,
  );
});

// ------------------------------------------------------------------ FINDING 11

test('SECURITY: OTP uses crypto randomness and stores only a keyed hash', async () => {
  const redis = makeFakeRedis();
  const sent = [];
  const service = makeAuthService({
    redis,
    emailService: { sendOtpEmail: async (_email, otp) => { sent.push(otp); return true; } },
  });
  const originalRandom = Math.random;
  Math.random = () => { throw new Error('insecure Math.random must not be used'); };
  try {
    const result = await service.generateAndSendOtp('507f1f77bcf86cd799439011');
    assert.match(result.message, /sent/i);
  } finally {
    Math.random = originalRandom;
  }
  assert.equal(sent.length, 1);
  assert.match(sent[0], /^\d{6}$/);
  const stored = await redis.get('otp:507f1f77bcf86cd799439011');
  assert.match(stored, /^[a-f0-9]{64}$/);
  assert.notEqual(stored, sent[0], 'the plaintext OTP must not be stored in Redis');
});

test('SECURITY: OTP verification is single-use, locked after five failures, and fail-closed on Redis errors', async () => {
  const redis = makeFakeRedis();
  const sent = [];
  const user = {
    _id: { toString: () => '507f1f77bcf86cd799439011' },
    username: 'qaalice',
    email: 'qaalice@qa.test',
    isVerified: false,
    save: async () => {},
  };
  const service = makeAuthService({
    redis,
    user,
    emailService: { sendOtpEmail: async (_email, otp) => { sent.push(otp); return true; } },
  });

  await service.generateAndSendOtp('507f1f77bcf86cd799439011');
  const otp = sent.pop();
  // Wrong code does not reset and uses one attempt.
  await assert.rejects(() => service.verifyOtp('507f1f77bcf86cd799439011', '000000'), /Invalid OTP/i);
  assert.equal(await redis.get('otp_verify_attempts:507f1f77bcf86cd799439011'), '1');

  // Resend keeps the existing verification-attempt budget.
  await redis.set('otp_cooldown:507f1f77bcf86cd799439011', '1', { EX: 0 });
  await service.resendOtp('507f1f77bcf86cd799439011');
  assert.equal(await redis.get('otp_verify_attempts:507f1f77bcf86cd799439011'), '1');
  const freshOtp = sent.pop();
  assert.notEqual(freshOtp, otp);

  // Concurrent verification: exactly one request succeeds; replay fails.
  const results = await Promise.allSettled([
    service.verifyOtp('507f1f77bcf86cd799439011', freshOtp),
    service.verifyOtp('507f1f77bcf86cd799439011', freshOtp),
  ]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(results.filter((result) => result.status === 'rejected').length, 1);
  assert.equal(user.isVerified, true);

  await assert.rejects(() => service.verifyOtp('507f1f77bcf86cd799439011', freshOtp));

  // Five wrong attempts lock out and invalidate the stored code.
  const lockedRedis = makeFakeRedis();
  const locked = makeAuthService({
    redis: lockedRedis,
    user: { ...user, isVerified: false },
    emailService: { sendOtpEmail: async (_email, code) => { sent.push(code); return true; } },
  });
  await locked.generateAndSendOtp('507f1f77bcf86cd799439011');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await assert.rejects(() => locked.verifyOtp('507f1f77bcf86cd799439011', '000000'), /Invalid OTP/i);
  }
  await assert.rejects(() => locked.verifyOtp('507f1f77bcf86cd799439011', '000000'), /Too many failed attempts/i);
  assert.equal(await lockedRedis.get('otp:507f1f77bcf86cd799439011'), null);

  // Redis failure must not bypass OTP verification.
  const brokenRedis = makeFakeRedis();
  brokenRedis.get = async () => { throw new Error('redis down'); };
  const broken = makeAuthService({ redis: brokenRedis, user: { ...user, isVerified: false } });
  await assert.rejects(() => broken.verifyOtp('507f1f77bcf86cd799439011', '123456'), /redis down/i);
});

test('SECURITY: password reset stores a hashed code and consumes it atomically', async () => {
  const redis = makeFakeRedis();
  const sent = [];
  const user = {
    _id: { toString: () => '507f1f77bcf86cd799439011' },
    username: 'qaalice',
    email: 'qaalice@qa.test',
    password: 'old-hash',
    save: async function save() { this.saved = true; },
  };
  const service = makeAuthService({
    redis,
    user,
    userModel: {
      findOne: async () => user,
      findByIdAndUpdate: () => ({ exec: async () => user }),
    },
    emailService: { sendPasswordResetOtpEmail: async (_email, otp) => { sent.push(otp); return true; } },
  });
  service.hashPassword = async (value) => `hashed:${value}`;
  await service.requestPasswordReset('qaalice@qa.test');
  const otp = sent.pop();
  assert.match(otp, /^\d{6}$/);
  const crypto = require('node:crypto');
  const emailHash = crypto.createHash('sha256').update('qaalice@qa.test').digest('hex');
  const stored = await redis.get(`password_reset_otp:${emailHash}`);
  assert.match(stored, /^[a-f0-9]{64}$/);
  assert.notEqual(stored, otp);

  await assert.rejects(
    () => service.resetPasswordWithOtp('qaalice@qa.test', '000000', 'NewPassw0rd!2345'),
    /invalid or expired/i,
  );
  assert.equal(redis.store.has(`password_reset_otp:${emailHash}`), true, 'wrong code must not consume the reset code');

  const results = await Promise.allSettled([
    service.resetPasswordWithOtp('qaalice@qa.test', otp, 'NewPassw0rd!2345'),
    service.resetPasswordWithOtp('qaalice@qa.test', otp, 'NewPassw0rd!2345'),
  ]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  assert.equal(user.password, 'hashed:NewPassw0rd!2345');
});

// ------------------------------------------------------------------ FINDING 4

test('SECURITY: session revocation check fails closed when Redis is unavailable or errors', async () => {
  const payload = { sid: 'sid-1', userId: 'user-1', iat: Math.floor(Date.now() / 1000) };
  assert.deepEqual(await checkSessionRevocation({ isOpen: false, get: async () => null }, payload), {
    ok: false,
    reason: 'unavailable',
  });
  assert.deepEqual(await checkSessionRevocation(null, payload), { ok: false, reason: 'unavailable' });
  assert.deepEqual(
    await checkSessionRevocation({ isOpen: true, get: async () => { throw new Error('down'); } }, payload),
    { ok: false, reason: 'unavailable' },
  );

  const redisWith = (values) => ({
    isOpen: true,
    get: async (key) => values[key] ?? null,
  });
  assert.deepEqual(
    await checkSessionRevocation(redisWith({ [`account_deleted:${payload.userId}`]: '1' }), payload),
    { ok: false, reason: 'deleted' },
  );
  assert.deepEqual(
    await checkSessionRevocation(redisWith({ [`session_invalidated:${payload.userId}`]: String(Date.now()) }), payload),
    { ok: false, reason: 'invalidated' },
  );
  assert.deepEqual(
    await checkSessionRevocation(redisWith({ [`session_revoked:${payload.sid}`]: '1' }), payload),
    { ok: false, reason: 'revoked' },
  );
  assert.deepEqual(await checkSessionRevocation(redisWith({}), payload), { ok: true });
});

test('SECURITY: HTTP guard returns 503 when revocation state cannot be checked', async () => {
  const token = jwt.sign(
    { userId: '507f1f77bcf86cd799439011', username: 'qaalice', type: 'access', sid: 'sid-1' },
    process.env.JWT_SECRET || 'test-guard-secret',
    { expiresIn: '5m' },
  );
  await withEnv({ JWT_SECRET: 'test-guard-secret' }, async () => {
    const signed = jwt.sign(
      { userId: '507f1f77bcf86cd799439011', username: 'qaalice', type: 'access', sid: 'sid-1' },
      'test-guard-secret',
      { expiresIn: '5m' },
    );
    assert.ok(token);
    const guard = Object.create(JwtAuthGuard.prototype);
    guard.accountStatus = { getBlockMessage: async () => null };
    guard.redisService = { getClient: () => ({ isOpen: false }) };
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          cookies: { accessToken: signed },
          headers: {},
          originalUrl: '/api/auth/account',
        }),
      }),
    };
    await assert.rejects(() => guard.canActivate(context), (error) => {
      assert.ok(error instanceof ServiceUnavailableException);
      assert.equal(error.getStatus(), 503);
      return true;
    });

    guard.redisService = { getClient: () => ({ isOpen: true, get: async () => null }) };
    assert.equal(await guard.canActivate(context), true);
  });
});

test('SECURITY: socket token extraction ignores query-string tokens', async () => {
  await withEnv({ JWT_SECRET: 'test-socket-secret' }, async () => {
    const { extractSocketToken } = require('../middleware/socket-auth.middleware');
    assert.equal(extractSocketToken({ headers: {}, auth: {}, query: { token: 'leaked-token' } }), null);
    assert.equal(extractSocketToken({ headers: {}, auth: { token: 'auth-token' }, query: {} }), 'auth-token');
    assert.equal(extractSocketToken({ headers: { authorization: 'Bearer bearer-token' }, auth: {} }), 'bearer-token');
    assert.equal(extractSocketToken({ headers: { cookie: 'accessToken=cookie-token' }, auth: {} }), 'cookie-token');
  });
});

// ------------------------------------------------------------------ FINDING 3

function runCsrf({ method = 'POST', headers = {} }) {
  const req = { method, headers };
  const res = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  let nextCalled = false;
  csrfOriginProtection(req, res, () => { nextCalled = true; });
  return { res, nextCalled };
}

test('SECURITY: production requires separate token and OTP secrets', () => {
  const env = {
    NODE_ENV: 'production',
    JWT_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    OTP_SECRET: 'c'.repeat(32),
  };
  assert.doesNotThrow(() => assertProductionSecrets(env));
  for (const name of ['JWT_SECRET', 'JWT_REFRESH_SECRET', 'OTP_SECRET']) {
    for (const value of [undefined, 'x'.repeat(31), ' '.repeat(32)]) {
      assert.throws(() => assertProductionSecrets({ ...env, [name]: value }), new RegExp(name));
    }
  }
  assert.throws(() => assertProductionSecrets({ ...env, OTP_SECRET: env.JWT_SECRET }), /distinct/);
  assert.doesNotThrow(() => assertProductionSecrets({ NODE_ENV: 'test' }));
});

test('SECURITY: production origins are explicit HTTPS origins and local defaults stay local', () => {
  const origins = ALLOWED_ORIGINS => getAllowedOrigins({ NODE_ENV: 'production', ALLOWED_ORIGINS });
  assert.deepEqual(getAllowedOrigins({}), ['http://localhost:3000']);
  assert.deepEqual(origins(' https://CHAT.example:443/,https://chat.example,https://chat.example:8443 '),
    ['https://chat.example', 'https://chat.example:8443']);
  for (const value of [undefined, ' ', '*', 'http://chat.example', 'https://*.example',
    'https://chat.example/app', 'https://chat.example,invalid']) {
    assert.throws(() => origins(value), /ALLOWED_ORIGINS/);
  }
});

test('SECURITY: Socket.IO validates browser origins and supports same-origin polling', () => {
  const accepts = (headers, production = true) => {
    let accepted;
    socketOriginGuard(['https://chat.example'], production)({ headers }, (err, ok) => {
      assert.equal(err, null);
      accepted = ok;
    });
    return accepted;
  };
  const referer = 'https://chat.example/room';
  assert.equal(accepts({ origin: 'https://chat.example' }), true);
  assert.equal(accepts({ referer }), true);
  assert.equal(accepts({ origin: 'https://other.example', referer }), false);
  assert.equal(accepts({ origin: 'null', referer }), false);
  assert.equal(accepts({ origin: 'https://chat.example:8443' }), false);
  assert.equal(accepts({}), false);
  assert.equal(accepts({}, false), true);
  assert.equal(accepts({ cookie: 'accessToken=test' }, false), false);
});

test('SECURITY: CSRF origin checks block untrusted and missing-origin cookie mutations', async () => {
  await withEnv({ ALLOWED_ORIGINS: 'https://chat.example' }, async () => {
    let result = runCsrf({ method: 'POST', headers: { origin: 'https://evil.example', cookie: 'accessToken=abc' } });
    assert.equal(result.res.statusCode, 403);
    assert.equal(result.nextCalled, false);

    result = runCsrf({ method: 'PATCH', headers: { origin: 'https://chat.example', cookie: 'accessToken=abc' } });
    assert.equal(result.nextCalled, true);

    result = runCsrf({ method: 'POST', headers: { cookie: 'accessToken=abc' } });
    assert.equal(result.res.statusCode, 403);
    assert.equal(result.nextCalled, false);

    result = runCsrf({ method: 'POST', headers: { cookie: 'refreshToken=abc' } });
    assert.equal(result.res.statusCode, 403);

    // Non-browser Bearer clients without cookies are not blocked by CSRF checks.
    result = runCsrf({ method: 'POST', headers: { authorization: 'Bearer abc' } });
    assert.equal(result.nextCalled, true);

    // Referer is used as a fallback and still validated exactly.
    result = runCsrf({ method: 'POST', headers: { referer: 'https://chat.example/settings', cookie: 'accessToken=abc' } });
    assert.equal(result.nextCalled, true);
    result = runCsrf({ method: 'POST', headers: { referer: 'http://chat.example/settings', cookie: 'accessToken=abc' } });
    assert.equal(result.res.statusCode, 403);

    for (const origin of ['', 'null', 'https://chat.example/path']) {
      result = runCsrf({ headers: { origin, referer: 'https://chat.example/settings' } });
      assert.equal(result.res.statusCode, 403);
    }

    // Safe methods are not blocked.
    result = runCsrf({ method: 'GET', headers: { origin: 'https://evil.example', cookie: 'accessToken=abc' } });
    assert.equal(result.nextCalled, true);
  });
});

// ------------------------------------------------------------------ FINDINGS 2 & 6

test('SECURITY: SSRF address validation rejects every non-global address family', () => {
  const blocked = [
    '0.0.0.0', '127.0.0.1', '10.0.0.1', '172.16.0.1', '192.168.1.1',
    '169.254.169.254', '100.64.0.1', '192.0.2.1', '198.18.0.1', '198.51.100.1',
    '203.0.113.1', '224.0.0.1', '240.0.0.1', '255.255.255.255',
    '::', '::1', 'fc00::1', 'fd12::1', 'fe80::1', 'fec0::1', 'ff02::1',
    '::ffff:127.0.0.1', '::ffff:10.0.0.1', '2001:db8::1', '2002:7f00:1::1', '64:ff9b::7f00:1',
  ];
  for (const address of blocked) {
    assert.equal(isPublicAddress(address), false, `${address} must be blocked`);
  }
  for (const address of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:4700:4700::1111']) {
    assert.equal(isPublicAddress(address), true, `${address} must be allowed`);
  }
});

test('SECURITY: link preview rejects credentials, bad schemes, unexpected ports, and local names', () => {
  const rejected = [
    'http://user:pass@example.com/',
    'ftp://example.com/file',
    'file:///etc/passwd',
    'gopher://example.com/',
    'http://example.com:8080/',
    'https://example.com:8443/',
    'http://localhost/',
    'http://127.0.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/',
    'http://[fc00::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://service.local/',
    'http://metadata.google.internal/',
    'http://intranet/',
    '',
  ];
  for (const url of rejected) {
    assert.equal(validatePreviewUrl(url), null, `${url} must be rejected`);
  }
  assert.ok(validatePreviewUrl('https://example.com/article?id=1'));
  assert.ok(validatePreviewUrl('http://example.com/'));
  assert.ok(validatePreviewUrl('http://93.184.216.34/'));
});

test('SECURITY: DNS validation rejects any non-public answer and pins the checked address', async () => {
  const url = new URL('https://example.com/');
  const publicResolver = async () => [
    { address: '93.184.216.34', family: 4 },
    { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
  ];
  const pinned = await resolvePinnedTarget(url, publicResolver);
  assert.deepEqual(pinned, { address: '93.184.216.34', family: 4 });

  const mixedResolver = async () => [
    { address: '93.184.216.34', family: 4 },
    { address: '10.0.0.5', family: 4 },
  ];
  assert.equal(await resolvePinnedTarget(url, mixedResolver), null);

  const failedResolver = async () => { throw new Error('DNS failure'); };
  assert.equal(await resolvePinnedTarget(url, failedResolver), null);

  // Rebinding simulation: the connect-time lookup always returns the checked IP.
  const lookup = createPinnedLookup({ address: '93.184.216.34', family: 4 });
  const normalResult = await new Promise((resolve, reject) => {
    lookup('rebind.example', {}, (error, address, family) => (error ? reject(error) : resolve({ address, family })));
  });
  assert.deepEqual(normalResult, { address: '93.184.216.34', family: 4 });
  const allResult = await new Promise((resolve, reject) => {
    lookup('rebind.example', { all: true }, (error, addresses) => (error ? reject(error) : resolve(addresses)));
  });
  assert.deepEqual(allResult, [{ address: '93.184.216.34', family: 4 }]);

  // Literal private IPs are rejected before DNS is called.
  let resolverCalls = 0;
  const trackingResolver = async () => { resolverCalls += 1; return []; };
  assert.equal(
    await resolvePinnedTarget(new URL('http://127.0.0.1/'), trackingResolver),
    null,
  );
  assert.equal(resolverCalls, 0);
});

test('SECURITY: link preview fetch enforces byte limit, content type, timeout, and no redirects', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/ok') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<html><head><title>Example</title><meta property="og:description" content="Desc"></head></html>');
      return;
    }
    if (req.url === '/huge-header') {
      res.writeHead(200, { 'content-type': 'text/html', 'content-length': '999999' });
      res.end('<html></html>');
      return;
    }
    if (req.url === '/huge-stream') {
      res.writeHead(200, { 'content-type': 'text/html' });
      const chunk = 'a'.repeat(1024);
      for (let i = 0; i < 10; i += 1) res.write(chunk);
      res.end();
      return;
    }
    if (req.url === '/wrong-type') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"title":"nope"}');
      return;
    }
    if (req.url === '/redirect') {
      res.writeHead(302, { location: 'http://127.0.0.1/' });
      res.end();
      return;
    }
    if (req.url === '/slow') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.write('<html>');
      setTimeout(() => res.end('</html>'), 500);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const service = Object.create(LinkPreviewService.prototype);
  service.activeRequests = 0;
  const target = { address: '127.0.0.1', family: 4 };
  const fetchUrl = (pathname, options) => service.fetchHtml(new URL(`http://127.0.0.1:${port}${pathname}`), target, options);
  try {
    const ok = await fetchUrl('/ok');
    assert.match(ok, /<title>Example<\/title>/);
    assert.equal(await fetchUrl('/huge-header', { maxBytes: 1024 }), null);
    assert.equal(await fetchUrl('/huge-stream', { maxBytes: 1024 }), null);
    assert.equal(await fetchUrl('/wrong-type'), null);
    assert.equal(await fetchUrl('/redirect'), null);
    assert.equal(await fetchUrl('/slow', { timeoutMs: 150 }), null);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

// ------------------------------------------------------------------ FINDING 5

test('SECURITY: upload validates content, rejects spoofing, and leaves no file on failure', async () => {
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'upload-test-'));
  const previousCwd = process.cwd();
  process.chdir(tempDir);
  try {
    const service = new UploadService();
    const uploadsDir = path.join(tempDir, 'uploads');
    const fileCount = async () => {
      try {
        return (await fs.promises.readdir(uploadsDir)).length;
      } catch {
        return 0;
      }
    };

    const makeFile = (buffer, originalname, mimetype) => ({
      buffer,
      originalname,
      mimetype,
      size: buffer.length,
    });

    const html = Buffer.from('<html><script>alert(1)</script></html>');
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    await assert.rejects(() => service.validateAndUploadFile(makeFile(html, 'evil.jpg', 'image/jpeg')));
    await assert.rejects(() => service.validateAndUploadFile(makeFile(html, 'evil.html', 'text/html')));
    await assert.rejects(() => service.validateAndUploadFile(makeFile(svg, 'evil.svg', 'image/svg+xml')));
    assert.equal(await fileCount(), 0);

    const png = await sharp({
      create: { width: 2, height: 2, channels: 3, background: { r: 255, g: 0, b: 0 } },
    }).png().toBuffer();
    await assert.rejects(
      () => service.validateAndUploadFile(makeFile(png, 'photo.png', 'image/jpeg')),
      /does not match/i,
    );
    await assert.rejects(
      () => service.validateAndUploadFile(makeFile(png, 'photo.pdf', 'image/png')),
      /extension does not match/i,
    );
    const malformed = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);
    await assert.rejects(() => service.validateAndUploadFile(makeFile(malformed, 'broken.png', 'image/png')));
    await assert.rejects(
      () => service.validateAndUploadFile({ ...makeFile(png, 'huge.png', 'image/png'), size: 31 * 1024 * 1024 }),
      /exceeds limit/i,
    );
    assert.equal(await fileCount(), 0, 'failed uploads must not leave files on disk');

    const uploaded = await service.validateAndUploadFile(makeFile(png, 'original-name.png', 'image/png'));
    assert.match(uploaded.url, /^\/uploads\/\d+-[a-f0-9]{32}\.png$/);
    assert.equal(uploaded.mimetype, 'image/png');
    assert.equal(uploaded.url.includes('original-name'), false);
    const storedPath = path.join(uploadsDir, uploaded.filename);
    const storedMetadata = await sharp(storedPath).metadata();
    assert.equal(storedMetadata.width, 2);
    assert.equal(storedMetadata.height, 2);
    assert.equal(await fileCount(), 1);

    // Avatar path also rejects active content and accepts valid images.
    await assert.rejects(() => service.validateAndUploadAvatar(makeFile(html, 'avatar.png', 'image/png')));
    const avatarPath = await service.validateAndUploadAvatar(makeFile(png, 'avatar.png', 'image/png'));
    assert.match(avatarPath, /^\/uploads\/avatars\/\d+-[a-f0-9]{32}\.png$/);
    assert.ok(fs.existsSync(path.join(uploadsDir, 'avatars', path.basename(avatarPath))));
  } finally {
    process.chdir(previousCwd);
    await fs.promises.rm(tempDir, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------------ FINDING 7

test('SECURITY: DTO validation rejects unknown fields, wrong types, invalid enums, and operators', async () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true });
  const validate = (metatype, value) => pipe.transform(value, { type: 'body', metatype });

  await assert.doesNotReject(() => validate(SignupDto, {
    username: 'qaalice',
    email: 'qaalice@qa.test',
    password: 'Passw0rd!2345',
    gender: 'other',
    country: 'QA',
  }));
  await assert.rejects(() => validate(SignupDto, {
    username: 'qaalice',
    email: 'qaalice@qa.test',
    password: '123456',
    gender: 'other',
    country: 'QA',
  }), BadRequestException);
  await assert.rejects(() => validate(SignupDto, {
    username: 'qaalice',
    email: 'qaalice@qa.test',
    password: 'Passw0rd!2345',
    gender: 'other',
    country: 'QA',
    globalRole: 'admin',
  }), BadRequestException);
  await assert.rejects(() => validate(DevOwnerLoginDto, { secret: { $ne: '' } }), BadRequestException);
  await assert.rejects(() => validate(UpdateAccountDto, { email: { $gt: '' } }), BadRequestException);
  await assert.rejects(() => validate(UpdateAccountDto, { displayName: 'x'.repeat(60) }), BadRequestException);
  await assert.rejects(() => validate(UpdatePrivacySettingsDto, { dmPrivacy: 'everyone', isAdmin: true }), BadRequestException);
  await assert.rejects(() => validate(UpdatePrivacySettingsDto, { showOnlineStatus: 'yes' }), BadRequestException);
  await assert.rejects(() => validate(ChangePasswordDto, { newPassword: ['array'] }), BadRequestException);
  await assert.rejects(() => validate(ResetPasswordDto, { email: 'qa@qa.test', otp: 'abcdef', newPassword: 'NewPassw0rd!2345' }), BadRequestException);
  await assert.rejects(() => validate(ResetPasswordDto, { email: 'qa@qa.test', otp: '123456', newPassword: 'short' }), BadRequestException);
  await assert.rejects(() => validate(SendOtpDto, { userId: { $gt: '' } }), BadRequestException);

  await assert.rejects(() => validate(SubmitAppealDto, { reason: 'x'.repeat(2001) }), BadRequestException);
  for (const field of ['banLogId', 'reviewedBy', 'username', 'bannedBy']) {
    await assert.rejects(() => validate(ReviewAppealDto, { decision: 'approved', [field]: 'fake' }), BadRequestException);
    await assert.rejects(() => validate(SubmitAppealDto, { reason: 'review', [field]: 'fake' }), BadRequestException);
  }
  await assert.rejects(() => validate(ReviewAppealDto, { decision: 'maybe' }), BadRequestException);
  await assert.rejects(() => validate(CreateInviteDto, { roomName: 'room-a', duration: 'forever' }), BadRequestException);
  await assert.rejects(() => validate(CreateInviteDto, { roomName: 'room-a', duration: '24h', maxUses: 100000 }), BadRequestException);
  await assert.rejects(() => validate(SubmitProfileReportDto, { username: 'qaalice', reason: 'made_up' }), BadRequestException);
  await assert.rejects(() => validate(SubmitProfileReportDto, { username: 'qaalice', reason: 'spam', extra: true }), BadRequestException);
  await assert.rejects(() => validate(SubmitMessageReportDto, { messageId: 'not-an-id', reason: 'spam' }), BadRequestException);
  await assert.rejects(() => validate(ResolveReportDto, { action: 'ban', durationDays: 9999 }), BadRequestException);
  await assert.rejects(() => validate(ResolveReportDto, { action: 'delete' }), BadRequestException);

  await assert.doesNotReject(() => validate(SubmitProblemReportDto, {
    category: 'bug_technical',
    title: 'A valid title',
    description: 'A valid description',
    diagnostics: '{"browser":"Chrome"}',
  }));
  await assert.rejects(() => validate(SubmitProblemReportDto, {
    category: 'bug_technical',
    title: 'A valid title',
    description: 'A valid description',
    status: 'resolved',
  }), BadRequestException);
  await assert.rejects(() => validate(AdminUpdateProblemReportDto, {
    status: 'resolved',
    reporterId: 'another-user',
  }), BadRequestException);
});

test('appeal verification checks the password without issuing a chat session', async () => {
  const service = makeAuthService({ user: { username: 'alice', isPlatformBanned: true } });
  service.verifyPassword = async supplied => supplied === 'valid';
  service.createRefreshSession = async () => assert.fail('An appeal cannot sign in');
  await assert.rejects(service.identifyAppellant('alice@example.org', 'wrong'), UnauthorizedException);
  assert.equal(await service.identifyAppellant('alice@example.org', 'valid'), 'alice');
  await assert.rejects(service.login('alice@example.org', 'valid'), ForbiddenException);
});

test('appeal submissions reject empty text, active accounts and duplicate pending requests', async () => {
  const { AppealService } = require('../src/appeal/appeal.service');
  const service = new AppealService({ exists: async () => true },
    { findOne: async ({ username }) => ({ isPlatformBanned: username === 'restricted' }) }, { findOne: () => ({ sort: async () => ({ _id: 'log' }) }) });
  await assert.rejects(service.submitAppeal('restricted', '   '), BadRequestException);
  await assert.rejects(service.submitAppeal('active', 'Please review'), BadRequestException);
  await assert.rejects(service.submitAppeal('restricted', 'Please review'), /pending appeal/);
});

test('appeal decisions require an independent active admin and an unclaimed appeal', async () => {
  const { AppealService } = require('../src/appeal/appeal.service');
  let unbans = 0;
  const id = '123456789012345678901234';
  const appeal = { username: 'alice', bannedBy: 'issuer', banLogId: 'log', status: 'pending', toObject() { return { ...this }; } };
  const service = new AppealService({
    findById: async () => appeal,
    findOneAndUpdate: async () => null,
  }, {
    findOne: async ({ username }) => ({ globalRole: username === 'member' ? 'user' : 'admin', isPlatformBanned: ['alice', 'blocked'].includes(username) }),
    updateOne: async () => { unbans++; return { modifiedCount: 1 }; },
  }, { findOne: () => ({ sort: async () => ({ _id: 'log', moderator: 'issuer' }) }), create: async () => ({}) },
  {}, { distinct: async () => [] }, { getModerationActorRole: async () => 'admin' });
  for (const actor of ['member', 'issuer', 'alice', 'blocked']) {
    await assert.rejects(service.reviewAppeal(id, actor, 'approved'), ForbiddenException);
  }
  await assert.rejects(service.reviewAppeal(id, 'independent', 'approved'), BadRequestException);
  assert.equal(unbans, 0);
  service.appealModel.findOneAndUpdate = async () => ({ ...appeal, status: 'approved' });
  await service.reviewAppeal(id, 'independent', 'approved');
  assert.equal(unbans, 1);
});

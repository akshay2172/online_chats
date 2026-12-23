const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Controller, Get, Module, HttpException } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { configureHttpResponses } = require('../dist/src/utils/http-error.filter');

test('API responses preserve client feedback and keep server diagnostics private', async t => {
  class Example {
    ok() { return { ready: true }; }
    invalid() { throw new HttpException({ message: ['Choose a name'] }, 400); }
    failed() { throw new HttpException('internal diagnostic', 500); }
    busy() { throw new HttpException({ detail: 'internal diagnostic' }, 503); }
  }
  Controller('api')(Example);
  for (const name of ['ok', 'invalid', 'failed', 'busy']) {
    Get(name)(Example.prototype, name, Object.getOwnPropertyDescriptor(Example.prototype, name));
  }
  class TestModule {}
  Module({ controllers: [Example] })(TestModule);
  const app = await NestFactory.create(TestModule, { logger: false });
  t.after(() => app.close());
  configureHttpResponses(app);
  await app.listen(0, '127.0.0.1');
  const url = await app.getUrl();
  for (const [name, status] of [['ok', 200], ['invalid', 400], ['failed', 500], ['busy', 503]]) {
    const response = await fetch(`${url}/api/${name}`);
    assert.equal(response.status, status);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    if (status === 200) assert.deepEqual(body, { ready: true });
    if (status === 400) assert.deepEqual(body.message, ['Choose a name']);
    if (status >= 500) {
      assert.equal(body.statusCode, status);
      assert.match(body.message, /try again later/i);
      assert.doesNotMatch(JSON.stringify(body), /internal diagnostic/);
    }
  }
});

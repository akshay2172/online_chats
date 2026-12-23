const test = require('node:test');
const assert = require('node:assert/strict');
const config = require('../next.config.js');

test('voice recording is limited to the app origin and embedding is denied', async () => {
  const routes = await config.headers();
  const { headers } = routes.find(route => route.source === '/:path*');
  const value = key => headers.find(header => header.key === key).value;
  const permissions = value('Permissions-Policy').split(',').map(s => s.trim());
  for (const rule of ['microphone=(self)', 'camera=()', 'geolocation=()']) {
    assert.ok(permissions.includes(rule), rule);
  }
  const enforced = value('Content-Security-Policy').split(';').map(s => s.trim());
  for (const rule of ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'"]) {
    assert.ok(enforced.includes(rule), rule);
  }
});

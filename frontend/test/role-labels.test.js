const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ts = require('typescript');

const sourcePath = path.join(__dirname, '../utils/roleLabels.ts');
const source = fs.readFileSync(sourcePath, 'utf8');
const output = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const roleLabelsModule = { exports: {} };
new Function('module', 'exports', output)(roleLabelsModule, roleLabelsModule.exports);
const { canModerateProfileTarget, getUserRoleBadges, resolveEffectiveGlobalRole } = roleLabelsModule.exports;

test('Platform Owner identity takes precedence over stale role sources', () => {
  assert.equal(resolveEffectiveGlobalRole('user', 'admin', 'owner'), 'owner');
});

test('moderation actions are hidden for the Platform Owner regardless of actor rank', () => {
  assert.equal(canModerateProfileTarget('owner', false, 100, 100), false);
  assert.equal(canModerateProfileTarget('owner', false, 80, 40), false);
});

test('eligible lower-ranked users remain moderatable by a Global Admin', () => {
  assert.equal(canModerateProfileTarget('user', false, 80, 0), true);
});

test('labels global admin and room member as independent roles', () => {
  assert.deepEqual(getUserRoleBadges('admin', 'member').map(badge => badge.label), ['Global Admin', 'Member']);
});

test('labels a global admin who created a room with both roles', () => {
  assert.deepEqual(getUserRoleBadges('admin', 'owner').map(badge => badge.label), ['Global Admin', 'Room Admin']);
});

test('labels a room creator as Room Admin rather than Global Admin', () => {
  assert.deepEqual(getUserRoleBadges('user', 'owner').map(badge => badge.label), ['Room Admin']);
});

test('labels a Global Moderator who is a room member with both roles', () => {
  assert.deepEqual(getUserRoleBadges('global_mod', 'member').map(badge => badge.label), ['Global Moderator', 'Member']);
});

test('labels platform owner and room moderator independently', () => {
  assert.deepEqual(getUserRoleBadges('owner', 'moderator').map(badge => badge.label), ['Platform Owner', 'Room Moderator']);
});

test('normal users receive the Member label', () => {
  assert.deepEqual(getUserRoleBadges('user').map(badge => badge.label), ['Member']);
});

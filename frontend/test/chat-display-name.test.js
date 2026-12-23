const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolveChatDisplayName } = require('../utils/chat-display-name');

test('display names remain the same after a registered sender goes offline', () => {
    const live = [{ name: 'member', displayName: 'Member Name' }];
    const directory = [{ username: 'member', displayName: 'Member Name', status: 'offline' }];
    assert.equal(resolveChatDisplayName('member', live, directory, new Map()), 'Member Name');
    assert.equal(resolveChatDisplayName('member', [], directory, new Map()), 'Member Name');
});

test('historical guest message can render its stored display name without presence', () => {
    assert.equal(resolveChatDisplayName('Guest_member', [], [], new Map(), 'Member'), 'Member');
});

test('known names remain available when presence and directory no longer contain a sender', () => {
    assert.equal(resolveChatDisplayName('member', [], [], new Map([['member', 'Member Name']])), 'Member Name');
});

test('current display names take priority over older registered message snapshots', () => {
    assert.equal(resolveChatDisplayName('member', [], [{ username: 'member', displayName: 'New Name' }], new Map(), 'Old Name'), 'New Name');
});

test('legacy messages use the identity only if no display name is available', () => {
    assert.equal(resolveChatDisplayName('member', [], [], new Map()), 'member');
});

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const { getSearchFilterUsers } = require('../utils/dm-search-users');

const me = { name: 'alice', displayName: 'Alice' };
const siteUsers = [{ username: 'alice' }, { name: 'bob', avatar: 'bob.png' }, { username: 'carol' }];
const dm = { _id: 'dm-1', otherUser: { username: 'bob', displayName: 'Bob' }, participants: ['alice', 'bob'] };
const unrelatedDM = { _id: 'dm-2', otherUser: { username: 'carol' } };
const names = users => users.map(user => user.name);

test('DM user filters include only the two participants of the selected conversation', () => {
    const users = getSearchFilterUsers({ type: 'dm', id: 'dm-1' }, me, siteUsers, [dm, unrelatedDM], unrelatedDM);
    assert.deepEqual(names(users), ['alice', 'bob']);
    assert.equal(users[1].displayName, 'Bob');
    assert.equal(users[1].avatar, 'bob.png');
});

test('offline peer is included even without a site-directory entry', () => {
    assert.deepEqual(names(getSearchFilterUsers({ type: 'dm', id: 'dm-1' }, me, [], [dm], null)), ['alice', 'bob']);
});

test('restored search uses its saved peer while conversation list loads', () => {
    const target = { type: 'dm', id: 'dm-1', otherUser: dm.otherUser };
    assert.deepEqual(names(getSearchFilterUsers(target, me, siteUsers, [], unrelatedDM)), ['alice', 'bob']);
});

test('unknown DM target never falls back to unrelated or global users', () => {
    assert.deepEqual(names(getSearchFilterUsers({ type: 'dm', id: 'missing' }, me, siteUsers, [], unrelatedDM)), ['alice']);
});

test('room search keeps the full existing site user list', () => {
    assert.deepEqual(names(getSearchFilterUsers({ type: 'room', id: 'general' }, me, siteUsers, [dm], dm)), ['alice', 'bob', 'carol']);
});

test('DM filter picker cannot apply arbitrary typed usernames', () => {
    const panel = fs.readFileSync(path.join(__dirname, '../components/SearchPanel.tsx'), 'utf8');
    assert.match(panel, /restrictUserFilters && \(type === 'from' \|\| type === 'mentions'\).*?!users\.some/);
    assert.match(panel, /suggestions\[0\]\?\.name \|\| \(restrictUserFilters \? '' : filterInput\)/);
});

test('blocked notice includes a back button that clears the selected chat and blocked UI', () => {
    const card = fs.readFileSync(path.join(__dirname, '../components/DMFloatingCard.tsx'), 'utf8');
    const header = card.split('{/* Blocked Header */}')[1].split('{/* Blocked Message Body */}')[0];
    assert.match(header, /onClick=\{handleBackToChats\} aria-label="Go back"/);
    assert.match(card, /const handleBackToChats = \(\) => \{[\s\S]*?setActiveChat\(null\);[\s\S]*?onClearBlockedInfo\?\.\(\)/);
});

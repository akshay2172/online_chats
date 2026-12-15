require('ts-node/register/transpile-only');
require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Types } = require('mongoose');
const { ProblemReportService } = require('../src/problem-report/problem-report.service');

function makeService(overrides = {}) {
  const service = Object.create(ProblemReportService.prototype);
  Object.assign(service, {
    userModel: { findOne: () => ({ select() { return this; }, lean: async () => null }) },
    reportModel: {},
    notificationService: { createNotification: async () => ({}) },
    redisService: { getClient: () => ({ eval: async () => 1 }) },
    ...overrides,
  });
  return service;
}

test('submission rejects invalid categories and missing required fields', async () => {
  const service = makeService();
  await assert.rejects(
    service.submitReport({ userId: 'u1', username: 'tester' }, {
      category: 'not_a_category',
      title: 'A title',
      description: 'A description',
    }, []),
    /valid problem category/i,
  );
  await assert.rejects(
    service.submitReport({ userId: 'u1', username: 'tester' }, {
      category: 'bug_technical',
      title: '',
      description: 'A description',
    }, []),
    /Title is required/i,
  );
  await assert.rejects(
    service.submitReport({ userId: 'u1', username: 'tester' }, {
      category: 'bug_technical',
      title: 'A title',
      description: '',
    }, []),
    /Description is required/i,
  );
});

test('authentication is required to submit a problem report', async () => {
  const service = makeService();
  await assert.rejects(
    service.submitReport({}, { category: 'bug_technical', title: 'Title', description: 'Description' }, []),
    /Authenticated user/i,
  );
});

test('platform admin authorization excludes normal users, global moderators, and room admins', async () => {
  for (const role of ['user', 'global_mod']) {
    const service = makeService({
      userModel: {
        findOne: () => ({ select() { return this; }, lean: async () => ({ username: 'roomadmin', globalRole: role }) }),
      },
    });
    await assert.rejects(
      service.requirePlatformAdmin({ username: 'roomadmin', isOwner: false }),
      /Only platform administrators/i,
    );
  }

  const adminService = makeService({
    userModel: {
      findOne: () => ({ select() { return this; }, lean: async () => ({ username: 'admin1', globalRole: 'admin' }) }),
    },
  });
  const admin = await adminService.requirePlatformAdmin({ username: 'admin1', isOwner: false });
  assert.equal(admin.username, 'admin1');

  const ownerService = makeService();
  const owner = await ownerService.requirePlatformAdmin({ username: 'owner', isOwner: true });
  assert.equal(owner.isOwner, true);
});

test('my reports are scoped to the authenticated reporter and reject invalid status filters', async () => {
  const service = makeService();
  let query;
  const userId = new Types.ObjectId().toString();
  service.reportModel = {
    find: (filters) => {
      query = filters;
      return { sort() { return this; }, skip() { return this; }, limit() { return this; }, lean: async () => [] };
    },
    countDocuments: async () => 0,
  };
  const result = await service.listMyReports(userId, '0', 'pending');
  assert.equal(query.reporterId.toString(), userId);
  assert.equal(query.status, 'pending');
  assert.equal(result.total, 0);
  assert.equal(result.reports.length, 0);
  await assert.rejects(service.listMyReports(userId, '0', 'made_up'), /valid report status/i);
});

test('admin updates reject mass assignment fields', async () => {
  const service = makeService();
  await assert.rejects(
    service.adminUpdate({ username: 'owner', isOwner: true }, 'PR-20261215-ABCDEF', {
      status: 'resolved',
      reporterId: 'another-user',
      internalNotes: [{ note: 'injected' }],
    }),
    /Only report status, assignment, notes, responses and duplicate links/i,
  );
});

test('public report details never expose internal notes, history, or assignment', () => {
  const service = makeService();
  const id = new Types.ObjectId();
  const report = {
    _id: id,
    reportId: 'PR-20261215-ABCDEF',
    title: 'Broken chat',
    category: 'bug_technical',
    status: 'under_review',
    description: 'Details',
    attachments: [],
    diagnostics: {},
    publicResponses: [{ message: 'We are looking into it.', author: 'admin1', createdAt: new Date() }],
    publicResponse: 'We are looking into it.',
    internalNotes: [{ note: 'secret internal note', author: 'admin1', createdAt: new Date() }],
    assignedTo: 'admin1',
    duplicateOf: 'PR-20261215-000001',
    history: [
      { action: 'status_changed', actor: 'admin1', fromStatus: 'pending', toStatus: 'under_review', at: new Date() },
      { action: 'internal_note', actor: 'admin1', note: 'secret internal note', at: new Date() },
      { action: 'public_response', actor: 'admin1', publicResponse: 'We are looking into it.', at: new Date() },
    ],
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const detail = service.toPublicDetail(report);
  assert.equal('internalNotes' in detail, false);
  assert.equal('history' in detail, false);
  assert.equal('assignedTo' in detail, false);
  assert.equal(JSON.stringify(detail).includes('secret internal note'), false);
  assert.equal(detail.publicResponses[0].message, 'We are looking into it.');
  assert.equal(detail.timeline.some(entry => entry.action === 'internal_note'), false);
});

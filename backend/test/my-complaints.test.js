require('ts-node/register/transpile-only');
require('reflect-metadata');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Types } = require('mongoose');
const { ReportService } = require('../src/report/report.service');

const reporterId = new Types.ObjectId().toString();
const anotherReportId = new Types.ObjectId().toString();

test('my complaints are scoped to the authenticated reporter and hide personal-history removals', async () => {
  const service = Object.create(ReportService.prototype);
  let query;
  service.reportModel = {
    find: filters => {
      query = filters;
      return { select() { return this; }, populate() { return this; }, sort() { return this; }, skip() { return this; }, limit() { return this; }, lean: async () => [] };
    },
    countDocuments: async () => 0,
  };
  const result = await service.listMyReports(reporterId, 'rejected', 0);
  assert.equal(query.reporterUserId.toString(), reporterId);
  assert.deepEqual(query.hiddenFromReporter, { $ne: true });
  assert.equal(query.status, 'dismissed');
  assert.equal(result.reports.length, 0);
});

test('withdrawal only updates a visible pending complaint owned by the authenticated user', async () => {
  const service = Object.create(ReportService.prototype);
  let filters;
  let update;
  service.reportModel = {
    findOneAndUpdate: (query, change) => {
      filters = query; update = change;
      return { select() { return this; }, lean: async () => ({ status: 'withdrawn', withdrawnAt: change.$set.withdrawnAt }) };
    },
  };
  const result = await service.withdrawMyReport(reporterId, anotherReportId);
  assert.equal(filters._id.toString(), anotherReportId);
  assert.equal(filters.reporterUserId.toString(), reporterId);
  assert.deepEqual(filters.hiddenFromReporter, { $ne: true });
  assert.equal(filters.status, 'pending');
  assert.equal(update.$set.status, 'withdrawn');
  assert.equal(update.$set.withdrawnAt.getTime(), result.withdrawnAt.getTime());
  assert.equal(result.status, 'withdrawn');
});

test('hiding a complaint only changes reporter visibility and never deletes the moderation record', async () => {
  const service = Object.create(ReportService.prototype);
  let filters;
  let update;
  service.reportModel = {
    findOneAndUpdate: (query, change) => {
      filters = query; update = change;
      return { select() { return this; }, lean: async () => ({ _id: anotherReportId }) };
    },
  };
  const result = await service.hideMyReport(reporterId, anotherReportId);
  assert.equal(filters.reporterUserId.toString(), reporterId);
  assert.deepEqual(update.$set, { hiddenFromReporter: true, hiddenAt: update.$set.hiddenAt });
  assert.equal('deleteOne' in service.reportModel, false);
  assert.deepEqual(result, { success: true, hidden: true });
});

test('a different user cannot withdraw a complaint by guessing its ID', async () => {
  const service = Object.create(ReportService.prototype);
  let filters;
  service.reportModel = {
    findOneAndUpdate: query => { filters = query; return { select() { return this; }, lean: async () => null }; },
    findOne: () => ({ select() { return this; }, lean: async () => null }),
  };
  await assert.rejects(service.withdrawMyReport(new Types.ObjectId().toString(), anotherReportId), error => error.getStatus() === 404);
  assert.notEqual(filters.reporterUserId.toString(), reporterId);
});

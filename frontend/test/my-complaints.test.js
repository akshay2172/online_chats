const assert = require('node:assert/strict');
const { test } = require('node:test');
const { MY_COMPLAINT_FILTERS, apiStatusForComplaintFilter, displayComplaintStatus, canWithdrawComplaint } = require('../utils/my-complaints');

test('complaint filters include the supported user statuses', () => {
  assert.deepEqual(MY_COMPLAINT_FILTERS, ['all', 'pending', 'under_review', 'resolved', 'rejected', 'withdrawn']);
  assert.equal(apiStatusForComplaintFilter('all'), undefined);
});

test('the user-facing rejected status maps to and from the moderation dismissed status', () => {
  assert.equal(apiStatusForComplaintFilter('rejected'), 'dismissed');
  assert.equal(displayComplaintStatus('dismissed'), 'rejected');
  assert.equal(displayComplaintStatus('withdrawn'), 'withdrawn');
});

test('withdraw is offered only when the server confirms a pending complaint is eligible', () => {
  assert.equal(canWithdrawComplaint({ status: 'pending', canWithdraw: true }), true);
  assert.equal(canWithdrawComplaint({ status: 'pending', canWithdraw: false }), false);
  assert.equal(canWithdrawComplaint({ status: 'under_review', canWithdraw: true }), false);
});

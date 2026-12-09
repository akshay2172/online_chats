const MY_COMPLAINT_FILTERS = ['all', 'pending', 'under_review', 'resolved', 'rejected', 'withdrawn'];

function apiStatusForComplaintFilter(status) {
  if (status === 'all') return undefined;
  return status === 'rejected' ? 'dismissed' : status;
}

function displayComplaintStatus(status) {
  return status === 'dismissed' ? 'rejected' : status;
}

function canWithdrawComplaint(report) {
  return report?.status === 'pending' && report.canWithdraw === true;
}

module.exports = { MY_COMPLAINT_FILTERS, apiStatusForComplaintFilter, displayComplaintStatus, canWithdrawComplaint };

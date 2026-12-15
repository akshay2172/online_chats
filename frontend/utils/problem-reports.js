const PROBLEM_CATEGORIES = [
  { value: 'bug_technical', label: 'Bug / Technical Issue' },
  { value: 'performance', label: 'Performance Problem' },
  { value: 'ui_design', label: 'UI / Design Problem' },
  { value: 'login_auth', label: 'Login / Authentication Problem' },
  { value: 'direct_message', label: 'Direct Message Problem' },
  { value: 'room_community', label: 'Room / Community Problem' },
  { value: 'messaging', label: 'Messaging Problem' },
  { value: 'notification', label: 'Notification Problem' },
  { value: 'file_upload', label: 'File / Media Upload Problem' },
  { value: 'security', label: 'Security Concern' },
  { value: 'other', label: 'Other' },
];

const PROBLEM_STATUSES = ['pending', 'under_review', 'in_progress', 'resolved', 'rejected', 'duplicate'];

const PROBLEM_STATUS_LABELS = {
  pending: 'Pending',
  under_review: 'Under Review',
  in_progress: 'In Progress',
  resolved: 'Resolved',
  rejected: 'Rejected',
  duplicate: 'Duplicate',
};

const PROBLEM_STATUS_MEANINGS = {
  pending: 'Report successfully submitted',
  under_review: 'Support team is investigating',
  in_progress: 'Work is being done',
  resolved: 'The issue has been fixed',
  rejected: 'The report was reviewed but will not be addressed',
  duplicate: 'The issue was already reported',
};

const MAX_ATTACHMENTS = 3;
const MAX_ATTACHMENT_SIZE = 5 * 1024 * 1024;
const ALLOWED_ATTACHMENT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

function categoryLabel(value) {
  const found = PROBLEM_CATEGORIES.find(category => category.value === value);
  return found ? found.label : String(value || 'Other');
}

function statusLabel(value) {
  return PROBLEM_STATUS_LABELS[value] || 'Pending';
}

function validateProblemReportDraft(draft) {
  const errors = {};
  const data = draft || {};
  const category = String(data.category || '').trim();
  if (!PROBLEM_CATEGORIES.some(item => item.value === category)) {
    errors.category = 'Select a problem category.';
  }
  const title = String(data.title || '').trim();
  if (!title) errors.title = 'Enter a short title.';
  else if (title.length < 3) errors.title = 'Title must be at least 3 characters.';
  else if (title.length > 150) errors.title = 'Title cannot exceed 150 characters.';
  const description = String(data.description || '').trim();
  if (!description) errors.description = 'Describe the problem.';
  else if (description.length < 5) errors.description = 'Description must be at least 5 characters.';
  else if (description.length > 5000) errors.description = 'Description cannot exceed 5000 characters.';
  const steps = String(data.stepsToReproduce || '').trim();
  if (steps.length > 5000) errors.stepsToReproduce = 'Steps cannot exceed 5000 characters.';
  const expected = String(data.expectedBehaviour || '').trim();
  if (expected.length > 3000) errors.expectedBehaviour = 'Expected behaviour cannot exceed 3000 characters.';
  const actual = String(data.actualBehaviour || '').trim();
  if (actual.length > 3000) errors.actualBehaviour = 'Actual behaviour cannot exceed 3000 characters.';
  return { valid: Object.keys(errors).length === 0, errors };
}

function validateAttachmentFile(file) {
  if (!file) return 'Choose a screenshot to attach.';
  if (!ALLOWED_ATTACHMENT_TYPES.includes(file.type)) {
    return 'Use a JPEG, PNG, GIF or WebP image.';
  }
  if (!file.size) return 'The selected file is empty.';
  if (file.size > MAX_ATTACHMENT_SIZE) return 'Each screenshot must be 5 MB or smaller.';
  return null;
}

function parseUserAgent(userAgent) {
  const ua = String(userAgent || '');
  let browser = 'Unknown browser';
  let browserVersion = '';
  let match;
  if ((match = ua.match(/Edg\/([\d.]+)/))) {
    browser = 'Microsoft Edge';
    browserVersion = match[1];
  } else if ((match = ua.match(/OPR\/([\d.]+)/))) {
    browser = 'Opera';
    browserVersion = match[1];
  } else if ((match = ua.match(/Firefox\/([\d.]+)/))) {
    browser = 'Firefox';
    browserVersion = match[1];
  } else if ((match = ua.match(/Chrome\/([\d.]+)/))) {
    browser = 'Chrome';
    browserVersion = match[1];
  } else if ((match = ua.match(/Version\/([\d.]+).*Safari/))) {
    browser = 'Safari';
    browserVersion = match[1];
  } else if (/Safari\//.test(ua)) {
    browser = 'Safari';
  }
  let os = 'Unknown operating system';
  if (/Windows NT/.test(ua)) os = 'Windows';
  else if (/Android/.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/.test(ua)) os = 'iOS';
  else if (/Mac OS X|Macintosh/.test(ua)) os = 'macOS';
  else if (/CrOS/.test(ua)) os = 'ChromeOS';
  else if (/Linux/.test(ua)) os = 'Linux';
  return { browser, browserVersion, os };
}

function deviceTypeFor(width, userAgent) {
  const ua = String(userAgent || '');
  if (/iPad|Tablet/i.test(ua)) return 'tablet';
  if (/Mobi|Android|iPhone/i.test(ua)) return 'mobile';
  const size = Number(width) || 0;
  if (size > 0 && size <= 600) return 'mobile';
  if (size > 0 && size <= 1024) return 'tablet';
  return 'desktop';
}

function buildDiagnostics(input) {
  const source = input || {};
  const parsed = parseUserAgent(source.userAgent);
  return {
    browser: parsed.browser,
    browserVersion: parsed.browserVersion,
    os: parsed.os,
    deviceType: deviceTypeFor(source.width, source.userAgent),
    appVersion: String(source.appVersion || '1.0.0'),
    currentPage: String(source.pathname || '/').slice(0, 300),
    submittedAt: source.now instanceof Date ? source.now.toISOString() : new Date().toISOString(),
  };
}

module.exports = {
  PROBLEM_CATEGORIES,
  PROBLEM_STATUSES,
  PROBLEM_STATUS_LABELS,
  PROBLEM_STATUS_MEANINGS,
  MAX_ATTACHMENTS,
  MAX_ATTACHMENT_SIZE,
  ALLOWED_ATTACHMENT_TYPES,
  categoryLabel,
  statusLabel,
  validateProblemReportDraft,
  validateAttachmentFile,
  parseUserAgent,
  deviceTypeFor,
  buildDiagnostics,
};

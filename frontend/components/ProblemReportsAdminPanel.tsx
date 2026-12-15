import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, ClipboardList, Loader2, RefreshCw, Search, X } from 'lucide-react';
import { useLanguageRegion } from '../pages/_app';
import { problemReportRequest } from '../utils/problem-report-api';
import ProblemAttachment from './ProblemAttachment';
import {
  PROBLEM_CATEGORIES,
  PROBLEM_STATUSES,
  PROBLEM_STATUS_LABELS,
  categoryLabel,
  statusLabel,
} from '../utils/problem-reports';

interface AdminSummary {
  id: string;
  reportId: string;
  reporterUsername: string;
  category: string;
  title: string;
  status: string;
  assignedTo?: string;
  duplicateOf?: string;
  createdAt: string;
  updatedAt: string;
}

interface AdminDetail extends AdminSummary {
  reporter?: {
    username: string;
    displayName?: string;
    email?: string;
    avatar?: string;
    globalRole?: string;
    createdAt?: string;
  } | null;
  description: string;
  stepsToReproduce?: string;
  expectedBehaviour?: string;
  actualBehaviour?: string;
  attachments: Array<{ fileId: string; filename: string; mimetype: string; size: number; url: string }>;
  diagnostics: Record<string, any>;
  publicResponses: Array<{ message: string; author: string; createdAt: string }>;
  publicResponse?: string;
  internalNotes: Array<{ note: string; author: string; createdAt: string }>;
  history: Array<{
    action: string;
    actor: string;
    fromStatus?: string;
    toStatus?: string;
    note?: string;
    publicResponse?: string;
    duplicateOf?: string;
    assignedTo?: string;
    at: string;
  }>;
  resolvedAt?: string;
}

const statusColors: Record<string, string> = {
  pending: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300',
  under_review: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300',
  in_progress: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300',
  resolved: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300',
  rejected: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300',
  duplicate: 'bg-gray-200 text-gray-800 dark:bg-gray-700 dark:text-gray-200',
};

const inputStyle = {
  backgroundColor: 'var(--bg-secondary)',
  borderColor: 'var(--border-color)',
  color: 'var(--text-primary)',
};
const inputClass = 'w-full rounded-lg border px-3 py-2 text-base sm:text-sm outline-none focus:ring-2 focus:ring-blue-500';

export default function ProblemReportsAdminPanel() {
  const { t, formatDateTime } = useLanguageRegion();
  const [q, setQ] = useState('');
  const [appliedQ, setAppliedQ] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{ reports: AdminSummary[]; total: number; page: number; pageSize: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const [selected, setSelected] = useState<AdminDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [editStatus, setEditStatus] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [duplicateOf, setDuplicateOf] = useState('');
  const [internalNote, setInternalNote] = useState('');
  const [publicResponse, setPublicResponse] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const requestId = useRef(0);

  const loadList = useCallback(async () => {
    const current = ++requestId.current;
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(page), sort });
      if (appliedQ.trim()) params.set('q', appliedQ.trim());
      if (category) params.set('category', category);
      if (status) params.set('status', status);
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      const result = await problemReportRequest(`/admin?${params.toString()}`);
      if (current !== requestId.current) return;
      setData(result);
    } catch (err) {
      if (current !== requestId.current) return;
      setError(err instanceof Error ? err.message : t('Could not load problem reports.'));
    } finally {
      if (current === requestId.current) setLoading(false);
    }
  }, [appliedQ, category, status, from, to, sort, page, t]);

  useEffect(() => {
    if (!selected) void loadList();
  }, [loadList, selected]);

  useEffect(() => {
    const timer = setTimeout(() => { setAppliedQ(q); setPage(0); }, 350);
    return () => clearTimeout(timer);
  }, [q]);

  const applyDetail = (detail: AdminDetail) => {
    setSelected(detail);
    setEditStatus(detail.status || 'pending');
    setAssignedTo(detail.assignedTo || '');
    setDuplicateOf(detail.duplicateOf || '');
    setInternalNote('');
    setPublicResponse('');
    setFormError('');
  };

  const openReport = async (summary: AdminSummary) => {
    setDetailLoading(true);
    setError('');
    setMessage('');
    try {
      const detail = await problemReportRequest(`/admin/${encodeURIComponent(summary.id)}`);
      applyDetail(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not load the report details.'));
    } finally {
      setDetailLoading(false);
    }
  };

  const refreshDetail = async () => {
    if (!selected) return;
    setDetailLoading(true);
    setError('');
    try {
      const detail = await problemReportRequest(`/admin/${encodeURIComponent(selected.id)}`);
      applyDetail(detail);
      setMessage(t('Report refreshed.'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not load the report details.'));
    } finally {
      setDetailLoading(false);
    }
  };

  const saveChanges = async () => {
    if (!selected || saving) return;
    setFormError('');
    setMessage('');
    const payload: Record<string, any> = {};
    if (editStatus !== selected.status) payload.status = editStatus;
    if (assignedTo.trim() !== (selected.assignedTo || '')) payload.assignedTo = assignedTo.trim();
    if (duplicateOf.trim().toUpperCase() !== (selected.duplicateOf || '').toUpperCase()) {
      if (duplicateOf.trim()) payload.duplicateOf = duplicateOf.trim();
      else if (selected.duplicateOf) payload.duplicateOf = '';
    }
    if (internalNote.trim()) payload.internalNote = internalNote.trim();
    if (publicResponse.trim()) payload.publicResponse = publicResponse.trim();
    if (!Object.keys(payload).length) {
      setFormError(t('Make a change before saving.'));
      return;
    }
    setSaving(true);
    try {
      const updated = await problemReportRequest(`/admin/${encodeURIComponent(selected.id)}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      applyDetail(updated);
      setMessage(t('Report updated.'));
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t('Could not update the report.'));
    } finally {
      setSaving(false);
    }
  };

  if (selected) {
    const diagnostics = selected.diagnostics || {};
    return (
      <section className="space-y-4 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => { setSelected(null); setMessage(''); setError(''); }}
            className="flex items-center gap-1 text-sm font-medium"
            style={{ color: 'var(--accent-color)' }}
          >
            <ArrowLeft className="h-4 w-4" /> {t('Back to all reports')}
          </button>
          <button
            type="button"
            onClick={() => void refreshDetail()}
            aria-label={t('Refresh report')}
            className="rounded-lg p-2"
            style={{ color: 'var(--text-secondary)' }}
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>

        {message && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700 dark:bg-green-950/30 dark:text-green-300">{message}</p>}
        {error && <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300 break-words">{error}</div>}

        {detailLoading ? (
          <div role="status" className="flex items-center justify-center gap-2 py-10 text-sm" style={{ color: 'var(--text-muted)' }}>
            <Loader2 className="h-5 w-5 animate-spin" /> {t('Loading report…')}
          </div>
        ) : (
          <>
            <div className="rounded-xl border p-4" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-mono text-xs" style={{ color: 'var(--text-muted)' }}>{selected.reportId}</p>
                  <h3 className="mt-1 text-lg font-semibold break-words" style={{ color: 'var(--text-primary)' }}>{selected.title}</h3>
                </div>
                <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${statusColors[selected.status] || statusColors.pending}`}>
                  {t(statusLabel(selected.status))}
                </span>
              </div>
              <p className="mt-2 text-sm" style={{ color: 'var(--text-secondary)' }}>
                {t(categoryLabel(selected.category))} · {t('Reporter')}: @{selected.reporterUsername}
              </p>
              <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                {t('Submitted')}: {formatDateTime(selected.createdAt)} · {t('Last updated')}: {formatDateTime(selected.updatedAt)}
              </p>
              {selected.reporter && (
                <p className="mt-1 text-xs break-words" style={{ color: 'var(--text-muted)' }}>
                  {selected.reporter.displayName || selected.reporter.username}
                  {selected.reporter.email ? ` · ${selected.reporter.email}` : ''}
                  {selected.reporter.globalRole ? ` · ${selected.reporter.globalRole}` : ''}
                </p>
              )}
            </div>

            <div>
              <h4 className="mb-1 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Description')}</h4>
              <p className="whitespace-pre-wrap break-words text-sm" style={{ color: 'var(--text-secondary)' }}>{selected.description}</p>
            </div>
            {selected.stepsToReproduce && (
              <div>
                <h4 className="mb-1 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Steps to reproduce')}</h4>
                <p className="whitespace-pre-wrap break-words text-sm" style={{ color: 'var(--text-secondary)' }}>{selected.stepsToReproduce}</p>
              </div>
            )}
            {selected.expectedBehaviour && (
              <div>
                <h4 className="mb-1 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Expected behaviour')}</h4>
                <p className="whitespace-pre-wrap break-words text-sm" style={{ color: 'var(--text-secondary)' }}>{selected.expectedBehaviour}</p>
              </div>
            )}
            {selected.actualBehaviour && (
              <div>
                <h4 className="mb-1 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Actual behaviour')}</h4>
                <p className="whitespace-pre-wrap break-words text-sm" style={{ color: 'var(--text-secondary)' }}>{selected.actualBehaviour}</p>
              </div>
            )}

            {selected.attachments?.length > 0 && (
              <div>
                <h4 className="mb-1 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Screenshots')}</h4>
                <div className="flex flex-wrap gap-2">
                  {selected.attachments.map(attachment => (
                    <ProblemAttachment key={attachment.fileId} url={attachment.url} filename={attachment.filename} />
                  ))}
                </div>
              </div>
            )}

            <div className="rounded-lg border p-3 text-xs" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
              <p className="mb-1 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Diagnostic information')}</p>
              <dl className="space-y-1 break-words" style={{ color: 'var(--text-secondary)' }}>
                <div>{t('Browser')}: {diagnostics.browser || '—'} {diagnostics.browserVersion || ''}</div>
                <div>{t('Operating system')}: {diagnostics.os || '—'}</div>
                <div>{t('Device type')}: {diagnostics.deviceType || '—'}</div>
                <div>{t('Application version')}: {diagnostics.appVersion || '—'}</div>
                <div>{t('Current page')}: {diagnostics.currentPage || '—'}</div>
                <div>{t('Submitted')}: {diagnostics.submittedAt ? formatDateTime(diagnostics.submittedAt) : formatDateTime(selected.createdAt)}</div>
              </dl>
            </div>

            {selected.internalNotes?.length > 0 && (
              <div>
                <h4 className="mb-1 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Internal investigation notes (not visible to reporter)')}</h4>
                <ul className="space-y-2">
                  {selected.internalNotes.map((note, index) => (
                    <li key={`${note.createdAt}-${index}`} className="rounded-lg border p-2.5 text-sm" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
                      <p className="whitespace-pre-wrap break-words" style={{ color: 'var(--text-secondary)' }}>{note.note}</p>
                      <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>{note.author} · {formatDateTime(note.createdAt)}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {selected.publicResponses?.length > 0 && (
              <div>
                <h4 className="mb-1 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Public responses (visible to reporter)')}</h4>
                <ul className="space-y-2">
                  {selected.publicResponses.map((response, index) => (
                    <li key={`${response.createdAt}-${index}`} className="rounded-lg border p-2.5 text-sm" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
                      <p className="whitespace-pre-wrap break-words" style={{ color: 'var(--text-secondary)' }}>{response.message}</p>
                      <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>{response.author} · {formatDateTime(response.createdAt)}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="space-y-3 rounded-xl border p-3" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
              <h4 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Manage report')}</h4>
              {formError && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300 break-words">{formError}</p>}
              <div>
                <label htmlFor="admin-problem-status" className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>{t('Status')}</label>
                <select
                  id="admin-problem-status"
                  value={editStatus}
                  onChange={(event) => setEditStatus(event.target.value)}
                  disabled={saving}
                  className={inputClass}
                  style={inputStyle}
                >
                  {PROBLEM_STATUSES.map(item => (
                    <option key={item} value={item}>{t(PROBLEM_STATUS_LABELS[item])}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="admin-problem-assignee" className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>{t('Assigned platform administrator (username)')}</label>
                <input
                  id="admin-problem-assignee"
                  type="text"
                  value={assignedTo}
                  onChange={(event) => setAssignedTo(event.target.value)}
                  disabled={saving}
                  placeholder={t('Leave empty to unassign')}
                  className={inputClass}
                  style={inputStyle}
                />
              </div>
              <div>
                <label htmlFor="admin-problem-duplicate" className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>{t('Duplicate of report ID (optional)')}</label>
                <input
                  id="admin-problem-duplicate"
                  type="text"
                  value={duplicateOf}
                  onChange={(event) => setDuplicateOf(event.target.value)}
                  disabled={saving}
                  placeholder="PR-YYYYMMDD-XXXXXX"
                  className={inputClass}
                  style={inputStyle}
                />
              </div>
              <div>
                <label htmlFor="admin-problem-internal-note" className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>{t('Add internal investigation note')}</label>
                <textarea
                  id="admin-problem-internal-note"
                  value={internalNote}
                  onChange={(event) => setInternalNote(event.target.value)}
                  rows={2}
                  maxLength={2000}
                  disabled={saving}
                  placeholder={t('Only platform administrators can see this.')}
                  className={`${inputClass} resize-y`}
                  style={inputStyle}
                />
              </div>
              <div>
                <label htmlFor="admin-problem-public-response" className="mb-1 block text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>{t('Add public response to reporter')}</label>
                <textarea
                  id="admin-problem-public-response"
                  value={publicResponse}
                  onChange={(event) => setPublicResponse(event.target.value)}
                  rows={2}
                  maxLength={2000}
                  disabled={saving}
                  placeholder={t('This response is visible to the reporter.')}
                  className={`${inputClass} resize-y`}
                  style={inputStyle}
                />
              </div>
              <button
                type="button"
                onClick={() => void saveChanges()}
                disabled={saving}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-500 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-600 disabled:opacity-50"
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                {saving ? t('Saving...') : t('Save changes')}
              </button>
            </div>

            <div>
              <h4 className="mb-1 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Report history')}</h4>
              <ul className="space-y-2">
                {(selected.history || []).slice().reverse().map((entry, index) => (
                  <li key={`${entry.at}-${index}`} className="rounded-lg border p-2.5 text-xs" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
                    <p className="font-medium break-words" style={{ color: 'var(--text-primary)' }}>
                      {entry.action.replace(/_/g, ' ')}
                      {entry.fromStatus && entry.toStatus ? `: ${statusLabel(entry.fromStatus)} → ${statusLabel(entry.toStatus)}` : ''}
                      {entry.assignedTo ? `: ${entry.assignedTo}` : ''}
                      {entry.duplicateOf ? `: ${entry.duplicateOf}` : ''}
                    </p>
                    {entry.note && <p className="mt-1 whitespace-pre-wrap break-words" style={{ color: 'var(--text-secondary)' }}>{entry.note}</p>}
                    {entry.publicResponse && <p className="mt-1 whitespace-pre-wrap break-words" style={{ color: 'var(--text-secondary)' }}>{entry.publicResponse}</p>}
                    <p className="mt-1" style={{ color: 'var(--text-muted)' }}>{entry.actor} · {formatDateTime(entry.at)}</p>
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}
      </section>
    );
  }

  return (
    <div className="space-y-4 min-w-0">
      {error && (
        <div role="alert" className="flex items-start justify-between gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300">
          <span className="min-w-0 break-words">{error}</span>
          <button type="button" aria-label={t('Dismiss error')} onClick={() => setError('')}><X className="h-4 w-4" /></button>
        </div>
      )}

      <div className="space-y-2 rounded-xl border p-3" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
          <input
            type="search"
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder={t('Search by report ID or title')}
            aria-label={t('Search reports')}
            disabled={loading}
            className={`${inputClass} pl-9`}
            style={inputStyle}
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <select
            aria-label={t('Filter by category')}
            value={category}
            onChange={(event) => { setCategory(event.target.value); setPage(0); }}
            className={inputClass}
            style={inputStyle}
          >
            <option value="">{t('All categories')}</option>
            {PROBLEM_CATEGORIES.map(item => (
              <option key={item.value} value={item.value}>{t(item.label)}</option>
            ))}
          </select>
          <select
            aria-label={t('Filter by status')}
            value={status}
            onChange={(event) => { setStatus(event.target.value); setPage(0); }}
            className={inputClass}
            style={inputStyle}
          >
            <option value="">{t('All statuses')}</option>
            {PROBLEM_STATUSES.map(item => (
              <option key={item} value={item}>{t(PROBLEM_STATUS_LABELS[item])}</option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-xs" style={{ color: 'var(--text-secondary)' }}>
            {t('From date')}
            <input
              type="date"
              value={from}
              onChange={(event) => { setFrom(event.target.value); setPage(0); }}
              className={`${inputClass} mt-1`}
              style={inputStyle}
            />
          </label>
          <label className="block text-xs" style={{ color: 'var(--text-secondary)' }}>
            {t('To date')}
            <input
              type="date"
              value={to}
              onChange={(event) => { setTo(event.target.value); setPage(0); }}
              className={`${inputClass} mt-1`}
              style={inputStyle}
            />
          </label>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label={t('Sort reports')}
            value={sort}
            onChange={(event) => { setSort(event.target.value); setPage(0); }}
            className={inputClass}
            style={inputStyle}
          >
            <option value="newest">{t('Newest first')}</option>
            <option value="oldest">{t('Oldest first')}</option>
          </select>
          <button
            type="button"
            onClick={() => { setQ(''); setAppliedQ(''); setCategory(''); setStatus(''); setFrom(''); setTo(''); setSort('newest'); setPage(0); }}
            className="shrink-0 rounded-lg border px-3 py-2 text-xs font-medium"
            style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}
          >
            {t('Reset')}
          </button>
          <button
            type="button"
            onClick={() => void loadList()}
            aria-label={t('Refresh reports')}
            className="shrink-0 rounded-lg border p-2"
            style={{ borderColor: 'var(--border-color)', color: 'var(--text-secondary)' }}
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      </div>

      {loading ? (
        <div role="status" className="flex items-center justify-center gap-2 py-10 text-sm" style={{ color: 'var(--text-muted)' }}>
          <Loader2 className="h-5 w-5 animate-spin" /> {t('Loading problem reports…')}
        </div>
      ) : !error && data && data.reports.length === 0 ? (
        <div className="flex flex-col items-center rounded-xl border py-10 text-center" style={{ borderColor: 'var(--border-color)', color: 'var(--text-muted)' }}>
          <ClipboardList className="mb-3 h-10 w-10" />
          <p className="font-medium">{t('No problem reports match these filters')}</p>
        </div>
      ) : data && data.reports.length > 0 ? (
        <div className="space-y-2">
          {data.reports.map(report => (
            <button
              key={report.id}
              type="button"
              onClick={() => void openReport(report)}
              className="w-full rounded-xl border p-3 text-left transition-colors hover:opacity-80"
              style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}
            >
              <span className="flex items-start justify-between gap-3">
                <span className="min-w-0">
                  <span className="block font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>{report.reportId}</span>
                  <span className="mt-0.5 block break-words font-medium" style={{ color: 'var(--text-primary)' }}>{report.title}</span>
                  <span className="mt-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>
                    {t(categoryLabel(report.category))} · @{report.reporterUsername}
                  </span>
                  <span className="mt-1 block text-xs" style={{ color: 'var(--text-muted)' }}>
                    {formatDateTime(report.createdAt)}
                    {report.assignedTo ? ` · ${t('Assigned to')} ${report.assignedTo}` : ''}
                  </span>
                </span>
                <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${statusColors[report.status] || statusColors.pending}`}>
                  {t(statusLabel(report.status))}
                </span>
              </span>
            </button>
          ))}
          {data.total > data.pageSize && (
            <div className="flex items-center justify-between text-sm" style={{ color: 'var(--text-secondary)' }}>
              <span>{t('Page')} {page + 1} · {data.total} {t('reports')}</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  aria-label={t('Previous page')}
                  disabled={page === 0 || loading}
                  onClick={() => setPage(value => Math.max(0, value - 1))}
                  className="rounded-lg border p-2 disabled:opacity-40"
                  style={{ borderColor: 'var(--border-color)' }}
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label={t('Next page')}
                  disabled={(page + 1) * data.pageSize >= data.total || loading}
                  onClick={() => setPage(value => value + 1)}
                  className="rounded-lg border p-2 disabled:opacity-40"
                  style={{ borderColor: 'var(--border-color)' }}
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

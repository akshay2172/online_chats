import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, LifeBuoy, Loader2, RefreshCw, X } from 'lucide-react';
import { useLanguageRegion } from '../pages/_app';
import { problemReportRequest } from '../utils/problem-report-api';
import ProblemAttachment from './ProblemAttachment';
import {
  PROBLEM_STATUSES,
  categoryLabel,
  statusLabel,
  PROBLEM_STATUS_LABELS,
} from '../utils/problem-reports';

interface ReportSummary {
  id: string;
  reportId: string;
  title: string;
  category: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
  publicResponse?: string;
}

interface ReportDetail extends ReportSummary {
  description: string;
  stepsToReproduce?: string;
  expectedBehaviour?: string;
  actualBehaviour?: string;
  attachments: Array<{ fileId: string; filename: string; mimetype: string; size: number; url: string }>;
  publicResponses?: Array<{ message: string; author: string; createdAt: string }>;
  duplicateOf?: string;
}

const statusColors: Record<string, string> = {
  pending: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300',
  under_review: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300',
  in_progress: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300',
  resolved: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300',
  rejected: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300',
  duplicate: 'bg-gray-200 text-gray-800 dark:bg-gray-700 dark:text-gray-200',
};

export default function MyProblemReportsPanel() {
  const { t, formatDateTime } = useLanguageRegion();
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{ reports: ReportSummary[]; total: number; page: number; pageSize: number } | null>(null);
  const [selected, setSelected] = useState<ReportDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ page: String(page) });
      if (filter !== 'all') params.set('status', filter);
      const result = await problemReportRequest(`/mine?${params.toString()}`);
      setData(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not load your problem reports.'));
    } finally {
      setLoading(false);
    }
  }, [filter, page, t]);

  useEffect(() => { void load(); }, [load]);

  const openReport = async (summary: ReportSummary) => {
    setDetailLoading(true);
    setError('');
    setSelected({ ...summary, description: '', attachments: [] });
    try {
      const detail = await problemReportRequest(`/mine/${encodeURIComponent(summary.id)}`);
      setSelected(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not load the report details.'));
      setSelected(null);
    } finally {
      setDetailLoading(false);
    }
  };

  if (selected) {
    return (
      <section className="space-y-4 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => { setSelected(null); setError(''); }}
            className="flex items-center gap-1 text-sm font-medium"
            style={{ color: 'var(--accent-color)' }}
          >
            <ArrowLeft className="h-4 w-4" /> {t('Back to my reports')}
          </button>
          <button
            type="button"
            onClick={() => void openReport(selected)}
            aria-label={t('Refresh report status')}
            className="rounded-lg p-2"
            style={{ color: 'var(--text-secondary)' }}
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>

        {error && (
          <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300">
            {error}
          </div>
        )}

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
                {t(categoryLabel(selected.category))}
              </p>
              <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                {t(statusLabel(selected.status))}: {t({
                  pending: 'Report successfully submitted',
                  under_review: 'Support team is investigating',
                  in_progress: 'Work is being done',
                  resolved: 'The issue has been fixed',
                  rejected: 'The report was reviewed but will not be addressed',
                  duplicate: 'The issue was already reported',
                }[selected.status] || '')}
              </p>
              <div className="mt-3 grid gap-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                <span>{t('Submitted')}: {formatDateTime(selected.createdAt)}</span>
                <span>{t('Last updated')}: {formatDateTime(selected.updatedAt)}</span>
                {selected.resolvedAt && <span>{t('Closed')}: {formatDateTime(selected.resolvedAt)}</span>}
                {selected.duplicateOf && <span>{t('Duplicate of')}: <span className="font-mono">{selected.duplicateOf}</span></span>}
              </div>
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

            <div className="rounded-xl border p-3" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-primary)' }}>
              <h4 className="mb-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Support response')}</h4>
              {selected.publicResponses && selected.publicResponses.length > 0 ? (
                <ul className="space-y-3">
                  {selected.publicResponses.map((response, index) => (
                    <li key={`${response.createdAt}-${index}`} className="rounded-lg p-2.5" style={{ backgroundColor: 'var(--bg-secondary)' }}>
                      <p className="whitespace-pre-wrap break-words text-sm" style={{ color: 'var(--text-secondary)' }}>{response.message}</p>
                      <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                        {response.author} · {formatDateTime(response.createdAt)}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{t('No public response yet.')}</p>
              )}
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
          <button type="button" aria-label={t('Dismiss error')} onClick={() => setError('')}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <div className="flex flex-wrap gap-2" aria-label={t('Filter problem reports')}>
        <button
          type="button"
          onClick={() => { setFilter('all'); setPage(0); }}
          aria-pressed={filter === 'all'}
          className="rounded-full border px-3 py-1.5 text-xs font-medium"
          style={{
            borderColor: filter === 'all' ? 'var(--accent-color)' : 'var(--border-color)',
            backgroundColor: filter === 'all' ? 'var(--accent-color)' : 'var(--bg-secondary)',
            color: filter === 'all' ? '#fff' : 'var(--text-primary)',
          }}
        >
          {t('All')}
        </button>
        {PROBLEM_STATUSES.map(status => (
          <button
            key={status}
            type="button"
            onClick={() => { setFilter(status); setPage(0); }}
            aria-pressed={filter === status}
            className="rounded-full border px-3 py-1.5 text-xs font-medium"
            style={{
              borderColor: filter === status ? 'var(--accent-color)' : 'var(--border-color)',
              backgroundColor: filter === status ? 'var(--accent-color)' : 'var(--bg-secondary)',
              color: filter === status ? '#fff' : 'var(--text-primary)',
            }}
          >
            {t(PROBLEM_STATUS_LABELS[status])}
          </button>
        ))}
        <button
          type="button"
          onClick={() => void load()}
          aria-label={t('Refresh problem reports')}
          className="ml-auto rounded-lg p-2"
          style={{ color: 'var(--text-secondary)' }}
        >
          <RefreshCw className="h-4 w-4" />
        </button>
      </div>

      {loading ? (
        <div role="status" className="flex items-center justify-center gap-2 py-10 text-sm" style={{ color: 'var(--text-muted)' }}>
          <Loader2 className="h-5 w-5 animate-spin" /> {t('Loading problem reports…')}
        </div>
      ) : !error && data && data.reports.length === 0 ? (
        <div className="flex flex-col items-center rounded-xl border py-10 text-center" style={{ borderColor: 'var(--border-color)', color: 'var(--text-muted)' }}>
          <LifeBuoy className="mb-3 h-10 w-10" />
          <p className="font-medium">{t('No problem reports here')}</p>
          <p className="mt-1 text-sm">{t('Problem reports you submit will appear here.')}</p>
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
                  <span className="mt-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>{t(categoryLabel(report.category))}</span>
                  <span className="mt-1 block text-xs" style={{ color: 'var(--text-muted)' }}>
                    {t('Submitted')} {formatDateTime(report.createdAt)} · {t('Updated')} {formatDateTime(report.updatedAt)}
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

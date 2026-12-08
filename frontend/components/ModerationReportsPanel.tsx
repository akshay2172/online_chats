import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Loader2, RefreshCw, Shield, User } from 'lucide-react';
import { useLanguageRegion } from '../pages/_app';

type ReportStatus = 'pending' | 'under_review' | 'resolved' | 'dismissed';
type ReportAction = 'warn' | 'suspend' | 'ban' | 'dismiss';

interface ReportRecord {
    _id: string;
    reporterUsername: string;
    reportedUsername: string;
    reporterUserId?: { username: string; displayName?: string; avatar?: string };
    reportedUserId?: {
        username: string;
        displayName?: string;
        avatar?: string;
        bio?: string;
        globalRole?: string;
        isPlatformBanned?: boolean;
        platformSuspendedUntil?: string;
        createdAt?: string;
    };
    reason: string;
    details?: string;
    status: ReportStatus;
    assignedModerator?: string;
    resolutionAction?: ReportAction;
    resolutionNote?: string;
    createdAt?: string;
}

interface ReportDetail {
    report: ReportRecord;
    previousReports: ReportRecord[];
    previousReportsCount?: number;
    moderationHistory: Array<{ action: string; moderator: string; reason?: string; createdAt?: string }>;
}

const REASONS: Record<string, string> = {
    impersonation: 'Fake account or impersonation',
    offensive_content: 'Offensive profile content',
    harassment: 'Harassment',
    scam: 'Scam or fraud',
    spam: 'Spam',
    inappropriate_profile: 'Inappropriate profile',
    other: 'Other',
};

function apiUrl() {
    return (
        process.env.NEXT_PUBLIC_API_URL ||
        process.env.NEXT_PUBLIC_SOCKET_URL ||
        'http://localhost:3001'
    ).replace(/\/+$/, '');
}

async function request(path: string, init?: RequestInit) {
    const token = localStorage.getItem('accessToken');
    const response = await fetch(`${apiUrl()}/api/reports${path}`, {
        ...init,
        credentials: 'include',
        headers: {
            ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...init?.headers,
        },
        cache: 'no-store',
    });
    const data = await response.json();
    if (!response.ok) {
        const message = Array.isArray(data.message) ? data.message.join(', ') : data.message;
        throw new Error(message || 'The moderation request failed.');
    }
    return data;
}

export default function ModerationReportsPanel() {
    const { t } = useLanguageRegion();
    const [status, setStatus] = useState<ReportStatus>('pending');
    const [reports, setReports] = useState<ReportRecord[]>([]);
    const [selected, setSelected] = useState<ReportDetail | null>(null);
    const [loading, setLoading] = useState(true);
    const [actionBusy, setActionBusy] = useState(false);
    const [durationDays, setDurationDays] = useState(7);
    const [note, setNote] = useState('');
    const [notifyReporter, setNotifyReporter] = useState(true);
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');

    const loadReports = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const data = await request(`?status=${status}`);
            setReports(data);
        } catch (loadError) {
            setError(loadError instanceof Error ? loadError.message : 'Could not load reports.');
        } finally {
            setLoading(false);
        }
    }, [status]);

    useEffect(() => {
        void loadReports();
    }, [loadReports]);

    const openReport = async (reportId: string) => {
        setError('');
        setMessage('');
        try {
            const detail = await request(`/${encodeURIComponent(reportId)}`);
            setSelected(detail);
            setNote(detail.report.resolutionNote || '');
        } catch (loadError) {
            setError(loadError instanceof Error ? loadError.message : 'Could not load report details.');
        }
    };

    const markUnderReview = async () => {
        if (!selected) return;
        setActionBusy(true);
        setError('');
        try {
            await request(`/${encodeURIComponent(selected.report._id)}/review`, { method: 'PATCH' });
            await openReport(selected.report._id);
            await loadReports();
            setMessage(t('Report marked as under review.'));
        } catch (actionError) {
            setError(actionError instanceof Error ? actionError.message : 'Could not update report.');
        } finally {
            setActionBusy(false);
        }
    };

    const resolve = async (action: ReportAction) => {
        if (!selected) return;
        if (action === 'ban' && !window.confirm(t('Permanently ban this account?'))) return;
        setActionBusy(true);
        setError('');
        setMessage('');
        try {
            await request(`/${encodeURIComponent(selected.report._id)}/resolve`, {
                method: 'PATCH',
                body: JSON.stringify({
                    action,
                    ...(action === 'suspend' ? { durationDays } : {}),
                    note,
                    notifyReporter,
                }),
            });
            setSelected(null);
            await loadReports();
            setMessage(t('Report resolved.'));
        } catch (actionError) {
            setError(actionError instanceof Error ? actionError.message : 'Could not resolve report.');
        } finally {
            setActionBusy(false);
        }
    };

    return (
        <div className="space-y-4">
            <div className="flex items-center gap-2">
                <label htmlFor="report-status" className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                    {t('Queue')}
                </label>
                <select
                    id="report-status"
                    value={status}
                    onChange={event => { setStatus(event.target.value as ReportStatus); setSelected(null); }}
                    className="min-w-0 flex-1 rounded-lg border p-2 text-sm"
                    style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                >
                    {(['pending', 'under_review', 'resolved', 'dismissed'] as ReportStatus[]).map(value => (
                        <option key={value} value={value}>{t(value.replace('_', ' '))}</option>
                    ))}
                </select>
                <button type="button" onClick={() => void loadReports()} aria-label={t('Refresh')} className="rounded-lg border p-2" style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}>
                    <RefreshCw className="h-4 w-4" />
                </button>
            </div>

            {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300">{error}</p>}
            {message && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700 dark:bg-green-950/30 dark:text-green-300">{message}</p>}

            <div className="grid gap-4 xl:grid-cols-[minmax(230px,0.8fr)_minmax(0,1.2fr)]">
                <div className="space-y-2">
                    {loading ? (
                        <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin" /></div>
                    ) : reports.length === 0 ? (
                        <p className="py-8 text-center text-sm" style={{ color: 'var(--text-muted)' }}>{t('No reports in this queue.')}</p>
                    ) : reports.map(report => (
                        <button
                            key={report._id}
                            type="button"
                            onClick={() => void openReport(report._id)}
                            className="w-full rounded-lg border p-3 text-left transition hover:opacity-80"
                            style={{
                                borderColor: selected?.report._id === report._id ? 'var(--accent-color)' : 'var(--border-color)',
                                backgroundColor: 'var(--bg-primary)',
                            }}
                        >
                            <span className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" />
                                {report.reportedUserId?.displayName || report.reportedUsername}
                            </span>
                            <span className="mt-1 block text-xs" style={{ color: 'var(--text-muted)' }}>
                                {t(REASONS[report.reason] || report.reason)} · {t('by')} @{report.reporterUsername}
                            </span>
                        </button>
                    ))}
                </div>

                {selected && (
                    <div className="space-y-4 rounded-xl border p-4" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
                        <section>
                            <div className="flex items-center gap-3">
                                {selected.report.reportedUserId?.avatar ? (
                                    <img src={selected.report.reportedUserId.avatar} alt="" className="h-12 w-12 rounded-full object-cover" />
                                ) : (
                                    <span className="flex h-12 w-12 items-center justify-center rounded-full bg-indigo-600 text-lg font-bold text-white">
                                        {(selected.report.reportedUsername || '?').charAt(0).toUpperCase()}
                                    </span>
                                )}
                                <div className="min-w-0">
                                    <h3 className="truncate font-semibold" style={{ color: 'var(--text-primary)' }}>
                                        {selected.report.reportedUserId?.displayName || selected.report.reportedUsername}
                                    </h3>
                                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>@{selected.report.reportedUsername}</p>
                                </div>
                            </div>
                            {selected.report.reportedUserId?.bio && (
                                <p className="mt-3 whitespace-pre-wrap text-sm" style={{ color: 'var(--text-primary)' }}>{selected.report.reportedUserId.bio}</p>
                            )}
                            <p className="mt-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                                {t('Role')}: {selected.report.reportedUserId?.globalRole || 'user'}
                                {selected.report.reportedUserId?.isPlatformBanned ? ` · ${t('Platform banned')}` : ''}
                                {selected.report.reportedUserId?.platformSuspendedUntil ? ` · ${t('Suspended until')} ${new Date(selected.report.reportedUserId.platformSuspendedUntil).toLocaleString()}` : ''}
                            </p>
                        </section>

                        <section className="space-y-1 rounded-lg border p-3" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-primary)' }}>
                            <p className="text-xs font-semibold uppercase" style={{ color: 'var(--text-muted)' }}>{t('Report details')}</p>
                            <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{t(REASONS[selected.report.reason] || selected.report.reason)}</p>
                            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{t('Reported by')} @{selected.report.reporterUsername}</p>
                            {selected.report.details && <p className="whitespace-pre-wrap text-sm" style={{ color: 'var(--text-primary)' }}>{selected.report.details}</p>}
                            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{t('Status')}: {t(selected.report.status.replace('_', ' '))}</p>
                        </section>

                        <section>
                            <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                                <User className="h-4 w-4" /> {t('Previous reports')} ({selected.previousReportsCount ?? selected.previousReports.length})
                            </h4>
                            {selected.previousReports.length === 0 ? (
                                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{t('No previous reports.')}</p>
                            ) : selected.previousReports.map(previous => (
                                <p key={previous._id} className="border-t py-1.5 text-xs" style={{ borderColor: 'var(--border-color)', color: 'var(--text-muted)' }}>
                                    {t(REASONS[previous.reason] || previous.reason)} · {t(previous.status.replace('_', ' '))}
                                </p>
                            ))}
                        </section>

                        <section>
                            <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                                <Shield className="h-4 w-4" /> {t('Moderation history')}
                            </h4>
                            {selected.moderationHistory.length === 0 ? (
                                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{t('No moderation history.')}</p>
                            ) : selected.moderationHistory.map((entry, index) => (
                                <p key={`${entry.action}-${index}`} className="border-t py-1.5 text-xs" style={{ borderColor: 'var(--border-color)', color: 'var(--text-muted)' }}>
                                    {entry.action} · @{entry.moderator}{entry.reason ? ` · ${entry.reason}` : ''}
                                </p>
                            ))}
                        </section>

                        {selected.report.status !== 'resolved' && selected.report.status !== 'dismissed' && (
                            <section className="space-y-3 border-t pt-3" style={{ borderColor: 'var(--border-color)' }}>
                                <label className="block text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                                    {t('Moderator note')}
                                    <textarea
                                        value={note}
                                        onChange={event => setNote(event.target.value)}
                                        maxLength={1000}
                                        rows={2}
                                        className="mt-1 w-full resize-y rounded-lg border p-2 text-sm"
                                        style={{ backgroundColor: 'var(--bg-primary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                                    />
                                </label>
                                <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-primary)' }}>
                                    <input type="checkbox" checked={notifyReporter} onChange={event => setNotifyReporter(event.target.checked)} />
                                    {t('Notify the reporting user when resolved')}
                                </label>
                                <div className="flex flex-wrap gap-2">
                                    {selected.report.status !== 'under_review' && (
                                        <button type="button" disabled={actionBusy} onClick={() => void markUnderReview()} className="rounded-lg border px-3 py-2 text-xs font-semibold disabled:opacity-50" style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}>
                                            {t('Mark under review')}
                                        </button>
                                    )}
                                    <button type="button" disabled={actionBusy} onClick={() => void resolve('dismiss')} className="rounded-lg border px-3 py-2 text-xs font-semibold disabled:opacity-50" style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}>
                                        {t('Dismiss')}
                                    </button>
                                    <button type="button" disabled={actionBusy} onClick={() => void resolve('warn')} className="rounded-lg bg-amber-500 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
                                        {t('Issue warning')}
                                    </button>
                                    <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-primary)' }}>
                                        <select value={durationDays} onChange={event => setDurationDays(Number(event.target.value))} className="rounded-lg border p-2" style={{ backgroundColor: 'var(--bg-primary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}>
                                            <option value={1}>1 {t('day')}</option>
                                            <option value={7}>7 {t('days')}</option>
                                            <option value={30}>30 {t('days')}</option>
                                        </select>
                                        <button type="button" disabled={actionBusy} onClick={() => void resolve('suspend')} className="rounded-lg bg-orange-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
                                            {t('Suspend')}
                                        </button>
                                    </label>
                                    <button type="button" disabled={actionBusy} onClick={() => void resolve('ban')} className="rounded-lg bg-red-700 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">
                                        {t('Permanently ban')}
                                    </button>
                                </div>
                            </section>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}

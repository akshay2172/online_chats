import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Ban, ChevronLeft, ChevronRight, Clock, EyeOff, Loader2, RefreshCw, Search, Shield, Unlock, User } from 'lucide-react';
import { useLanguageRegion } from '../pages/_app';
import { banScope, bannedUserUnbanPath, isGuestPlatformBan } from '../utils/moderation-bans';

type ReportStatus = 'pending' | 'under_review' | 'resolved' | 'dismissed' | 'withdrawn';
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
    resolvedBy?: string;
    resolvedAt?: string;
    createdAt?: string;
    additionalEvidence?: Array<{ reason: string; details?: string; submittedAt?: string }>;
    duplicateSubmissions?: number;
    reportKind?: 'profile' | 'message';
    messageId?: string;
    conversationType?: 'room' | 'dm';
    conversationId?: string;
    roomName?: string;
    messagePreview?: string;
    messageType?: string;
}

interface ReportDetail {
    report: ReportRecord;
    previousReports: ReportRecord[];
    previousReportsCount?: number;
}

interface PlatformUserRecord {
    _id: string;
    username: string;
    displayName?: string;
    avatar?: string;
    globalRole?: string;
    createdAt?: string;
    platformSuspendedUntil?: string;
    ban?: { moderator?: string; reason?: string; createdAt?: string; expiresAt?: string; banType?: string } | null;
    suspension?: { moderator?: string; reason?: string; createdAt?: string } | null;
    recordKind?: 'platform' | 'room';
    targetType?: 'user' | 'guest';
    targetId?: string;
    roomName?: string;
    roomBanId?: string;
}

const USER_PAGE_SIZE = 25;

const REASONS: Record<string, string> = {
    impersonation: 'Fake account or impersonation',
    offensive_content: 'Offensive profile content',
    harassment: 'Harassment or bullying',
    hate_speech: 'Hate speech',
    threats: 'Threats or violence',
    sexual_content: 'Sexual or inappropriate content',
    scam: 'Scam or malicious links',
    spam: 'Spam or unwanted content',
    inappropriate_profile: 'Inappropriate profile',
    other: 'Other',
};

const ACTION_LABELS: Record<string, string> = {
    warn: 'Warning',
    suspend: 'Suspension',
    ban: 'Permanent ban',
    dismiss: 'Dismissed',
    platform_warning: 'Warning',
    platform_suspended: 'Suspension',
    platform_banned: 'Permanent ban',
    report_dismissed: 'Report dismissed',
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

export default function ModerationReportsPanel({ roomName }: { roomName?: string }) {
    const { t, formatDate, formatDateTime } = useLanguageRegion();
    const [section, setSection] = useState<'reports' | 'suspended-users' | 'banned-users'>('reports');
    const [status, setStatus] = useState<ReportStatus>('pending');
    const [reports, setReports] = useState<ReportRecord[]>([]);
    const [bannedUsers, setBannedUsers] = useState<PlatformUserRecord[]>([]);
    const [bannedUsersTotal, setBannedUsersTotal] = useState(0);
    const [bannedUsersPage, setBannedUsersPage] = useState(0);
    const [bannedUsersLoading, setBannedUsersLoading] = useState(false);
    const [suspendedUsers, setSuspendedUsers] = useState<PlatformUserRecord[]>([]);
    const [suspendedUsersTotal, setSuspendedUsersTotal] = useState(0);
    const [suspendedUsersPage, setSuspendedUsersPage] = useState(0);
    const [suspendedUsersLoading, setSuspendedUsersLoading] = useState(false);
    const suspendedUsersRequestId = useRef(0);
    const bannedUsersRequestId = useRef(0);
    const [selected, setSelected] = useState<ReportDetail | null>(null);
    const [loading, setLoading] = useState(true);
    const [detailLoading, setDetailLoading] = useState(false);
    const [actionBusy, setActionBusy] = useState(false);
    const [durationDays, setDurationDays] = useState(7);
    const [note, setNote] = useState('');
    const [notifyReporter, setNotifyReporter] = useState(true);
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');
    const [searchQuery, setSearchQuery] = useState('');
    const [liftingUsername, setLiftingUsername] = useState('');
    const [hidingPreviousId, setHidingPreviousId] = useState('');
    const scopedPath = useCallback((path: string) => {
        if (!roomName) return path;
        return `${path}${path.includes('?') ? '&' : '?'}room=${encodeURIComponent(roomName)}`;
    }, [roomName]);

    const loadReports = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const data = await request(scopedPath(`?status=${status}`));
            setReports(data);
        } catch (loadError) {
            setError(loadError instanceof Error ? loadError.message : 'Could not load reports.');
        } finally {
            setLoading(false);
        }
    }, [status, scopedPath]);

    useEffect(() => {
        if (section === 'reports' && !selected) void loadReports();
    }, [loadReports, section, selected]);

    const loadBannedUsers = useCallback(async () => {
        const requestId = ++bannedUsersRequestId.current;
        setBannedUsersLoading(true);
        setError('');
        const params = new URLSearchParams({ page: String(bannedUsersPage) });
        if (searchQuery.trim()) params.set('search', searchQuery.trim());
        try {
            const data = await request(scopedPath(`/banned-users?${params.toString()}`));
            if (requestId !== bannedUsersRequestId.current) return;
            setBannedUsers(data.users);
            setBannedUsersTotal(data.total);
        } catch (loadError) {
            if (requestId === bannedUsersRequestId.current) {
                setError(loadError instanceof Error ? loadError.message : 'Could not load banned users.');
            }
        } finally {
            if (requestId === bannedUsersRequestId.current) setBannedUsersLoading(false);
        }
    }, [bannedUsersPage, scopedPath, searchQuery]);

    const loadSuspendedUsers = useCallback(async () => {
        const requestId = ++suspendedUsersRequestId.current;
        setSuspendedUsersLoading(true);
        setError('');
        const params = new URLSearchParams({ page: String(suspendedUsersPage) });
        if (searchQuery.trim()) params.set('search', searchQuery.trim());
        try {
            const data = await request(scopedPath(`/suspended-users?${params.toString()}`));
            if (requestId !== suspendedUsersRequestId.current) return;
            setSuspendedUsers(data.users);
            setSuspendedUsersTotal(data.total);
        } catch (loadError) {
            if (requestId === suspendedUsersRequestId.current) {
                setError(loadError instanceof Error ? loadError.message : 'Could not load suspended users.');
            }
        } finally {
            if (requestId === suspendedUsersRequestId.current) setSuspendedUsersLoading(false);
        }
    }, [suspendedUsersPage, scopedPath, searchQuery]);

    useEffect(() => {
        if (section !== 'suspended-users') return;
        const timer = setTimeout(() => void loadSuspendedUsers(), 250);
        return () => clearTimeout(timer);
    }, [loadSuspendedUsers, section]);

    useEffect(() => {
        if (section !== 'banned-users') return;
        const timer = setTimeout(() => void loadBannedUsers(), 250);
        return () => clearTimeout(timer);
    }, [loadBannedUsers, section]);

    const openReport = async (reportId: string) => {
        setError('');
        setMessage('');
        setSelected(null);
        setDetailLoading(true);
        try {
            const detail = await request(scopedPath(`/${encodeURIComponent(reportId)}`));
            setSelected(detail);
            setNote(detail.report.resolutionNote || '');
            setNotifyReporter(true);
            setDurationDays(7);
        } catch (loadError) {
            setError(loadError instanceof Error ? loadError.message : 'Could not load report details.');
        } finally {
            setDetailLoading(false);
        }
    };

    const closeReport = () => {
        setSelected(null);
        setError('');
        setMessage('');
        setNote('');
    };

    const markUnderReview = async () => {
        if (!selected) return;
        setActionBusy(true);
        setError('');
        try {
            await request(scopedPath(`/${encodeURIComponent(selected.report._id)}/review`), { method: 'PATCH' });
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
        if (!selected || actionBusy) return;
        const { reportedUsername, reason } = selected.report;
        const consequence = {
            ban: 'Permanently ban this account across the platform',
            suspend: `Suspend this account across the platform for ${durationDays} ${durationDays === 1 ? 'day' : 'days'}`,
            warn: 'Send this account a warning and resolve the report',
            dismiss: 'Dismiss this report without penalizing this account',
        }[action];
        if (!window.confirm(`${t(consequence)}?\n@${reportedUsername} · ${t(REASONS[reason] || reason)}${note.trim() ? '\n' + note.trim() : ''}`)) return;
        setActionBusy(true);
        setError('');
        setMessage('');
        try {
            await request(scopedPath(`/${encodeURIComponent(selected.report._id)}/resolve`), {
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

    const liftBlock = async (user: PlatformUserRecord) => {
        const isBanned = section === 'banned-users';
        const scope = isBanned ? banScope(user) : 'platform';
        const confirmed = window.confirm(
            isBanned
                ? scope === 'room'
                    ? t(`Lift the room ban on @${user.username} from ${user.roomName}?`)
                    : t(`Lift the platform ban on @${user.username}?`)
                : t(`End the suspension of @${user.username} now?`),
        );
        if (!confirmed) return;
        setLiftingUsername(user.username);
        setError('');
        setMessage('');
        try {
            await request(
                isBanned && scope === 'room'
                    ? `/room-bans/${encodeURIComponent(user.roomName || '')}/${encodeURIComponent(user.username)}/unban`
                    : scopedPath(bannedUserUnbanPath(user, isBanned)),
                { method: 'PATCH', body: JSON.stringify({}) },
            );
            setMessage(
                isBanned
                    ? scope === 'room'
                        ? t(`@${user.username} is no longer banned from ${user.roomName}.`)
                        : t(`@${user.username} is no longer banned.`)
                    : t(`The suspension of @${user.username} ended.`),
            );
            if (isBanned) {
                setBannedUsers(current => current.filter(item => item._id !== user._id));
                setBannedUsersTotal(current => Math.max(0, current - 1));
                await loadBannedUsers();
            } else {
                await loadSuspendedUsers();
            }
        } catch (actionError) {
            setError(actionError instanceof Error ? actionError.message : 'Could not lift the block.');
        } finally {
            setLiftingUsername('');
        }
    };

    const hidePreviousReport = async (previousReport: ReportRecord) => {
        if (!selected) return;
        setHidingPreviousId(previousReport._id);
        setError('');
        try {
            await request(scopedPath(`/${encodeURIComponent(selected.report._id)}/previous-reports/${encodeURIComponent(previousReport._id)}/hide`), { method: 'PATCH' });
            setSelected(current => current ? {
                ...current,
                previousReports: current.previousReports.filter(report => report._id !== previousReport._id),
                previousReportsCount: Math.max(0, (current.previousReportsCount ?? current.previousReports.length) - 1),
            } : current);
            setMessage(t('Previous report hidden from your history.'));
        } catch (hideError) {
            setError(hideError instanceof Error ? hideError.message : 'Could not hide previous report.');
        } finally { setHidingPreviousId(''); }
    };

    const filteredReports = reports.filter(report => {
        const query = searchQuery.trim().toLowerCase();
        if (!query) return true;
        return [
            report.reportedUsername,
            report.reportedUserId?.displayName,
            report.reporterUsername,
            REASONS[report.reason] || report.reason,
            report.details,
        ].some(value => value?.toLowerCase().includes(query));
    });
    const refreshCurrentView = () => {
        if (section === 'reports') void loadReports();
        else if (section === 'suspended-users') void loadSuspendedUsers();
        else void loadBannedUsers();
    };
    const currentViewLoading =
        section === 'reports' ? loading : section === 'suspended-users' ? suspendedUsersLoading : bannedUsersLoading;
    const canAct = !!selected && selected.report.status !== 'resolved' && selected.report.status !== 'dismissed' && selected.report.status !== 'withdrawn';

    return (
        <div className="space-y-4">
            <div role="tablist" aria-label={t('Moderation sections')} className="grid grid-cols-3 gap-1 rounded-xl border p-1" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
                <button type="button" role="tab" aria-selected={section === 'reports'} aria-pressed={section === 'reports'} onClick={() => { setSection('reports'); setSearchQuery(''); setSelected(null); }} className="flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold" style={{ backgroundColor: section === 'reports' ? 'var(--bg-primary)' : 'transparent', color: 'var(--text-primary)' }} title={t('Reports')}>
                    <Shield className="h-4 w-4 shrink-0" /> <span className="truncate">{t('Reports')}</span>
                </button>
                <button type="button" role="tab" aria-selected={section === 'suspended-users'} aria-pressed={section === 'suspended-users'} onClick={() => { setSection('suspended-users'); setSuspendedUsersPage(0); setSearchQuery(''); setSelected(null); }} className="flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold" style={{ backgroundColor: section === 'suspended-users' ? 'var(--bg-primary)' : 'transparent', color: 'var(--text-primary)' }} title={t('Suspended users')}>
                    <Clock className="h-4 w-4 shrink-0 text-orange-600" /> <span className="truncate">{t('Suspended')}</span>
                </button>
                <button type="button" role="tab" aria-selected={section === 'banned-users'} aria-pressed={section === 'banned-users'} onClick={() => { setSection('banned-users'); setBannedUsersPage(0); setSearchQuery(''); setSelected(null); }} className="flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold" style={{ backgroundColor: section === 'banned-users' ? 'var(--bg-primary)' : 'transparent', color: 'var(--text-primary)' }} title={t('Banned users')}>
                    <Ban className="h-4 w-4 shrink-0 text-red-600" /> <span className="truncate">{t('Banned')}</span>
                </button>
            </div>

            <div className="flex items-center gap-2">
                {section === 'reports' ? (
                    <>
                        <label htmlFor="report-status" className="shrink-0 text-sm font-medium" style={{ color: 'var(--text-primary)' }}>{t('Queue')}</label>
                        <select
                            id="report-status"
                            value={status}
                            onChange={event => { setStatus(event.target.value as ReportStatus); setSelected(null); }}
                            className="min-w-0 flex-1 rounded-lg border p-2 text-sm"
                            style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                        >
                            {(['pending', 'under_review', 'resolved', 'dismissed', 'withdrawn'] as ReportStatus[]).map(value => (
                                <option key={value} value={value}>{t(value.replace('_', ' '))}</option>
                            ))}
                        </select>
                    </>
                ) : section === 'banned-users' ? (
                    <p className="min-w-0 flex-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
                        {bannedUsersTotal} {bannedUsersTotal === 1 ? t('banned user') : t('banned users')}
                    </p>
                ) : (
                    <p className="min-w-0 flex-1 text-sm" style={{ color: 'var(--text-secondary)' }}>
                        {suspendedUsersTotal} {suspendedUsersTotal === 1 ? t('suspended user') : t('suspended users')}
                    </p>
                )}
                <button type="button" disabled={currentViewLoading} onClick={refreshCurrentView} aria-label={t('Refresh')} title={t('Refresh')} className="shrink-0 rounded-lg border p-2 disabled:opacity-50" style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}>
                    <RefreshCw className={`h-4 w-4 ${currentViewLoading ? 'animate-spin' : ''}`} />
                </button>
            </div>

            {!selected && (
                <label className="relative block">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
                    <span className="sr-only">{section === 'reports' ? t('Search reports') : section === 'suspended-users' ? t('Search suspended users') : t('Search banned users')}</span>
                    <input
                        type="search"
                        value={searchQuery}
                        onChange={event => {
                            setSearchQuery(event.target.value);
                            if (section === 'banned-users') setBannedUsersPage(0);
                            if (section === 'suspended-users') setSuspendedUsersPage(0);
                        }}
                        placeholder={section === 'reports' ? t('Search username, reporter, or reason') : section === 'suspended-users' ? t('Search suspended users by username') : t('Search banned users by username')}
                        className="w-full rounded-lg border py-2 pl-9 pr-3 text-sm"
                        style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                    />
                </label>
            )}

            {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300">{error}</p>}
            {message && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700 dark:bg-green-950/30 dark:text-green-300">{message}</p>}

            {section === 'reports' ? (
                <div className="space-y-3">
                    {!selected && (
                    <div className="max-h-[50vh] space-y-2 overflow-y-auto pr-1">
                        {loading ? (
                            <div role="status" className="flex items-center justify-center gap-2 py-8 text-sm" style={{ color: 'var(--text-muted)' }}><Loader2 className="h-5 w-5 animate-spin" />{t('Loading reports…')}</div>
                        ) : filteredReports.length === 0 ? (
                            <p className="py-8 text-center text-sm" style={{ color: 'var(--text-muted)' }}>{reports.length ? t('No reports match your search.') : t('No reports in this queue.')}</p>
                        ) : filteredReports.map(report => (
                            <button
                                key={report._id}
                                type="button"
                                onClick={() => void openReport(report._id)}
                                className="block w-full rounded-xl border p-3 text-left transition hover:brightness-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                                style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-primary)', outlineColor: 'var(--accent-color)' }}
                            >
                                <span className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                                    <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" />
                                    <span className="min-w-0 flex-1 truncate">{report.reportedUserId?.displayName || report.reportedUsername}</span>
                                    <ChevronRight className="h-4 w-4 shrink-0" style={{ color: 'var(--text-muted)' }} />
                                </span>
                                <span className="mt-1 block truncate text-xs" style={{ color: 'var(--text-muted)' }}>
                                    {t(REASONS[report.reason] || report.reason)}
                                </span>
                                <span className="mt-1 block truncate text-xs" style={{ color: 'var(--text-muted)' }}>
                                    @{report.reportedUsername} · {t('Reported by')} @{report.reporterUsername}
                                </span>
                                <span className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                                    <span className="rounded-full px-2 py-0.5" style={{ backgroundColor: 'var(--bg-tertiary)' }}>{t(report.status.replace('_', ' '))}</span>
                                    {report.createdAt && <time dateTime={report.createdAt}>{formatDateTime(report.createdAt)}</time>}
                                </span>
                            </button>
                        ))}
                    </div>
                    )}

                    {detailLoading && !selected && <div role="status" className="flex items-center justify-center gap-2 rounded-xl border p-8 text-sm" style={{ borderColor: 'var(--border-color)', color: 'var(--text-muted)' }}><Loader2 className="h-5 w-5 animate-spin" />{t('Loading report details…')}</div>}

                    {selected && (
                        <div className="space-y-4 rounded-xl border p-4" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
                            <button
                                type="button"
                                onClick={closeReport}
                                className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-xs font-semibold"
                                style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                            >
                                <ChevronLeft className="h-4 w-4" /> {t('Back to reports')}
                            </button>

                            <section>
                                <div className="flex items-center gap-3">
                                    {selected.report.reportedUserId?.avatar ? (
                                        <img src={selected.report.reportedUserId.avatar} alt="" className="h-12 w-12 shrink-0 rounded-full object-cover" />
                                    ) : (
                                        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-lg font-bold text-white">
                                            {(selected.report.reportedUsername || '?').charAt(0).toUpperCase()}
                                        </span>
                                    )}
                                    <div className="min-w-0 flex-1">
                                        <h3 className="truncate font-semibold" style={{ color: 'var(--text-primary)' }}>
                                            {selected.report.reportedUserId?.displayName || selected.report.reportedUsername}
                                        </h3>
                                        <p className="truncate text-xs" style={{ color: 'var(--text-muted)' }}>@{selected.report.reportedUsername}</p>
                                    </div>
                                </div>
                                {selected.report.reportedUserId?.bio && (
                                    <p className="mt-3 whitespace-pre-wrap break-words text-sm" style={{ color: 'var(--text-primary)' }}>{selected.report.reportedUserId.bio}</p>
                                )}
                                <div className="mt-2 space-y-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                                    <p>
                                        {t('Role')}: {selected.report.reportedUserId?.globalRole || 'user'}
                                    </p>
                                    {selected.report.reportedUserId?.isPlatformBanned && (
                                        <p className="font-semibold text-red-600 dark:text-red-400">{t('Platform banned')}</p>
                                    )}
                                    {!selected.report.reportedUserId?.isPlatformBanned && selected.report.reportedUserId?.platformSuspendedUntil && (
                                        <p className="font-semibold text-orange-600 dark:text-orange-400">
                                            {t('Suspended until')} {formatDateTime(selected.report.reportedUserId.platformSuspendedUntil)}
                                        </p>
                                    )}
                                    <p>
                                        {selected.report.assignedModerator ? `${t('Assigned to')} @${selected.report.assignedModerator}` : t('Unassigned')}
                                    </p>
                                    {selected.report.createdAt && <p>{t('Submitted')} {formatDateTime(selected.report.createdAt)}</p>}
                                </div>
                            </section>

                            <section className="space-y-2 rounded-lg border p-3" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-primary)' }}>
                                <div className="flex items-start justify-between gap-2">
                                    <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>{t('Report details')}</p>
                                    <span className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize" style={{ backgroundColor: 'var(--bg-tertiary)', color: 'var(--text-primary)' }}>{t(selected.report.status.replace('_', ' '))}</span>
                                </div>
                                <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{t(REASONS[selected.report.reason] || selected.report.reason)}</p>
                                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{t('Reported by')} @{selected.report.reporterUsername}</p>
                                {selected.report.reportKind === 'message' && (
                                    <div className="rounded-md border p-2" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
                                        <p className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                                            {selected.report.conversationType === 'room' ? `${t('Room')}: ${selected.report.roomName || selected.report.conversationId}` : t('Direct message')}
                                        </p>
                                        <p className="mt-1 whitespace-pre-wrap break-words text-sm" style={{ color: 'var(--text-primary)' }}>{selected.report.messagePreview || t('Message unavailable')}</p>
                                    </div>
                                )}
                                {selected.report.details && <p className="whitespace-pre-wrap break-words text-sm" style={{ color: 'var(--text-primary)' }}>{selected.report.details}</p>}
                                {!!selected.report.additionalEvidence?.length && (
                                    <div className="mt-3 space-y-2 border-t pt-2" style={{ borderColor: 'var(--border-color)' }}>
                                        <p className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>{t('Additional evidence')} ({selected.report.additionalEvidence.length}){selected.report.duplicateSubmissions ? ` · ${selected.report.duplicateSubmissions} ${t('additional submissions')}` : ''}</p>
                                        {selected.report.additionalEvidence.map((evidence, index) => (
                                            <div key={`${evidence.submittedAt || index}`} className="rounded-md p-2" style={{ backgroundColor: 'var(--bg-secondary)' }}>
                                                <p className="text-xs font-medium" style={{ color: 'var(--text-primary)' }}>{t(REASONS[evidence.reason] || evidence.reason)}</p>
                                                {evidence.details && <p className="mt-1 whitespace-pre-wrap break-words text-xs" style={{ color: 'var(--text-secondary)' }}>{evidence.details}</p>}
                                                {evidence.submittedAt && <time className="mt-1 block text-[11px]" dateTime={evidence.submittedAt} style={{ color: 'var(--text-muted)' }}>{formatDateTime(evidence.submittedAt)}</time>}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </section>

                            {(selected.report.resolutionAction || selected.report.resolutionNote) && (
                                <section className="space-y-1 rounded-lg border p-3" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-primary)' }}>
                                    <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>{t('Resolution')}</p>
                                    {selected.report.resolutionAction && (
                                        <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                                            {t(ACTION_LABELS[selected.report.resolutionAction] || selected.report.resolutionAction)}
                                        </p>
                                    )}
                                    {selected.report.resolvedBy && <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{t('Reviewed by')} @{selected.report.resolvedBy}</p>}
                                    {selected.report.resolvedAt && <time className="block text-xs" dateTime={selected.report.resolvedAt} style={{ color: 'var(--text-muted)' }}>{formatDateTime(selected.report.resolvedAt)}</time>}
                                    {selected.report.resolutionNote && <p className="whitespace-pre-wrap break-words text-sm" style={{ color: 'var(--text-primary)' }}>{selected.report.resolutionNote}</p>}
                                </section>
                            )}

                            <section>
                                <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                                    <User className="h-4 w-4 shrink-0" /> {t('Previous reports')} ({selected.previousReportsCount ?? selected.previousReports.length})
                                </h4>
                                {selected.previousReports.length === 0 ? (
                                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{t('No previous reports.')}</p>
                                ) : selected.previousReports.map(previous => (
                                    <div key={previous._id} className="flex items-center gap-2 border-t py-2 text-xs" style={{ borderColor: 'var(--border-color)', color: 'var(--text-muted)' }}>
                                        <span className="min-w-0 flex-1 break-words">
                                            {t(REASONS[previous.reason] || previous.reason)} · {t(previous.status.replace('_', ' '))}
                                            {previous.createdAt ? ` · ${formatDate(previous.createdAt)}` : ''}
                                        </span>
                                        <button type="button" disabled={!!hidingPreviousId} onClick={() => void hidePreviousReport(previous)} aria-label={t('Hide previous report')} title={t('Hide from my history')} className="shrink-0 rounded p-1.5 hover:bg-red-500/10 disabled:opacity-50" style={{ color: 'var(--text-muted)' }}>
                                            {hidingPreviousId === previous._id ? <Loader2 className="h-4 w-4 animate-spin" /> : <EyeOff className="h-4 w-4" />}
                                        </button>
                                    </div>
                                ))}
                            </section>

                            {canAct && (
                                <section role="group" aria-label={t('Report actions')} className="space-y-3 border-t pt-3" style={{ borderColor: 'var(--border-color)' }}>
                                    <label className="block text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                                        {t('Moderator note')}
                                        <textarea
                                            value={note}
                                            onChange={event => setNote(event.target.value)}
                                            maxLength={1000}
                                            rows={3}
                                            placeholder={t('Add a note for the record')}
                                            className="mt-1 w-full resize-y rounded-lg border p-2 text-sm"
                                            style={{ backgroundColor: 'var(--bg-primary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                                        />
                                    </label>
                                    <label className="flex items-start gap-2 text-xs" style={{ color: 'var(--text-primary)' }}>
                                        <input type="checkbox" checked={notifyReporter} onChange={event => setNotifyReporter(event.target.checked)} className="mt-0.5 shrink-0" />
                                        <span className="min-w-0">{t('Notify the reporting user when resolved')}</span>
                                    </label>

                                    <div className="space-y-2 border-t pt-3" style={{ borderColor: 'var(--border-color)' }}>
                                        {selected.report.status !== 'under_review' && (
                                            <button type="button" disabled={actionBusy} onClick={() => void markUnderReview()} className="w-full rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50" style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}>
                                                {t('Mark under review')}
                                            </button>
                                        )}
                                        <div className="grid grid-cols-2 gap-2">
                                            <button type="button" disabled={actionBusy} onClick={() => void resolve('dismiss')} className="rounded-lg border px-3 py-2 text-sm font-semibold disabled:opacity-50" style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}>
                                                {t('Dismiss')}
                                            </button>
                                            <button type="button" disabled={actionBusy} onClick={() => void resolve('warn')} className="rounded-lg bg-amber-500 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
                                                {t('Issue warning')}
                                            </button>
                                        </div>
                                        <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-2">
                                            <select
                                                aria-label={t('Suspension length')}
                                                value={durationDays}
                                                onChange={event => setDurationDays(Number(event.target.value))}
                                                className="min-w-0 rounded-lg border p-2 text-sm"
                                                style={{ backgroundColor: 'var(--bg-primary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                                            >
                                                <option value={1}>1 {t('day')}</option>
                                                <option value={7}>7 {t('days')}</option>
                                                <option value={30}>30 {t('days')}</option>
                                            </select>
                                            <button type="button" disabled={actionBusy} onClick={() => void resolve('suspend')} className="rounded-lg bg-orange-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
                                                {t('Suspend across platform')}
                                            </button>
                                        </div>
                                        <button type="button" disabled={actionBusy} onClick={() => void resolve('ban')} className="w-full rounded-lg bg-red-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
                                            {t('Permanently ban from platform')}
                                        </button>
                                    </div>
                                    {actionBusy && (
                                        <p role="status" className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                                            <Loader2 className="h-4 w-4 animate-spin" /> {t('Applying action…')}
                                        </p>
                                    )}
                                </section>
                            )}
                        </div>
                    )}

                    {!selected && !detailLoading && !loading && (
                        <div className="rounded-xl border border-dashed p-6 text-center" style={{ borderColor: 'var(--border-color)', color: 'var(--text-muted)' }}>
                            <Shield className="mx-auto mb-2 h-6 w-6" />
                            <p className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>{t('Select a report to review')}</p>
                            <p className="mt-1 text-xs">{t('Review the details and history, then choose an action.')}</p>
                        </div>
                    )}
                </div>
            ) : (
                <PlatformUserList
                    kind={section === 'banned-users' ? 'banned' : 'suspended'}
                    users={section === 'banned-users' ? bannedUsers : suspendedUsers}
                    total={section === 'banned-users' ? bannedUsersTotal : suspendedUsersTotal}
                    page={section === 'banned-users' ? bannedUsersPage : suspendedUsersPage}
                    loading={section === 'banned-users' ? bannedUsersLoading : suspendedUsersLoading}
                    searchQuery={searchQuery}
                    onPageChange={nextPage => {
                        if (section === 'banned-users') setBannedUsersPage(nextPage);
                        else setSuspendedUsersPage(nextPage);
                    }}
                    onLift={user => void liftBlock(user)}
                    liftingUsername={liftingUsername}
                    t={t}
                    formatDateTime={formatDateTime}
                />
            )}
        </div>
    );
}

function PlatformUserList({
    kind,
    users,
    total,
    page,
    loading,
    searchQuery,
    onPageChange,
    onLift,
    liftingUsername,
    t,
    formatDateTime,
}: {
    kind: 'banned' | 'suspended';
    users: PlatformUserRecord[];
    total: number;
    page: number;
    loading: boolean;
    searchQuery: string;
    onPageChange: (page: number) => void;
    onLift: (user: PlatformUserRecord) => void;
    liftingUsername: string;
    t: (text: string) => string;
    formatDateTime: (date: Date | string | number) => string;
}) {
    const isBanned = kind === 'banned';
    const listLabel = isBanned ? t('banned users') : t('suspended users');

    const reasonOf = (user: PlatformUserRecord) => {
        const entry = isBanned ? user.ban : user.suspension;
        const text = entry?.reason?.trim();
        if (!text || text.startsWith('Resolved profile report')) return null;
        return text;
    };

    return (
        <div className="space-y-3">
            <div className="max-h-[55vh] space-y-2 overflow-y-auto pr-1">
                {loading ? (
                    <div role="status" className="flex items-center justify-center gap-2 py-8 text-sm" style={{ color: 'var(--text-muted)' }}>
                        <Loader2 className="h-5 w-5 animate-spin" /> {isBanned ? t('Loading banned users…') : t('Loading suspended users…')}
                    </div>
                ) : users.length === 0 ? (
                    <div className="rounded-xl border border-dashed p-6 text-center" style={{ borderColor: 'var(--border-color)', color: 'var(--text-muted)' }}>
                        {isBanned ? <Ban className="mx-auto mb-2 h-6 w-6" /> : <Clock className="mx-auto mb-2 h-6 w-6" />}
                        <p className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                            {searchQuery.trim()
                                ? isBanned ? t('No banned users match your search.') : t('No suspended users match your search.')
                                : isBanned ? t('No platform-banned users.') : t('No suspended users right now.')}
                        </p>
                    </div>
                ) : users.map(user => (
                    <article key={user._id} className="rounded-xl border p-3" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-primary)' }}>
                        <div className="flex items-start gap-3">
                            {user.avatar ? (
                                <img src={user.avatar} alt="" className="h-10 w-10 shrink-0 rounded-full object-cover" />
                            ) : (
                                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white ${isBanned ? 'bg-red-700' : 'bg-orange-600'}`}>{(user.username || '?').charAt(0).toUpperCase()}</span>
                            )}
                            <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{user.displayName || user.username}</p>
                                <p className="truncate text-xs" style={{ color: 'var(--text-muted)' }}>@{user.username}{isGuestPlatformBan(user) ? ` · ${t('Guest')}` : ''}{user.globalRole && user.globalRole !== 'user' ? ` · ${user.globalRole}` : ''}</p>
                                {isBanned && banScope(user) === 'room' && user.roomName && (
                                    <p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>{t('Room')}: {user.roomName}</p>
                                )}
                                {isBanned && user.targetType === 'guest' && (
                                    <p className="mt-1 break-all text-xs" style={{ color: 'var(--text-secondary)' }}>
                                        {t('Guest')}{user.targetId ? ` · ${t('Guest ID')}: ${user.targetId}` : ''}
                                    </p>
                                )}
                                {isBanned && banScope(user) === 'platform' && user.ban?.expiresAt && (
                                    <p className="mt-2 text-xs font-semibold text-red-600 dark:text-red-400">
                                        {t('Expires')}: {formatDateTime(user.ban.expiresAt)}
                                    </p>
                                )}
                                {!isBanned && user.platformSuspendedUntil && (
                                    <p className="mt-2 text-xs font-semibold text-orange-600 dark:text-orange-400">
                                        {t('Suspended until')} {formatDateTime(user.platformSuspendedUntil)}
                                    </p>
                                )}
                                <p className="mt-2 break-words text-xs" style={{ color: 'var(--text-secondary)' }}>
                                    {reasonOf(user) || (isBanned ? t('Ban reason not recorded') : t('Suspension reason not recorded'))}
                                </p>
                                <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                                    {(() => {
                                        const entry = isBanned ? user.ban : user.suspension;
                                        return (
                                            <>
                                                {entry?.moderator
                                                    ? `${isBanned ? t('Banned by') : t('Suspended by')} @${entry.moderator}`
                                                    : t('Moderator not recorded')}
                                                {entry?.createdAt ? ` · ${formatDateTime(entry.createdAt)}` : ''}
                                            </>
                                        );
                                    })()}
                                </p>
                                <button
                                    type="button"
                                    disabled={!!liftingUsername}
                                    onClick={() => onLift(user)}
                                    className={`mt-3 flex w-full items-center justify-center gap-1.5 rounded-full border px-3 py-2 text-sm font-semibold disabled:opacity-50 ${isBanned ? 'border-green-600 text-green-600' : 'border-orange-600 text-orange-600'}`}
                                >
                                    {liftingUsername === user.username ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    ) : (
                                        <Unlock className="h-3.5 w-3.5" />
                                    )}
                                    {isBanned ? t('Unban') : t('Unsuspend')}
                                </button>
                            </div>
                            <span
                                className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-semibold ${isBanned ? 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-200' : 'bg-orange-100 text-orange-800 dark:bg-orange-950/50 dark:text-orange-200'}`}
                            >
                                {isBanned ? (banScope(user) === 'room' ? t('Room ban') : t('Platform ban')) : t('Suspended')}
                            </span>
                        </div>
                    </article>
                ))}
            </div>
            {total > USER_PAGE_SIZE && (
                <div className="flex items-center justify-between gap-2 border-t pt-3" style={{ borderColor: 'var(--border-color)' }}>
                    <button type="button" disabled={loading || page === 0} onClick={() => onPageChange(Math.max(0, page - 1))} className="flex items-center gap-1 rounded-lg border px-3 py-2 text-xs font-medium disabled:opacity-50" style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}>
                        <ChevronLeft className="h-4 w-4" /> {t('Previous')}
                    </button>
                    <span className="text-center text-xs" style={{ color: 'var(--text-muted)' }}>
                        {page * USER_PAGE_SIZE + 1}–{Math.min((page + 1) * USER_PAGE_SIZE, total)} {t('of')} {total} {listLabel}
                    </span>
                    <button type="button" disabled={loading || (page + 1) * USER_PAGE_SIZE >= total} onClick={() => onPageChange(page + 1)} className="flex items-center gap-1 rounded-lg border px-3 py-2 text-xs font-medium disabled:opacity-50" style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}>
                        {t('Next')} <ChevronRight className="h-4 w-4" />
                    </button>
                </div>
            )}
        </div>
    );
}

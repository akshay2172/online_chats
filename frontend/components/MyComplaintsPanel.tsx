import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, EyeOff, Loader2, RefreshCw, ShieldAlert, X } from 'lucide-react';
import { useLanguageRegion } from '../pages/_app';
import { MY_COMPLAINT_FILTERS, apiStatusForComplaintFilter, displayComplaintStatus, canWithdrawComplaint } from '../utils/my-complaints';

type ComplaintStatus = 'pending' | 'under_review' | 'resolved' | 'dismissed' | 'withdrawn';
interface Complaint { _id: string; reportedUsername: string; reportedUserId?: { username?: string; displayName?: string }; reason: string; details?: string; status: ComplaintStatus; createdAt: string; updatedAt?: string; canWithdraw?: boolean; resolutionAction?: string; resolutionNote?: string; resolvedBy?: string; resolvedAt?: string; withdrawnAt?: string; reportKind?: 'profile' | 'message'; messageId?: string; conversationType?: 'room' | 'dm'; conversationId?: string; roomName?: string; messagePreview?: string; messageType?: string; }
interface ComplaintPage { reports: Complaint[]; total: number; page: number; pageSize: number; }
const reasonLabels: Record<string, string> = { impersonation: 'Fake account or impersonation', offensive_content: 'Offensive profile content', harassment: 'Harassment or bullying', hate_speech: 'Hate speech', threats: 'Threats or violence', sexual_content: 'Sexual or inappropriate content', scam: 'Scam or malicious links', spam: 'Spam or unwanted content', inappropriate_profile: 'Inappropriate profile', other: 'Other' };

function apiUrl() { return (process.env.NEXT_PUBLIC_API_URL || process.env.NEXT_PUBLIC_SOCKET_URL || 'http://localhost:3001').replace(/\/+$/, ''); }
async function request(path: string, init?: RequestInit) {
    const token = localStorage.getItem('accessToken');
    const response = await fetch(`${apiUrl()}/api/reports${path}`, { ...init, credentials: 'include', cache: 'no-store', headers: { ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init?.headers } });
    const data = await response.json();
    if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join(', ') : data.message || 'Could not complete this request.');
    return data;
}

export default function MyComplaintsPanel() {
    const { t, formatDate, formatDateTime } = useLanguageRegion();
    const [filter, setFilter] = useState<string>('all');
    const [page, setPage] = useState(0);
    const [data, setData] = useState<ComplaintPage | null>(null);
    const [selected, setSelected] = useState<Complaint | null>(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');

    const load = useCallback(async () => {
        setLoading(true); setError('');
        try {
            const status = apiStatusForComplaintFilter(filter);
            const params = new URLSearchParams({ page: String(page) });
            if (status) params.set('status', status);
            const result: ComplaintPage = await request(`/mine?${params.toString()}`);
            setData(result);
        } catch (err) { setError(err instanceof Error ? err.message : 'Could not load complaints.'); }
        finally { setLoading(false); }
    }, [filter, page]);
    useEffect(() => { void load(); }, [load]);
    useEffect(() => {
        const refresh = () => { void load(); };
        window.addEventListener('complaintsUpdated', refresh);
        return () => window.removeEventListener('complaintsUpdated', refresh);
    }, [load]);

    const selectComplaint = async (complaint: Complaint) => {
        setSelected(complaint); setError('');
        try { setSelected(await request(`/mine/${encodeURIComponent(complaint._id)}`)); }
        catch (err) { setError(err instanceof Error ? err.message : 'Could not load complaint details.'); }
    };
    const updateComplaint = async (operation: 'withdraw' | 'hide') => {
        if (!selected) return;
        setBusy(true); setError(''); setMessage('');
        try {
            await request(`/mine/${encodeURIComponent(selected._id)}/${operation}`, { method: 'PATCH' });
            if (operation === 'hide') { setSelected(null); setMessage(t('Complaint removed from your history.')); }
            else { setSelected({ ...selected, status: 'withdrawn', canWithdraw: false }); setMessage(t('Complaint withdrawn.')); }
            await load();
        } catch (err) { setError(err instanceof Error ? err.message : 'Could not update complaint.'); }
        finally { setBusy(false); }
    };

    const labelStatus = (status: ComplaintStatus) => t(displayComplaintStatus(status).replace('_', ' '));
    return <div className="space-y-4">
        {message && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700 dark:bg-green-950/30 dark:text-green-300">{message}</p>}
        {error && <div role="alert" className="flex items-start justify-between gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300"><span>{error}</span><button aria-label={t('Dismiss error')} onClick={() => setError('')}><X className="h-4 w-4" /></button></div>}
        <div className="flex flex-wrap gap-2" aria-label={t('Filter complaints')}>
            {MY_COMPLAINT_FILTERS.map(status => <button key={status} onClick={() => { setFilter(status); setPage(0); setSelected(null); setMessage(''); }} aria-pressed={filter === status} className="rounded-full border px-3 py-1.5 text-sm capitalize" style={{ borderColor: filter === status ? 'var(--accent-color)' : 'var(--border-color)', backgroundColor: filter === status ? 'var(--accent-color)' : 'var(--bg-secondary)', color: filter === status ? '#fff' : 'var(--text-primary)' }}>{t(status.replace('_', ' '))}</button>)}
            <button onClick={() => void load()} aria-label={t('Refresh complaints')} className="ml-auto rounded-lg p-2" style={{ color: 'var(--text-secondary)' }}><RefreshCw className="h-4 w-4" /></button>
        </div>
        {selected ? <section className="space-y-4 rounded-xl border p-4" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
            <button onClick={() => setSelected(null)} className="flex items-center gap-1 text-sm" style={{ color: 'var(--accent-color)' }}><ArrowLeft className="h-4 w-4" />{t('Back to complaints')}</button>
            <div className="flex items-start justify-between gap-3"><div><h3 className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>{t(reasonLabels[selected.reason] || selected.reason)}</h3><p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>{t('Reported user')}: {selected.reportedUserId?.displayName ? `${selected.reportedUserId.displayName} (@${selected.reportedUserId.username || selected.reportedUsername})` : `@${selected.reportedUsername}`}</p>{selected.reportKind === 'message' && <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>{selected.conversationType === 'room' ? `${t('Room')}: ${selected.roomName || selected.conversationId}` : t('Direct message')}</p>}</div><span className="rounded-full px-2.5 py-1 text-xs font-semibold capitalize" style={{ backgroundColor: 'var(--bg-tertiary)', color: 'var(--text-primary)' }}>{labelStatus(selected.status)}</span></div>
            {selected.reportKind === 'message' && <div><h4 className="mb-1 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Reported message')}</h4><p className="whitespace-pre-wrap break-words rounded-lg border p-3 text-sm" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-primary)', color: 'var(--text-secondary)' }}>{selected.messagePreview || t('Message unavailable')}</p></div>}
            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{t('Submitted')} {formatDateTime(selected.createdAt)}</p>
            {selected.details && <div><h4 className="mb-1 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Details')}</h4><p className="whitespace-pre-wrap text-sm" style={{ color: 'var(--text-secondary)' }}>{selected.details}</p></div>}
            {selected.status === 'resolved' || selected.status === 'dismissed' ? <div className="rounded-lg p-3" style={{ backgroundColor: 'var(--bg-primary)' }}><p className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>{t('Moderator response')}</p><p className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>{selected.resolutionNote || (selected.status === 'dismissed' ? t('This complaint was rejected.') : t('This complaint was resolved.'))}</p>{selected.resolvedBy && <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>{t('Reviewed by')} {selected.resolvedBy}</p>}</div> : null}
            <div className="flex flex-wrap gap-2 border-t pt-3" style={{ borderColor: 'var(--border-color)' }}>
                {canWithdrawComplaint(selected) && <button disabled={busy} onClick={() => void updateComplaint('withdraw')} className="rounded-lg border px-3 py-2 text-sm font-medium disabled:opacity-50" style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}>{busy ? <Loader2 className="inline h-4 w-4 animate-spin" /> : null}{t('Withdraw complaint')}</button>}
                <button disabled={busy} onClick={() => void updateComplaint('hide')} className="rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-50" style={{ color: 'var(--text-secondary)' }}><EyeOff className="mr-1 inline h-4 w-4" />{t('Remove from my history')}</button>
            </div>
        </section> : <>
            {loading ? <div role="status" className="flex items-center justify-center gap-2 py-10 text-sm" style={{ color: 'var(--text-muted)' }}><Loader2 className="h-5 w-5 animate-spin" />{t('Loading complaints…')}</div> : !error && !data?.reports.length ? <div className="flex flex-col items-center rounded-xl border py-10 text-center" style={{ borderColor: 'var(--border-color)', color: 'var(--text-muted)' }}><ShieldAlert className="mb-3 h-10 w-10" /><p className="font-medium">{t('No complaints in this status')}</p><p className="mt-1 text-sm">{t('Complaints you submit will appear here.')}</p></div> : !error && data && data.reports.length > 0 ? <div className="space-y-2">{data.reports.map(complaint => <button key={complaint._id} onClick={() => void selectComplaint(complaint)} className="w-full rounded-xl border p-3 text-left transition-colors hover:opacity-80" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}><span className="flex items-start justify-between gap-3"><span className="min-w-0"><span className="block truncate font-medium" style={{ color: 'var(--text-primary)' }}>{t(reasonLabels[complaint.reason] || complaint.reason)}</span><span className="mt-1 block text-sm" style={{ color: 'var(--text-secondary)' }}>{t('Reported user')}: {complaint.reportedUserId?.displayName ? `${complaint.reportedUserId.displayName} (@${complaint.reportedUserId.username || complaint.reportedUsername})` : `@${complaint.reportedUsername}`}</span>{complaint.reportKind === 'message' && <span className="mt-1 block text-xs" style={{ color: 'var(--text-secondary)' }}>{complaint.conversationType === 'room' ? `${t('Room')}: ${complaint.roomName || complaint.conversationId}` : t('Direct message')}</span>}{complaint.reportKind === 'message' && complaint.messagePreview && <span className="mt-1 line-clamp-2 break-words text-xs" style={{ color: 'var(--text-muted)' }}>{complaint.messagePreview}</span>}<span className="mt-1 block text-xs" style={{ color: 'var(--text-muted)' }}>{formatDateTime(complaint.createdAt)}</span></span><span className="flex shrink-0 items-center gap-1 text-xs capitalize" style={{ color: 'var(--text-secondary)' }}>{labelStatus(complaint.status)}<ChevronRight className="h-4 w-4" /></span></span></button>)}</div> : null}
            {data && data.total > data.pageSize && <div className="flex items-center justify-between text-sm" style={{ color: 'var(--text-secondary)' }}><span>{t('Page')} {page + 1} · {data.total} {t('complaints')}</span><div className="flex gap-2"><button aria-label={t('Previous page')} disabled={page === 0 || loading} onClick={() => setPage(value => value - 1)} className="rounded-lg border p-2 disabled:opacity-40" style={{ borderColor: 'var(--border-color)' }}><ChevronLeft className="h-4 w-4" /></button><button aria-label={t('Next page')} disabled={(page + 1) * data.pageSize >= data.total || loading} onClick={() => setPage(value => value + 1)} className="rounded-lg border p-2 disabled:opacity-40" style={{ borderColor: 'var(--border-color)' }}><ChevronRight className="h-4 w-4" /></button></div></div>}
        </>}
    </div>;
}

import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, EyeOff, Loader2, RefreshCw, ScrollText, Search } from 'lucide-react';
import { useLanguageRegion } from '../pages/_app';

interface ModerationLogRecord {
    _id: string;
    action: string;
    moderator: string;
    targetUser: string;
    targetType?: 'user' | 'guest';
    targetId?: string;
    targetUsername?: string;
    roomName?: string;
    roomId?: string;
    reason?: string;
    relatedRecordId?: string;
    relatedReportId?: string;
    actorRole?: string;
    scope?: 'room' | 'platform' | 'report';
    expiresAt?: string;
    createdAt?: string;
}

function apiUrl() {
    return (process.env.NEXT_PUBLIC_API_URL || process.env.NEXT_PUBLIC_SOCKET_URL || 'http://localhost:3001').replace(/\/+$/, '');
}

async function request(path: string, init?: RequestInit) {
    const token = localStorage.getItem('accessToken');
    const response = await fetch(`${apiUrl()}/api/reports${path}`, {
        ...init, credentials: 'include', cache: 'no-store',
        headers: { ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init?.headers },
    });
    const data = await response.json();
    if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join(', ') : data.message || 'Could not load moderation logs.');
    return data;
}

export default function ModerationLogsPanel({ roomName }: { roomName?: string }) {
    const { t, formatDateTime } = useLanguageRegion();
    const [logs, setLogs] = useState<ModerationLogRecord[]>([]);
    const [page, setPage] = useState(0);
    const [pageSize, setPageSize] = useState(50);
    const [total, setTotal] = useState(0);
    const [scope, setScope] = useState<'all' | 'personal'>('personal');
    const [search, setSearch] = useState('');
    const [loading, setLoading] = useState(true);
    const [hidingId, setHidingId] = useState('');
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');
    const roomQuery = roomName ? `&room=${encodeURIComponent(roomName)}` : '';

    const load = useCallback(async () => {
        setLoading(true); setError('');
        try {
            const params = new URLSearchParams({ page: String(page) });
            if (search.trim()) params.set('search', search.trim());
            const data = await request(`/moderation-logs?${params.toString()}${roomQuery}`);
            setLogs(data.logs); setTotal(data.total); setPageSize(data.pageSize); setScope(data.scope);
        } catch (loadError) { setError(loadError instanceof Error ? loadError.message : 'Could not load moderation logs.'); }
        finally { setLoading(false); }
    }, [page, roomQuery, search]);

    useEffect(() => { const timer = setTimeout(() => void load(), 180); return () => clearTimeout(timer); }, [load]);

    const hideLog = async (log: ModerationLogRecord) => {
        setHidingId(log._id); setError(''); setMessage('');
        try {
            await request(`/moderation-logs/${encodeURIComponent(log._id)}/hide${roomQuery ? `?${roomQuery.slice(1)}` : ''}`, { method: 'PATCH' });
            setMessage(t('Log hidden from your history.'));
            await load();
        } catch (hideError) { setError(hideError instanceof Error ? hideError.message : 'Could not hide this log.'); }
        finally { setHidingId(''); }
    };

    return <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
            <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>{scope === 'all' ? t('All moderation activity') : t('Actions you performed')} · {total}</p>
            <button type="button" onClick={() => void load()} disabled={loading} aria-label={t('Refresh moderation logs')} className="rounded-lg border p-2 disabled:opacity-50" style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /></button>
        </div>
        <label className="relative block"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} /><span className="sr-only">{t('Search moderation logs')}</span><input value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} placeholder={t('Search action, user, room, or reason')} className="w-full rounded-lg border py-2 pl-9 pr-3 text-sm" style={{ backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' }} /></label>
        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300">{error}</p>}
        {message && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-700 dark:bg-green-950/30 dark:text-green-300">{message}</p>}
        {loading ? <div role="status" className="flex items-center justify-center gap-2 py-10 text-sm" style={{ color: 'var(--text-muted)' }}><Loader2 className="h-5 w-5 animate-spin" />{t('Loading moderation logs…')}</div> : logs.length === 0 ? <div className="rounded-xl border border-dashed py-10 text-center" style={{ borderColor: 'var(--border-color)', color: 'var(--text-muted)' }}><ScrollText className="mx-auto mb-2 h-8 w-8" /><p className="text-sm font-medium">{search.trim() ? t('No logs match your search.') : t('No moderation logs yet.')}</p></div> : <div className="max-h-[65vh] space-y-2 overflow-y-auto pr-1">{logs.map(log => <article key={log._id} className="rounded-xl border p-3" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-primary)' }}>
            <div className="flex items-start gap-2"><div className="min-w-0 flex-1"><p className="font-semibold capitalize" style={{ color: 'var(--text-primary)' }}>{t(log.action.replace(/_/g, ' '))} <span className="font-normal">· @{log.targetUsername || log.targetUser}</span>{log.targetType === 'guest' && <span className="ml-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold uppercase" style={{ backgroundColor: 'var(--bg-secondary)', color: 'var(--text-secondary)' }}>{t('Guest')}</span>}</p>{log.targetType === 'guest' && log.targetId && <p className="mt-0.5 break-all text-[11px]" style={{ color: 'var(--text-muted)' }}>{t('Guest ID')}: {log.targetId}</p>}<p className="mt-1 text-xs" style={{ color: 'var(--text-secondary)' }}>{t('By')} @{log.moderator}{log.actorRole ? ` (${t(log.actorRole.replace(/_/g, ' '))})` : ''}{log.roomName && log.roomName !== 'PLATFORM' ? ` · ${t('Room')}: ${log.roomName}` : ` · ${t('Platform')}`}</p>{log.reason && <p className="mt-2 whitespace-pre-wrap break-words text-sm" style={{ color: 'var(--text-secondary)' }}>{log.reason}</p>}{log.expiresAt && <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>{t('Expires')}: {formatDateTime(log.expiresAt)}</p>}<time className="mt-2 block text-xs" dateTime={log.createdAt} style={{ color: 'var(--text-muted)' }}>{log.createdAt ? formatDateTime(log.createdAt) : t('Time not recorded')}</time>{(log.relatedReportId || log.relatedRecordId) && <p className="mt-1 break-all text-[11px]" style={{ color: 'var(--text-muted)' }}>{log.relatedReportId ? `${t('Related report')}: ${log.relatedReportId}` : `${t('Related record')}: ${log.relatedRecordId}`}</p>}</div><button type="button" disabled={!!hidingId} onClick={() => void hideLog(log)} aria-label={t('Hide log from my history')} title={t('Hide from my history')} className="rounded p-2 hover:bg-red-500/10 disabled:opacity-50" style={{ color: 'var(--text-muted)' }}>{hidingId === log._id ? <Loader2 className="h-4 w-4 animate-spin" /> : <EyeOff className="h-4 w-4" />}</button></div>
        </article>)}</div>}
        {total > pageSize && <div className="flex items-center justify-between border-t pt-3" style={{ borderColor: 'var(--border-color)' }}><button disabled={loading || page === 0} onClick={() => setPage(value => Math.max(0, value - 1))} className="flex items-center gap-1 rounded-lg border px-3 py-2 text-xs disabled:opacity-50" style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}><ChevronLeft className="h-4 w-4" />{t('Previous')}</button><span className="text-xs" style={{ color: 'var(--text-muted)' }}>{page * pageSize + 1}–{Math.min((page + 1) * pageSize, total)} {t('of')} {total}</span><button disabled={loading || (page + 1) * pageSize >= total} onClick={() => setPage(value => value + 1)} className="flex items-center gap-1 rounded-lg border px-3 py-2 text-xs disabled:opacity-50" style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}>{t('Next')}<ChevronRight className="h-4 w-4" /></button></div>}
    </div>;
}

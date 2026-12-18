import { useCallback, useEffect, useState } from 'react';
import {
    ChevronLeft,
    ChevronRight,
    FileText,
    Loader2,
    RefreshCw,
    Search,
    Trash2,
} from 'lucide-react';
import { useLanguageRegion } from '../pages/_app';

type DeletionType = 'self_deleted' | 'moderator_deleted' | 'admin_deleted' | 'owner_deleted';

interface DeletedMessageLogRecord {
    _id: string;
    originalMessageId: string;
    originalContent: string;
    messageType?: string;
    caption?: string;
    senderId: string;
    senderUsername?: string;
    senderName: string;
    deleterId: string;
    deleterUsername?: string;
    deleterName: string;
    deleterRole: string;
    roomId: string;
    roomName: string;
    originalCreatedAt: string;
    deletedAt: string;
    deletionType: DeletionType;
    attachmentMetadata?: {
        filename?: string;
        originalName?: string;
        mimetype?: string;
        size?: number;
    };
}

interface RoomOption {
    id: string;
    name: string;
}

const DELETION_TYPE_LABELS: Record<DeletionType, string> = {
    self_deleted: 'Self-deleted',
    moderator_deleted: 'Moderator-deleted',
    admin_deleted: 'Admin-deleted',
    owner_deleted: 'Owner-deleted',
};

const ROLE_LABELS: Record<string, string> = {
    owner: 'Platform Owner',
    admin: 'Global Admin',
    global_mod: 'Global Moderator',
    room_admin: 'Room Admin',
    room_moderator: 'Room Moderator',
    member: 'Member',
};

function apiUrl() {
    return (
        process.env.NEXT_PUBLIC_API_URL ||
        process.env.NEXT_PUBLIC_SOCKET_URL ||
        'http://localhost:3001'
    ).replace(/\/+$/, '');
}

async function request(path: string) {
    const token = localStorage.getItem('accessToken');
    const response = await fetch(`${apiUrl()}/api/deleted-message-logs${path}`, {
        credentials: 'include',
        cache: 'no-store',
        headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        const message = Array.isArray(data.message) ? data.message.join(', ') : data.message;
        throw new Error(message || 'Could not load deleted message logs.');
    }
    return data;
}

function formatFileSize(size?: number) {
    if (typeof size !== 'number' || !Number.isFinite(size)) return '';
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export default function DeletedMessageLogsPanel() {
    const { t, formatDateTime } = useLanguageRegion();
    const [logs, setLogs] = useState<DeletedMessageLogRecord[]>([]);
    const [rooms, setRooms] = useState<RoomOption[]>([]);
    const [page, setPage] = useState(0);
    const [pageSize, setPageSize] = useState(50);
    const [total, setTotal] = useState(0);
    const [totalPages, setTotalPages] = useState(0);
    const [search, setSearch] = useState('');
    const [roomId, setRoomId] = useState('');
    const [deletionType, setDeletionType] = useState('');
    const [senderId, setSenderId] = useState('');
    const [deleterId, setDeleterId] = useState('');
    const [startDate, setStartDate] = useState('');
    const [endDate, setEndDate] = useState('');
    const [sort, setSort] = useState<'newest' | 'oldest'>('newest');
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const params = new URLSearchParams({
                page: String(page),
                limit: '50',
                sort,
            });
            if (search.trim()) params.set('search', search.trim());
            if (roomId) params.set('roomId', roomId);
            if (deletionType) params.set('deletionType', deletionType);
            if (senderId.trim()) params.set('senderId', senderId.trim());
            if (deleterId.trim()) params.set('deleterId', deleterId.trim());
            if (startDate) params.set('startDate', startDate);
            if (endDate) params.set('endDate', endDate);
            const data = await request(`?${params.toString()}`);
            setLogs(Array.isArray(data.logs) ? data.logs : []);
            setRooms(Array.isArray(data.rooms) ? data.rooms : []);
            setTotal(Number(data.total) || 0);
            setPageSize(Number(data.pageSize) || 50);
            setTotalPages(Number(data.totalPages) || 0);
        } catch (loadError) {
            setError(
                loadError instanceof Error
                    ? loadError.message
                    : 'Could not load deleted message logs.',
            );
        } finally {
            setLoading(false);
        }
    }, [page, search, roomId, deletionType, senderId, deleterId, startDate, endDate, sort]);

    useEffect(() => {
        const timer = setTimeout(() => void load(), 220);
        return () => clearTimeout(timer);
    }, [load]);

    useEffect(() => {
        const onChanged = () => {
            void load();
        };
        window.addEventListener('deletedMessageLogsChanged', onChanged);
        return () => window.removeEventListener('deletedMessageLogsChanged', onChanged);
    }, [load]);

    const hasFilters = Boolean(
        search.trim() || roomId || deletionType || senderId.trim() || deleterId.trim() || startDate || endDate,
    );
    const startRange = total === 0 ? 0 : page * pageSize + 1;
    const endRange = Math.min((page + 1) * pageSize, total);

    return (
        <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
                <p className="min-w-0 text-sm" style={{ color: 'var(--text-secondary)' }}>
                    {t('Deleted messages')} · {total}
                </p>
                <button
                    type="button"
                    onClick={() => void load()}
                    disabled={loading}
                    aria-label={t('Refresh deleted message logs')}
                    title={t('Refresh')}
                    className="shrink-0 rounded-lg border p-2 disabled:opacity-50"
                    style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                >
                    <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                </button>
            </div>

            <label className="relative block">
                <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
                    style={{ color: 'var(--text-muted)' }}
                />
                <span className="sr-only">{t('Search deleted message logs')}</span>
                <input
                    type="search"
                    value={search}
                    onChange={event => {
                        setSearch(event.target.value);
                        setPage(0);
                    }}
                    placeholder={t('Search message, sender, deleter, or room')}
                    className="w-full rounded-lg border py-2 pl-9 pr-3 text-sm"
                    style={{
                        backgroundColor: 'var(--bg-secondary)',
                        borderColor: 'var(--border-color)',
                        color: 'var(--text-primary)',
                    }}
                />
            </label>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="block text-xs" style={{ color: 'var(--text-muted)' }}>
                    {t('Room')}
                    <select
                        value={roomId}
                        onChange={event => {
                            setRoomId(event.target.value);
                            setPage(0);
                        }}
                        className="mt-1 w-full rounded-lg border p-2 text-sm"
                        style={{
                            backgroundColor: 'var(--bg-secondary)',
                            borderColor: 'var(--border-color)',
                            color: 'var(--text-primary)',
                        }}
                    >
                        <option value="">{t('All rooms')}</option>
                        {rooms.map(room => (
                            <option key={room.id} value={room.id}>
                                {room.name}
                            </option>
                        ))}
                    </select>
                </label>
                <label className="block text-xs" style={{ color: 'var(--text-muted)' }}>
                    {t('Deletion type')}
                    <select
                        value={deletionType}
                        onChange={event => {
                            setDeletionType(event.target.value);
                            setPage(0);
                        }}
                        className="mt-1 w-full rounded-lg border p-2 text-sm"
                        style={{
                            backgroundColor: 'var(--bg-secondary)',
                            borderColor: 'var(--border-color)',
                            color: 'var(--text-primary)',
                        }}
                    >
                        <option value="">{t('All types')}</option>
                        {(Object.keys(DELETION_TYPE_LABELS) as DeletionType[]).map(type => (
                            <option key={type} value={type}>
                                {t(DELETION_TYPE_LABELS[type])}
                            </option>
                        ))}
                    </select>
                </label>
                <label className="block text-xs" style={{ color: 'var(--text-muted)' }}>
                    {t('Sort')}
                    <select
                        value={sort}
                        onChange={event => {
                            setSort(event.target.value === 'oldest' ? 'oldest' : 'newest');
                            setPage(0);
                        }}
                        className="mt-1 w-full rounded-lg border p-2 text-sm"
                        style={{
                            backgroundColor: 'var(--bg-secondary)',
                            borderColor: 'var(--border-color)',
                            color: 'var(--text-primary)',
                        }}
                    >
                        <option value="newest">{t('Latest deletion')}</option>
                        <option value="oldest">{t('Oldest deletion')}</option>
                    </select>
                </label>
                <label className="block text-xs" style={{ color: 'var(--text-muted)' }}>
                    {t('Sender username or ID')}
                    <input
                        value={senderId}
                        onChange={event => {
                            setSenderId(event.target.value);
                            setPage(0);
                        }}
                        placeholder={t('Sender')}
                        className="mt-1 w-full rounded-lg border p-2 text-sm"
                        style={{
                            backgroundColor: 'var(--bg-secondary)',
                            borderColor: 'var(--border-color)',
                            color: 'var(--text-primary)',
                        }}
                    />
                </label>
                <label className="block text-xs" style={{ color: 'var(--text-muted)' }}>
                    {t('Deleter username or ID')}
                    <input
                        value={deleterId}
                        onChange={event => {
                            setDeleterId(event.target.value);
                            setPage(0);
                        }}
                        placeholder={t('Deleter')}
                        className="mt-1 w-full rounded-lg border p-2 text-sm"
                        style={{
                            backgroundColor: 'var(--bg-secondary)',
                            borderColor: 'var(--border-color)',
                            color: 'var(--text-primary)',
                        }}
                    />
                </label>
                <div className="grid grid-cols-2 gap-2">
                    <label className="block text-xs" style={{ color: 'var(--text-muted)' }}>
                        {t('From date')}
                        <input
                            type="date"
                            value={startDate}
                            onChange={event => {
                                setStartDate(event.target.value);
                                setPage(0);
                            }}
                            className="mt-1 w-full rounded-lg border p-2 text-sm"
                            style={{
                                backgroundColor: 'var(--bg-secondary)',
                                borderColor: 'var(--border-color)',
                                color: 'var(--text-primary)',
                            }}
                        />
                    </label>
                    <label className="block text-xs" style={{ color: 'var(--text-muted)' }}>
                        {t('To date')}
                        <input
                            type="date"
                            value={endDate}
                            onChange={event => {
                                setEndDate(event.target.value);
                                setPage(0);
                            }}
                            className="mt-1 w-full rounded-lg border p-2 text-sm"
                            style={{
                                backgroundColor: 'var(--bg-secondary)',
                                borderColor: 'var(--border-color)',
                                color: 'var(--text-primary)',
                            }}
                        />
                    </label>
                </div>
            </div>

            {error && (
                <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300"
                >
                    <span className="min-w-0 break-words">{error}</span>
                    <button
                        type="button"
                        onClick={() => void load()}
                        disabled={loading}
                        className="shrink-0 rounded-lg border border-current px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                    >
                        {t('Retry')}
                    </button>
                </div>
            )}

            {loading && logs.length === 0 ? (
                <div
                    role="status"
                    className="flex items-center justify-center gap-2 py-10 text-sm"
                    style={{ color: 'var(--text-muted)' }}
                >
                    <Loader2 className="h-5 w-5 animate-spin" />
                    {t('Loading deleted message logs…')}
                </div>
            ) : !error && logs.length === 0 ? (
                <div
                    className="rounded-xl border border-dashed py-10 text-center"
                    style={{ borderColor: 'var(--border-color)', color: 'var(--text-muted)' }}
                >
                    <Trash2 className="mx-auto mb-2 h-8 w-8" />
                    <p className="text-sm font-medium">
                        {hasFilters
                            ? t('No deleted messages match your filters.')
                            : t('No deleted messages found.')}
                    </p>
                </div>
            ) : logs.length > 0 ? (
                <>
                    {loading && (
                        <p
                            role="status"
                            className="flex items-center gap-2 text-xs"
                            style={{ color: 'var(--text-muted)' }}
                        >
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            {t('Updating deleted message logs…')}
                        </p>
                    )}
                    <div className="max-h-[60vh] space-y-2 overflow-y-auto pr-1">
                        {logs.map(log => {
                            const senderHandle = log.senderUsername || log.senderName;
                            const deleterHandle = log.deleterUsername || log.deleterName;
                            const attachmentName =
                                log.attachmentMetadata?.originalName ||
                                log.attachmentMetadata?.filename ||
                                '';
                            const attachmentSize = formatFileSize(log.attachmentMetadata?.size);
                            return (
                                <article
                                    key={log._id}
                                    className="rounded-xl border p-3"
                                    style={{
                                        borderColor: 'var(--border-color)',
                                        backgroundColor: 'var(--bg-primary)',
                                    }}
                                >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <span
                                            className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                                            style={{
                                                backgroundColor: 'var(--bg-tertiary)',
                                                color: 'var(--text-primary)',
                                            }}
                                        >
                                            {t(
                                                DELETION_TYPE_LABELS[log.deletionType] ||
                                                    log.deletionType,
                                            )}
                                        </span>
                                        <time
                                            dateTime={log.deletedAt}
                                            className="text-[11px]"
                                            style={{ color: 'var(--text-muted)' }}
                                        >
                                            {log.deletedAt
                                                ? formatDateTime(log.deletedAt)
                                                : t('Time not recorded')}
                                        </time>
                                    </div>

                                    <div
                                        className="mt-2 rounded-lg border p-2.5"
                                        style={{
                                            borderColor: 'var(--border-color)',
                                            backgroundColor: 'var(--bg-secondary)',
                                        }}
                                    >
                                        {log.originalContent ? (
                                            <p
                                                className="whitespace-pre-wrap break-words text-sm"
                                                style={{ color: 'var(--text-primary)' }}
                                            >
                                                {log.originalContent}
                                            </p>
                                        ) : (
                                            <p
                                                className="text-xs italic"
                                                style={{ color: 'var(--text-muted)' }}
                                            >
                                                {t('No text content')}
                                            </p>
                                        )}
                                        {log.caption &&
                                            log.caption !== log.originalContent && (
                                                <p
                                                    className="mt-1 whitespace-pre-wrap break-words text-xs"
                                                    style={{ color: 'var(--text-secondary)' }}
                                                >
                                                    {log.caption}
                                                </p>
                                            )}
                                        {log.attachmentMetadata && (
                                            <div
                                                className="mt-2 flex min-w-0 items-center gap-2 text-xs"
                                                style={{ color: 'var(--text-secondary)' }}
                                            >
                                                <FileText className="h-4 w-4 shrink-0" />
                                                <span className="min-w-0 break-words">
                                                    {attachmentName || t('Attachment')}
                                                    {log.attachmentMetadata.mimetype
                                                        ? ` · ${log.attachmentMetadata.mimetype}`
                                                        : ''}
                                                    {attachmentSize ? ` · ${attachmentSize}` : ''}
                                                </span>
                                            </div>
                                        )}
                                    </div>

                                    <dl className="mt-2 grid grid-cols-1 gap-x-3 gap-y-1 text-xs sm:grid-cols-2">
                                        <div className="min-w-0">
                                            <dt
                                                className="inline font-medium"
                                                style={{ color: 'var(--text-muted)' }}
                                            >
                                                {t('Sender')}:{' '}
                                            </dt>
                                            <dd
                                                className="inline break-words"
                                                style={{ color: 'var(--text-secondary)' }}
                                            >
                                                {log.senderName}
                                                {senderHandle ? ` (@${senderHandle})` : ''}
                                                {log.senderId ? ` · ${log.senderId}` : ''}
                                            </dd>
                                        </div>
                                        <div className="min-w-0">
                                            <dt
                                                className="inline font-medium"
                                                style={{ color: 'var(--text-muted)' }}
                                            >
                                                {t('Deleted by')}:{' '}
                                            </dt>
                                            <dd
                                                className="inline break-words"
                                                style={{ color: 'var(--text-secondary)' }}
                                            >
                                                {log.deleterName}
                                                {deleterHandle ? ` (@${deleterHandle})` : ''}
                                                {log.deleterId ? ` · ${log.deleterId}` : ''}
                                            </dd>
                                        </div>
                                        <div className="min-w-0">
                                            <dt
                                                className="inline font-medium"
                                                style={{ color: 'var(--text-muted)' }}
                                            >
                                                {t('Deleter role')}:{' '}
                                            </dt>
                                            <dd
                                                className="inline break-words"
                                                style={{ color: 'var(--text-secondary)' }}
                                            >
                                                {t(
                                                    ROLE_LABELS[log.deleterRole] || log.deleterRole,
                                                )}
                                            </dd>
                                        </div>
                                        <div className="min-w-0">
                                            <dt
                                                className="inline font-medium"
                                                style={{ color: 'var(--text-muted)' }}
                                            >
                                                {t('Room')}:{' '}
                                            </dt>
                                            <dd
                                                className="inline break-words"
                                                style={{ color: 'var(--text-secondary)' }}
                                            >
                                                {log.roomName}
                                            </dd>
                                        </div>
                                        <div className="min-w-0">
                                            <dt
                                                className="inline font-medium"
                                                style={{ color: 'var(--text-muted)' }}
                                            >
                                                {t('Sent')}:{' '}
                                            </dt>
                                            <dd
                                                className="inline break-words"
                                                style={{ color: 'var(--text-secondary)' }}
                                            >
                                                {log.originalCreatedAt
                                                    ? formatDateTime(log.originalCreatedAt)
                                                    : t('Time not recorded')}
                                            </dd>
                                        </div>
                                        <div className="min-w-0">
                                            <dt
                                                className="inline font-medium"
                                                style={{ color: 'var(--text-muted)' }}
                                            >
                                                {t('Deleted')}:{' '}
                                            </dt>
                                            <dd
                                                className="inline break-words"
                                                style={{ color: 'var(--text-secondary)' }}
                                            >
                                                {log.deletedAt
                                                    ? formatDateTime(log.deletedAt)
                                                    : t('Time not recorded')}
                                            </dd>
                                        </div>
                                    </dl>
                                    <p
                                        className="mt-1.5 break-all text-[11px]"
                                        style={{ color: 'var(--text-muted)' }}
                                    >
                                        {t('Original message ID')}: {log.originalMessageId}
                                    </p>
                                </article>
                            );
                        })}
                    </div>
                </>
            ) : null}

            {total > pageSize && (
                <div
                    className="flex items-center justify-between gap-2 border-t pt-3"
                    style={{ borderColor: 'var(--border-color)' }}
                >
                    <button
                        type="button"
                        disabled={loading || page === 0}
                        onClick={() => setPage(value => Math.max(0, value - 1))}
                        className="flex items-center gap-1 rounded-lg border px-3 py-2 text-xs disabled:opacity-50"
                        style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                    >
                        <ChevronLeft className="h-4 w-4" />
                        {t('Previous')}
                    </button>
                    <span
                        className="flex items-center gap-1.5 text-xs"
                        style={{ color: 'var(--text-muted)' }}
                    >
                        {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        {startRange}–{endRange} {t('of')} {total}
                        {totalPages > 1 ? ` · ${t('Page')} ${page + 1} ${t('of')} ${totalPages}` : ''}
                    </span>
                    <button
                        type="button"
                        disabled={loading || page + 1 >= totalPages}
                        onClick={() => setPage(value => value + 1)}
                        className="flex items-center gap-1 rounded-lg border px-3 py-2 text-xs disabled:opacity-50"
                        style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                    >
                        {t('Next')}
                        <ChevronRight className="h-4 w-4" />
                    </button>
                </div>
            )}
        </div>
    );
}

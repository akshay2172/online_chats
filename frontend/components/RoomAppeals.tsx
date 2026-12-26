import { useEffect, useState } from 'react';
import { restoreAuthenticatedSession } from '../utils/socket';

export async function appealRequest(path: string, method = 'GET', body?: object) {
    const base = (process.env.NEXT_PUBLIC_API_URL || process.env.NEXT_PUBLIC_SOCKET_URL || 'http://localhost:3001').replace(/\/+$/, '');
    const send = () => fetch(base + '/appeals' + path, {
        method, credentials: 'include', cache: 'no-store',
        ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    let response = await send();
    if (response.status === 401 && await restoreAuthenticatedSession() === 'ok') response = await send();
    if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(typeof data.message === 'string' ? data.message : 'Unable to process the appeal.');
    }
    return response.json();
}

type RoomStatus = {
    roomName: string;
    active: boolean;
    reason?: string;
    bannedBy?: string;
    expiresAt?: string;
    status?: 'pending' | 'approved' | 'rejected' | 'stale';
    note?: string;
};

export default function RoomAppeals({ roomName }: { roomName?: string }) {
    const [items, setItems] = useState<RoomStatus[]>([]);
    const [selected, setSelected] = useState('');
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(true);
    const [error, setError] = useState('');

    const load = async () => {
        setBusy(true);
        setError('');
        try {
            const rows: RoomStatus[] = await appealRequest('/me/rooms');
            setItems(rows.filter(row => !roomName || row.roomName === roomName));
        } catch (e) { setError(e instanceof Error ? e.message : 'Unable to load appeals.'); }
        finally { setBusy(false); }
    };
    useEffect(() => { void load(); }, [roomName]);

    const submit = async () => {
        if (!selected || !reason.trim() || busy) return;
        setBusy(true);
        setError('');
        try {
            await appealRequest('', 'POST', { banType: 'room', roomName: selected, reason: reason.trim() });
            setSelected('');
            setReason('');
            await load();
        } catch (e) { setError(e instanceof Error ? e.message : 'Submission failed.'); }
        finally { setBusy(false); }
    };

    return <section className="space-y-3 p-4 text-sm">
        <button type="button" disabled={busy} onClick={load} className="underline">
            {busy ? 'Please wait…' : 'Refresh appeal status'}
        </button>
        {error && <p role="alert" className="text-red-500">{error}</p>}
        {!busy && !error && !items.length && <p>{roomName
            ? 'No active appealable ban found for this room. If you were just banned, refresh in a moment.'
            : 'No room bans or appeals.'}</p>}
        {items.map(row => <article key={row.roomName} className="space-y-2 rounded-xl border p-3 break-words">
            <strong>{row.roomName}</strong>
            {row.active && <p>Banned by {row.bannedBy} · {row.expiresAt
                ? 'Until ' + new Date(row.expiresAt).toLocaleString() : 'Permanent'}</p>}
            {row.reason && <p>{row.reason}</p>}
            {row.status && <p role="status">Appeal {row.status === 'stale' ? 'no longer actionable' : row.status}</p>}
            {row.note && <p>Reviewer note — {row.note}</p>}
            {row.active && row.status !== 'pending' && (selected !== row.roomName
                ? <button type="button" disabled={busy} onClick={() => { setSelected(row.roomName); setReason(''); }}
                    className="rounded-lg bg-blue-600 px-3 py-2 text-white">Appeal Ban</button>
                : <form className="space-y-2" onSubmit={e => { e.preventDefault(); void submit(); }}>
                    <label className="block">Why should this room ban be reconsidered?
                        <textarea required maxLength={2000} rows={4} value={reason} disabled={busy}
                            onChange={e => setReason(e.target.value)} className="mt-2 w-full rounded-lg border bg-transparent p-2" />
                    </label>
                    <button disabled={busy || !reason.trim()} className="rounded-lg bg-blue-600 px-3 py-2 text-white disabled:opacity-50">Submit appeal</button>
                    <button type="button" disabled={busy} className="ml-3" onClick={() => setSelected('')}>Cancel</button>
                </form>)}
        </article>)}
    </section>;
}

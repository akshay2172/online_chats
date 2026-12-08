import { useCallback, useEffect, useState } from 'react';
import { Loader2, UserPlus } from 'lucide-react';
import { useLanguageRegion } from '../pages/_app';

interface FollowedUser {
    username: string;
    displayName?: string;
    avatar?: string;
    status?: string;
    globalRole?: string;
}

interface FollowChange {
    username: string;
    isFollowing: boolean;
    followersCount: number;
    followingCount: number;
}

function getApiUrl() {
    return (
        process.env.NEXT_PUBLIC_API_URL ||
        process.env.NEXT_PUBLIC_SOCKET_URL ||
        'http://localhost:3001'
    ).replace(/\/+$/, '');
}

export function notifyFollowListChanged(detail: FollowChange) {
    window.dispatchEvent(new CustomEvent<FollowChange>('followListChanged', { detail }));
}

export default function FollowingPanel({
    onViewProfile,
}: {
    onViewProfile: (username: string) => void;
}) {
    const { t } = useLanguageRegion();
    const [users, setUsers] = useState<FollowedUser[]>([]);
    const [loading, setLoading] = useState(true);
    const [busyUsername, setBusyUsername] = useState<string | null>(null);
    const [error, setError] = useState('');

    const loadFollowing = useCallback(async () => {
        setError('');
        try {
            const token = localStorage.getItem('accessToken');
            const response = await fetch(`${getApiUrl()}/api/follow/following`, {
                credentials: 'include',
                headers: token ? { Authorization: `Bearer ${token}` } : {},
                cache: 'no-store',
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.message || 'Could not load followed users.');
            setUsers(data.users || []);
        } catch (requestError) {
            setError(requestError instanceof Error ? requestError.message : 'Could not load followed users.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void loadFollowing();
        const handleFollowChange = () => void loadFollowing();
        window.addEventListener('followListChanged', handleFollowChange);
        return () => window.removeEventListener('followListChanged', handleFollowChange);
    }, [loadFollowing]);

    const unfollow = async (username: string) => {
        setBusyUsername(username);
        setError('');
        try {
            const token = localStorage.getItem('accessToken');
            const response = await fetch(
                `${getApiUrl()}/api/follow/${encodeURIComponent(username)}`,
                {
                    method: 'DELETE',
                    credentials: 'include',
                    headers: token ? { Authorization: `Bearer ${token}` } : {},
                },
            );
            const data = await response.json();
            if (!response.ok) throw new Error(data.message || `Could not unfollow ${username}.`);
            setUsers(current => current.filter(user => user.username !== username));
            notifyFollowListChanged({
                username,
                isFollowing: false,
                followersCount: data.followersCount,
                followingCount: data.followingCount,
            });
        } catch (requestError) {
            setError(requestError instanceof Error ? requestError.message : `Could not unfollow ${username}.`);
        } finally {
            setBusyUsername(null);
        }
    };

    if (loading) {
        return <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin" /></div>;
    }

    return (
        <div className="space-y-3">
            {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300">{error}</p>}
            {users.length === 0 ? (
                <p className="py-8 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
                    {t('You are not following anyone yet.')}
                </p>
            ) : users.map(user => (
                <div
                    key={user.username}
                    className="flex items-center justify-between gap-3 rounded-lg border p-3"
                    style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-primary)' }}
                >
                    <button
                        type="button"
                        onClick={() => onViewProfile(user.username)}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                        {user.avatar ? (
                            <img src={user.avatar} alt="" className="h-10 w-10 rounded-full object-cover" />
                        ) : (
                            <span className="flex h-10 w-10 items-center justify-center rounded-full text-sm font-semibold text-white" style={{ backgroundColor: 'var(--accent-color)' }}>
                                {(user.displayName || user.username).charAt(0).toUpperCase()}
                            </span>
                        )}
                        <span className="min-w-0">
                            <span className="block truncate text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
                                {user.displayName || user.username}
                            </span>
                            <span className="block truncate text-xs" style={{ color: 'var(--text-muted)' }}>
                                @{user.username}
                            </span>
                        </span>
                    </button>
                    <button
                        type="button"
                        disabled={busyUsername === user.username}
                        onClick={() => void unfollow(user.username)}
                        className="shrink-0 rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
                        style={{ borderColor: 'var(--border-color)', color: 'var(--text-primary)' }}
                    >
                        {busyUsername === user.username ? <Loader2 className="h-4 w-4 animate-spin" /> : t('Unfollow')}
                    </button>
                </div>
            ))}
            {users.length > 0 && (
                <p className="flex items-center justify-center gap-1.5 pt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
                    <UserPlus className="h-3.5 w-3.5" /> {users.length} {t('following')}
                </p>
            )}
        </div>
    );
}

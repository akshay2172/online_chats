import { useEffect, useState } from 'react';
import { Loader2, UserRoundX } from 'lucide-react';
import socket from '../utils/socket';
import { useLanguageRegion } from '../pages/_app';

type PrivacyValues = {
    lastSeenVisibility: 'everyone' | 'nobody';
    showOnlineStatus: boolean;
    dmPrivacy: 'everyone' | 'friends' | 'nobody';
    roomInvitePrivacy: 'everyone' | 'friends';
};

interface PrivacySettingsProps {
    isGuest: boolean;
    blockedUsers?: string[];
    onUnblockUser?: (username: string) => void;
}

const defaults: PrivacyValues = {
    lastSeenVisibility: 'everyone',
    showOnlineStatus: true,
    dmPrivacy: 'everyone',
    roomInvitePrivacy: 'everyone',
};

const getApiUrl = () => (
    process.env.NEXT_PUBLIC_API_URL ||
    process.env.NEXT_PUBLIC_SOCKET_URL ||
    'http://localhost:3001'
).replace(/\/+$/, '');

export default function PrivacySettings({ isGuest, blockedUsers = [], onUnblockUser }: PrivacySettingsProps) {
    const { t } = useLanguageRegion();
    const [settings, setSettings] = useState<PrivacyValues>(defaults);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [saved, setSaved] = useState(false);

    useEffect(() => {
        if (isGuest) {
            setLoading(false);
            return;
        }

        socket.emit('getBlockedUsers');
        let active = true;
        const token = localStorage.getItem('accessToken');
        fetch(`${getApiUrl()}/api/auth/privacy`, {
            credentials: 'include',
            headers: token ? { Authorization: `Bearer ${token}` } : {},
            cache: 'no-store',
        })
            .then(async response => {
                const data = await response.json();
                if (!response.ok) throw new Error(data.message || 'Could not load privacy settings.');
                if (active) {
                    setSettings({
                        lastSeenVisibility: data.lastSeenVisibility || defaults.lastSeenVisibility,
                        showOnlineStatus: data.showOnlineStatus !== false,
                        dmPrivacy: data.dmPrivacy || defaults.dmPrivacy,
                        roomInvitePrivacy: data.roomInvitePrivacy || defaults.roomInvitePrivacy,
                    });
                }
            })
            .catch(requestError => {
                if (active) setError(requestError instanceof Error ? requestError.message : 'Could not load privacy settings.');
            })
            .finally(() => {
                if (active) setLoading(false);
            });

        return () => {
            active = false;
        };
    }, [isGuest]);

    const updateSetting = async <K extends keyof PrivacyValues>(key: K, value: PrivacyValues[K]) => {
        const previous = settings;
        const updated = { ...settings, [key]: value };
        setSettings(updated);
        setSaving(true);
        setError('');
        setSaved(false);

        try {
            const token = localStorage.getItem('accessToken');
            const response = await fetch(`${getApiUrl()}/api/auth/privacy`, {
                method: 'PATCH',
                credentials: 'include',
                headers: {
                    'Content-Type': 'application/json',
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                },
                body: JSON.stringify({ [key]: value }),
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.message || 'Could not save privacy setting.');

            setSettings({
                lastSeenVisibility: data.lastSeenVisibility || defaults.lastSeenVisibility,
                showOnlineStatus: data.showOnlineStatus !== false,
                dmPrivacy: data.dmPrivacy || defaults.dmPrivacy,
                roomInvitePrivacy: data.roomInvitePrivacy || defaults.roomInvitePrivacy,
            });
            socket.emit('refreshPrivacyPresence');
            setSaved(true);
        } catch (requestError) {
            setSettings(previous);
            setError(requestError instanceof Error ? requestError.message : 'Could not save privacy setting.');
        } finally {
            setSaving(false);
        }
    };

    const selectClass = 'w-full rounded-lg border px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-blue-500';
    const selectStyle = {
        backgroundColor: 'var(--bg-secondary)',
        borderColor: 'var(--border-color)',
        color: 'var(--text-primary)',
    };
    const sectionStyle = {
        borderColor: 'var(--border-color)',
        backgroundColor: 'var(--bg-secondary)',
    };

    if (isGuest) {
        return <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>{t('Sign in to manage privacy settings.')}</p>;
    }

    if (loading) {
        return <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin" style={{ color: 'var(--accent-color)' }} /></div>;
    }

    const settingRow = (
        title: string,
        description: string,
        value: string,
        options: Array<{ value: string; label: string }>,
        onChange: (value: string) => void,
    ) => (
        <label className="block space-y-1.5">
            <span className="block text-sm font-medium" style={{ color: 'var(--text-primary)' }}>{t(title)}</span>
            <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>{t(description)}</span>
            <select
                className={selectClass}
                style={selectStyle}
                value={value}
                disabled={saving}
                onChange={event => onChange(event.target.value)}
            >
                {options.map(option => <option key={option.value} value={option.value}>{t(option.label)}</option>)}
            </select>
        </label>
    );

    return (
        <div className="space-y-4">
            {error && <p role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-500">{error}</p>}
            {saved && <p role="status" className="text-xs text-green-600 dark:text-green-400">{t('Privacy settings saved.')}</p>}

            <section className="space-y-4 rounded-xl border p-4" style={sectionStyle}>
                {settingRow(
                    'Last Seen',
                    'Choose who can see when you were last active.',
                    settings.lastSeenVisibility,
                    [{ value: 'everyone', label: 'Everyone' }, { value: 'nobody', label: 'Nobody' }],
                    value => void updateSetting('lastSeenVisibility', value as PrivacyValues['lastSeenVisibility']),
                )}
                {settingRow(
                    'Online Status',
                    'Show or hide your online indicator.',
                    settings.showOnlineStatus ? 'show' : 'hide',
                    [{ value: 'show', label: 'Show' }, { value: 'hide', label: 'Hide' }],
                    value => void updateSetting('showOnlineStatus', value === 'show'),
                )}
                {settingRow(
                    'Who Can Message Me (DM)',
                    'Choose who can start a direct message or send you one.',
                    settings.dmPrivacy,
                    [
                        { value: 'everyone', label: 'Everyone' },
                        { value: 'friends', label: 'Friends' },
                        { value: 'nobody', label: 'Nobody' },
                    ],
                    value => void updateSetting('dmPrivacy', value as PrivacyValues['dmPrivacy']),
                )}
                {settingRow(
                    'Who Can Add Me to Rooms',
                    'Choose who can invite you to join a room.',
                    settings.roomInvitePrivacy,
                    [{ value: 'everyone', label: 'Everyone' }, { value: 'friends', label: 'Friends' }],
                    value => void updateSetting('roomInvitePrivacy', value as PrivacyValues['roomInvitePrivacy']),
                )}
            </section>

            <section className="space-y-3 rounded-xl border p-4" style={sectionStyle}>
                <div>
                    <h5 className="font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Blocked Users')}</h5>
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{t('Blocked users cannot send you direct messages.')}</p>
                </div>
                {blockedUsers.length === 0 ? (
                    <p className="py-2 text-sm" style={{ color: 'var(--text-muted)' }}>{t('You have no blocked users.')}</p>
                ) : (
                    <ul className="space-y-2">
                        {blockedUsers.map(username => (
                            <li key={username} className="flex items-center justify-between gap-3 rounded-lg border p-3" style={{ borderColor: 'var(--border-color)' }}>
                                <span className="truncate text-sm font-medium" style={{ color: 'var(--text-primary)' }}>{username}</span>
                                <button
                                    type="button"
                                    onClick={() => onUnblockUser?.(username)}
                                    className="flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-green-700 hover:bg-green-500/10 dark:text-green-400"
                                    disabled={!onUnblockUser}
                                >
                                    <UserRoundX className="h-4 w-4" />
                                    {t('Unblock')}
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
            </section>
        </div>
    );
}

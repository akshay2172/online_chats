import { useEffect, useState } from 'react';
import { Bell, Loader2 } from 'lucide-react';
import { useLanguageRegion } from '../pages/_app';

export type MessageNotificationMode = 'all' | 'mentions_and_dms' | 'nothing';

interface NotificationSettingsProps {
    isGuest: boolean;
    onModeChange: (mode: MessageNotificationMode) => void;
}

const API_BASE_URL = (
    process.env.NEXT_PUBLIC_API_URL ||
    process.env.NEXT_PUBLIC_SOCKET_URL ||
    'http://localhost:3001'
).replace(/\/+$/, '');

const options: Array<{ value: MessageNotificationMode; label: string; description: string }> = [
    { value: 'all', label: 'All messages', description: 'Alert me about room messages, mentions, and direct messages.' },
    { value: 'mentions_and_dms', label: 'Mentions and direct messages only', description: 'Alert me only when someone mentions me or sends me a direct message.' },
    { value: 'nothing', label: 'Nothing', description: 'Do not alert me about messages, mentions, or direct messages.' },
];

const isNotificationMode = (value: unknown): value is MessageNotificationMode =>
    value === 'all' || value === 'mentions_and_dms' || value === 'nothing';

export default function NotificationSettings({ isGuest, onModeChange }: NotificationSettingsProps) {
    const { t } = useLanguageRegion();
    const [mode, setMode] = useState<MessageNotificationMode>('all');
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('default');

    useEffect(() => {
        if (typeof window !== 'undefined') {
            setPermission('Notification' in window ? window.Notification.permission : 'unsupported');
        }

        if (isGuest) {
            setLoading(false);
            return;
        }

        let active = true;
        const token = localStorage.getItem('accessToken');
        fetch(`${API_BASE_URL}/api/auth/notification-settings`, {
            credentials: 'include',
            headers: token ? { Authorization: `Bearer ${token}` } : {},
            cache: 'no-store',
        })
            .then(async response => {
                const data = await response.json();
                if (!response.ok) throw new Error(data.message || 'Could not load notification settings.');
                const loadedMode = isNotificationMode(data.notificationMode) ? data.notificationMode : 'all';
                if (active) {
                    setMode(loadedMode);
                    onModeChange(loadedMode);
                }
            })
            .catch(requestError => {
                if (active) setError(requestError instanceof Error ? requestError.message : 'Could not load notification settings.');
            })
            .finally(() => {
                if (active) setLoading(false);
            });

        return () => {
            active = false;
        };
    }, [isGuest, onModeChange]);

    const updateMode = async (nextMode: MessageNotificationMode) => {
        const previousMode = mode;
        setMode(nextMode);
        onModeChange(nextMode);
        setSaving(true);
        setError('');

        try {
            const token = localStorage.getItem('accessToken');
            const response = await fetch(`${API_BASE_URL}/api/auth/notification-settings`, {
                method: 'PATCH',
                credentials: 'include',
                headers: {
                    'Content-Type': 'application/json',
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                },
                body: JSON.stringify({ notificationMode: nextMode }),
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.message || 'Could not save notification setting.');

            const savedMode = isNotificationMode(data.notificationMode) ? data.notificationMode : nextMode;
            setMode(savedMode);
            onModeChange(savedMode);
        } catch (requestError) {
            setMode(previousMode);
            onModeChange(previousMode);
            setError(requestError instanceof Error ? requestError.message : 'Could not save notification setting.');
        } finally {
            setSaving(false);
        }
    };

    const enableBrowserNotifications = async () => {
        if (!('Notification' in window)) {
            setPermission('unsupported');
            return;
        }
        try {
            const nextPermission = await window.Notification.requestPermission();
            setPermission(nextPermission);
        } catch {
            setError('Could not request browser notification permission.');
        }
    };

    if (isGuest) {
        return <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{t('Sign in to save notification preferences.')}</p>;
    }

    if (loading) {
        return <div className="flex items-center gap-2 text-sm" style={{ color: 'var(--text-muted)' }}><Loader2 className="w-4 h-4 animate-spin" /> {t('Loading settings...')}</div>;
    }

    return (
        <div className="space-y-4">
            <div className="space-y-2">
                {options.map(option => (
                    <label
                        key={option.value}
                        className="flex gap-3 p-3 rounded-lg border cursor-pointer"
                        style={{
                            borderColor: mode === option.value ? 'var(--accent-color)' : 'var(--border-color)',
                            backgroundColor: 'var(--bg-secondary)',
                        }}
                    >
                        <input
                            type="radio"
                            name="message-notification-mode"
                            value={option.value}
                            checked={mode === option.value}
                            disabled={saving}
                            onChange={() => updateMode(option.value)}
                            className="mt-1 accent-blue-600"
                        />
                        <span>
                            <span className="block text-sm font-medium" style={{ color: 'var(--text-primary)' }}>{t(option.label)}</span>
                            <span className="block text-xs mt-1" style={{ color: 'var(--text-muted)' }}>{t(option.description)}</span>
                        </span>
                    </label>
                ))}
            </div>

            <div className="rounded-lg border p-3 space-y-2" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-primary)' }}>
                <div className="flex items-center gap-2">
                    <Bell className="w-4 h-4" style={{ color: 'var(--accent-color)' }} />
                    <p className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>{t('Browser alerts')}</p>
                </div>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    {t('Browser alerts appear when the app is in the background. In-app mention alerts and unread counts remain separate.')}
                </p>
                {permission === 'default' && (
                    <button
                        type="button"
                        onClick={enableBrowserNotifications}
                        className="text-xs font-medium px-3 py-1.5 rounded-lg text-white"
                        style={{ backgroundColor: 'var(--accent-color)' }}
                    >
                        {t('Enable browser alerts')}
                    </button>
                )}
                {permission === 'granted' && <p className="text-xs text-green-600">{t('Browser alerts are enabled.')}</p>}
                {permission === 'denied' && <p className="text-xs text-amber-600">{t('Browser alerts are blocked in your browser settings.')}</p>}
                {permission === 'unsupported' && <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{t('This browser does not support browser alerts.')}</p>}
            </div>

            {saving && <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{t('Saving...')}</p>}
            {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
        </div>
    );
}

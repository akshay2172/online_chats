import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useLanguageRegion } from '../pages/_app';
import {
    LANGUAGE_OPTIONS,
    TIME_ZONE_OPTIONS,
    normalizeLanguageRegionPreferences,
    type LanguageRegionPreferences,
} from '../utils/language-region';

interface LanguageRegionSettingsProps {
    isGuest: boolean;
}

const API_BASE_URL = (
    process.env.NEXT_PUBLIC_API_URL ||
    process.env.NEXT_PUBLIC_SOCKET_URL ||
    'http://localhost:3001'
).replace(/\/+$/, '');

export default function LanguageRegionSettings({ isGuest }: LanguageRegionSettingsProps) {
    const { preferences, updatePreferences, t } = useLanguageRegion();
    const [loading, setLoading] = useState(!isGuest);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        if (isGuest) {
            setLoading(false);
            return;
        }

        let active = true;
        const token = localStorage.getItem('accessToken');
        fetch(`${API_BASE_URL}/api/auth/language-region`, {
            credentials: 'include',
            headers: token ? { Authorization: `Bearer ${token}` } : {},
            cache: 'no-store',
        })
            .then(async response => {
                const data = await response.json();
                if (!response.ok) throw new Error(data.message || 'Could not load language and region preferences.');
                if (active) updatePreferences(normalizeLanguageRegionPreferences(data));
            })
            .catch(requestError => {
                if (active) setError(requestError instanceof Error ? requestError.message : 'Could not load language and region preferences.');
            })
            .finally(() => {
                if (active) setLoading(false);
            });

        return () => {
            active = false;
        };
    }, [isGuest, updatePreferences]);

    const save = async (nextPreferences: LanguageRegionPreferences) => {
        const previousPreferences = preferences;
        updatePreferences(nextPreferences);
        setSaving(true);
        setError('');

        try {
            if (!isGuest) {
                const token = localStorage.getItem('accessToken');
                const response = await fetch(`${API_BASE_URL}/api/auth/language-region`, {
                    method: 'PATCH',
                    credentials: 'include',
                    headers: {
                        'Content-Type': 'application/json',
                        ...(token ? { Authorization: `Bearer ${token}` } : {}),
                    },
                    body: JSON.stringify(nextPreferences),
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.message || 'Could not save language and region preferences.');
                updatePreferences(normalizeLanguageRegionPreferences(data));
            }
        } catch (requestError) {
            updatePreferences(previousPreferences);
            setError(requestError instanceof Error ? requestError.message : 'Could not save language and region preferences.');
        } finally {
            setSaving(false);
        }
    };

    const updateField = <K extends keyof LanguageRegionPreferences>(
        key: K,
        value: LanguageRegionPreferences[K],
    ) => save({ ...preferences, [key]: value });

    if (loading) {
        return <div className="flex items-center gap-2 text-sm" style={{ color: 'var(--text-muted)' }}><Loader2 className="w-4 h-4 animate-spin" /> {t('Loading...')}</div>;
    }

    const labelClass = 'block text-sm font-medium mb-1.5';
    const selectClass = 'w-full rounded-lg border px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60';
    const selectStyle = {
        backgroundColor: 'var(--bg-secondary)',
        borderColor: 'var(--border-color)',
        color: 'var(--text-primary)',
    };

    return (
        <div className="space-y-4">
            <label className="block">
                <span className={labelClass} style={{ color: 'var(--text-primary)' }}>{t('Language')}</span>
                <select
                    value={preferences.language}
                    disabled={saving}
                    onChange={event => updateField('language', event.target.value as LanguageRegionPreferences['language'])}
                    className={selectClass}
                    style={selectStyle}
                >
                    {LANGUAGE_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
            </label>

            <label className="block">
                <span className={labelClass} style={{ color: 'var(--text-primary)' }}>{t('Date Format')}</span>
                <select
                    value={preferences.dateFormat}
                    disabled={saving}
                    onChange={event => updateField('dateFormat', event.target.value as LanguageRegionPreferences['dateFormat'])}
                    className={selectClass}
                    style={selectStyle}
                >
                    <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                    <option value="MM/DD/YYYY">MM/DD/YYYY</option>
                </select>
            </label>

            <label className="block">
                <span className={labelClass} style={{ color: 'var(--text-primary)' }}>{t('Time Format')}</span>
                <select
                    value={preferences.timeFormat}
                    disabled={saving}
                    onChange={event => updateField('timeFormat', event.target.value as LanguageRegionPreferences['timeFormat'])}
                    className={selectClass}
                    style={selectStyle}
                >
                    <option value="12h">{t('12-hour')}</option>
                    <option value="24h">{t('24-hour')}</option>
                </select>
            </label>

            <div>
                <label className="block">
                    <span className={labelClass} style={{ color: 'var(--text-primary)' }}>{t('Time Zone')}</span>
                    <select
                        value={preferences.timeZoneMode}
                        disabled={saving}
                        onChange={event => updateField('timeZoneMode', event.target.value as LanguageRegionPreferences['timeZoneMode'])}
                        className={selectClass}
                        style={selectStyle}
                    >
                        <option value="automatic">{t('Automatic')}</option>
                        <option value="manual">{t('Manual')}</option>
                    </select>
                </label>
                {preferences.timeZoneMode === 'manual' && (
                    <select
                        aria-label={t('Select time zone')}
                        value={preferences.manualTimeZone}
                        disabled={saving}
                        onChange={event => updateField('manualTimeZone', event.target.value)}
                        className={`${selectClass} mt-2`}
                        style={selectStyle}
                    >
                        {TIME_ZONE_OPTIONS.map(timeZone => <option key={timeZone} value={timeZone}>{timeZone.replace(/_/g, ' ')}</option>)}
                    </select>
                )}
            </div>

            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {t('Language changes apply to the interface only. Messages from other users remain as written.')}
            </p>
            {isGuest && <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{t('Sign in to sync these settings across devices.')}</p>}
            {saving && <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{t('Saving...')}</p>}
            {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
        </div>
    );
}

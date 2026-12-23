import PasswordInput from './PasswordInput';
import { FormEvent, useEffect, useState } from 'react';
import { CheckCircle, Loader2, Mail, ShieldAlert, Trash2 } from 'lucide-react';
import { useLanguageRegion } from '../pages/_app';

interface AccountDetails {
    username: string;
    displayName: string;
    email: string;
    isVerified: boolean;
}

interface AccountSettingsProps {
    isGuest: boolean;
    onUsernameChanged?: (username: string) => Promise<void>;
    onDisplayNameChanged?: (displayName: string) => void;
}

const getApiUrl = () => (
    process.env.NEXT_PUBLIC_API_URL ||
    process.env.NEXT_PUBLIC_SOCKET_URL ||
    'http://localhost:3001'
).replace(/\/+$/, '');

export default function AccountSettings({
    isGuest,
    onUsernameChanged,
    onDisplayNameChanged,
}: AccountSettingsProps) {
    const { t } = useLanguageRegion();
    const [account, setAccount] = useState<AccountDetails | null>(null);
    const [loading, setLoading] = useState(true);
    const [busyAction, setBusyAction] = useState('');
    const [error, setError] = useState('');
    const [message, setMessage] = useState('');
    const [displayName, setDisplayName] = useState('');
    const [username, setUsername] = useState('');
    const [usernamePassword, setUsernamePassword] = useState('');
    const [email, setEmail] = useState('');
    const [emailPassword, setEmailPassword] = useState('');
    const [verificationCode, setVerificationCode] = useState('');
    const [currentPassword, setCurrentPassword] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [deletePassword, setDeletePassword] = useState('');
    const [deleteConfirmation, setDeleteConfirmation] = useState('');

    const request = async (path: string, method = 'GET', body?: Record<string, string>) => {
        const token = localStorage.getItem('accessToken');
        const response = await fetch(`${getApiUrl()}${path}`, {
            method,
            credentials: 'include',
            headers: {
                ...(body ? { 'Content-Type': 'application/json' } : {}),
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || 'Account request failed.');
        return data;
    };

    useEffect(() => {
        if (isGuest) {
            setLoading(false);
            return;
        }

        let active = true;
        request('/api/auth/account')
            .then((data: AccountDetails) => {
                if (!active) return;
                setAccount(data);
                setDisplayName(data.displayName);
                setUsername(data.username);
                setEmail(data.email);
            })
            .catch((requestError: unknown) => {
                if (active) setError(requestError instanceof Error ? requestError.message : 'Could not load account settings.');
            })
            .finally(() => {
                if (active) setLoading(false);
            });

        return () => {
            active = false;
        };
    }, [isGuest]);

    const runAction = async (action: string, operation: () => Promise<void>) => {
        setBusyAction(action);
        setError('');
        setMessage('');
        try {
            await operation();
        } catch (requestError) {
            setError(requestError instanceof Error ? requestError.message : 'Account request failed.');
        } finally {
            setBusyAction('');
        }
    };

    const saveDisplayName = (event: FormEvent) => {
        event.preventDefault();
        void runAction('displayName', async () => {
            const data = await request('/api/auth/account', 'PATCH', { displayName });
            setAccount(data);
            setDisplayName(data.displayName);
            localStorage.setItem('displayName', data.displayName);
            onDisplayNameChanged?.(data.displayName);
            setMessage('Display name updated.');
        });
    };

    const saveUsername = (event: FormEvent) => {
        event.preventDefault();
        void runAction('username', async () => {
            const data = await request('/api/auth/account', 'PATCH', {
                username,
                currentPassword: usernamePassword,
            });
            setAccount(data);
            setUsername(data.username);
            setUsernamePassword('');
            if (data.username !== localStorage.getItem('username')) {
                localStorage.setItem('username', data.username);
                if (onUsernameChanged) await onUsernameChanged(data.username);
                else window.location.reload();
            } else {
                setMessage('Username updated.');
            }
        });
    };

    const saveEmail = (event: FormEvent) => {
        event.preventDefault();
        void runAction('email', async () => {
            const data = await request('/api/auth/account', 'PATCH', {
                email,
                currentPassword: emailPassword,
            });
            setAccount(data);
            setEmail(data.email);
            setEmailPassword('');
            setVerificationCode('');
            setMessage(data.isVerified
                ? 'Email address updated.'
                : 'Email address updated. Verify the new address below.');
        });
    };

    const sendVerificationCode = () => {
        void runAction('sendVerification', async () => {
            const data = await request('/api/auth/email-verification/send-otp', 'POST');
            setMessage(data.message || 'A verification code has been sent to your email address.');
        });
    };

    const verifyEmail = (event: FormEvent) => {
        event.preventDefault();
        void runAction('verifyEmail', async () => {
            const data = await request('/api/auth/email-verification/verify-otp', 'POST', { otp: verificationCode });
            setAccount(current => current ? { ...current, isVerified: true } : current);
            setVerificationCode('');
            setMessage(data.message || 'Email address verified.');
        });
    };

    const changePassword = (event: FormEvent) => {
        event.preventDefault();
        if (newPassword !== confirmPassword) {
            setError('The new passwords do not match.');
            return;
        }
        void runAction('password', async () => {
            const data = await request('/api/auth/change-password', 'POST', {
                currentPassword,
                newPassword,
            });
            setMessage(data.message || 'Password changed. Please sign in again.');
            window.setTimeout(() => {
                localStorage.clear();
                window.location.replace('/');
            }, 1200);
        });
    };

    const deleteAccount = (event: FormEvent) => {
        event.preventDefault();
        if (deleteConfirmation !== 'DELETE') {
            setError('Type DELETE to confirm account deletion.');
            return;
        }
        void runAction('delete', async () => {
            await request('/api/auth/account', 'DELETE', { password: deletePassword });
            setMessage('Account deleted. Redirecting…');
            window.setTimeout(() => {
                localStorage.clear();
                window.location.replace('/');
            }, 900);
        });
    };

    if (isGuest) {
        return <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>{t('Sign in to manage account settings.')}</p>;
    }

    if (loading) {
        return <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin" style={{ color: 'var(--accent-color)' }} /></div>;
    }

    if (!account) {
        return <p className="text-sm text-red-500">{error || t('Account settings could not be loaded.')}</p>;
    }

    const inputClass = 'w-full rounded-lg border px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-blue-500';
    const inputStyle = { backgroundColor: 'var(--bg-secondary)', borderColor: 'var(--border-color)', color: 'var(--text-primary)' };
    const buttonClass = 'rounded-lg px-4 py-2.5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-60';

    return (
        <div className="space-y-5">
            {error && <p role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-500">{error}</p>}
            {message && <p role="status" className="rounded-lg bg-green-500/10 p-3 text-sm text-green-600 dark:text-green-400">{message}</p>}

            <section className="space-y-3 rounded-xl border p-4" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
                <div>
                    <h5 className="font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Display Name')}</h5>
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{t('Change the name visible to other users.')}</p>
                </div>
                <form onSubmit={saveDisplayName} className="flex gap-2">
                    <input aria-label={t('Display name')} className={inputClass} style={inputStyle} value={displayName} maxLength={50} required onChange={event => setDisplayName(event.target.value)} />
                    <button className={buttonClass} style={{ backgroundColor: 'var(--accent-color)' }} disabled={!!busyAction}>
                        {busyAction === 'displayName' ? <Loader2 className="h-4 w-4 animate-spin" /> : t('Save')}
                    </button>
                </form>
            </section>

            <section className="space-y-3 rounded-xl border p-4" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
                <div>
                    <h5 className="font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Username')}</h5>
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{t('Your unique username identifies you across the site.')}</p>
                </div>
                <form onSubmit={saveUsername} className="space-y-2">
                    <input aria-label={t('Username')} className={inputClass} style={inputStyle} value={username} minLength={3} maxLength={30} pattern="[A-Za-z0-9_-]+" required onChange={event => setUsername(event.target.value)} />
                    <PasswordInput aria-label={t('Current password to change username')} className={inputClass} style={inputStyle} showLabel={t('Show password')} hideLabel={t('Hide password')} autoComplete="current-password" placeholder={t('Current password')} value={usernamePassword} required onChange={event => setUsernamePassword(event.target.value)} />
                    <button className={buttonClass} style={{ backgroundColor: 'var(--accent-color)' }} disabled={!!busyAction}>
                        {busyAction === 'username' ? <Loader2 className="h-4 w-4 animate-spin" /> : t('Change username')}
                    </button>
                </form>
            </section>

            <section className="space-y-3 rounded-xl border p-4" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
                <div className="flex items-start justify-between gap-2">
                    <div>
                        <h5 className="font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Email Address')}</h5>
                        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{t('View or change your registered email.')}</p>
                    </div>
                    <span className={`flex items-center gap-1 text-xs ${account.isVerified ? 'text-green-600' : 'text-amber-600'}`}>
                        {account.isVerified ? <CheckCircle className="h-4 w-4" /> : <Mail className="h-4 w-4" />}
                        {account.isVerified ? t('Verified') : t('Not verified')}
                    </span>
                </div>
                <form onSubmit={saveEmail} className="space-y-2">
                    <input aria-label={t('Email address')} className={inputClass} style={inputStyle} type="email" autoComplete="email" value={email} required onChange={event => setEmail(event.target.value)} />
                    <PasswordInput aria-label={t('Current password to change email')} className={inputClass} style={inputStyle} showLabel={t('Show password')} hideLabel={t('Hide password')} autoComplete="current-password" placeholder={t('Current password')} value={emailPassword} required onChange={event => setEmailPassword(event.target.value)} />
                    <button className={buttonClass} style={{ backgroundColor: 'var(--accent-color)' }} disabled={!!busyAction}>
                        {busyAction === 'email' ? <Loader2 className="h-4 w-4 animate-spin" /> : t('Save email')}
                    </button>
                </form>
                {!account.isVerified && (
                    <div className="space-y-2 border-t pt-3" style={{ borderColor: 'var(--border-color)' }}>
                        <button type="button" className="text-sm font-medium" style={{ color: 'var(--accent-color)' }} disabled={!!busyAction} onClick={sendVerificationCode}>
                            {busyAction === 'sendVerification' ? t('Sending…') : t('Send verification code')}
                        </button>
                        <form onSubmit={verifyEmail} className="flex gap-2">
                            <input aria-label={t('Email verification code')} className={inputClass} style={inputStyle} inputMode="numeric" maxLength={6} placeholder={t('6-digit code')} value={verificationCode} required onChange={event => setVerificationCode(event.target.value.replace(/\D/g, ''))} />
                            <button className={buttonClass} style={{ backgroundColor: 'var(--accent-color)' }} disabled={!!busyAction || verificationCode.length !== 6}>
                                {busyAction === 'verifyEmail' ? <Loader2 className="h-4 w-4 animate-spin" /> : t('Verify')}
                            </button>
                        </form>
                    </div>
                )}
            </section>

            <section className="space-y-3 rounded-xl border p-4" style={{ borderColor: 'var(--border-color)', backgroundColor: 'var(--bg-secondary)' }}>
                <div>
                    <h5 className="font-semibold" style={{ color: 'var(--text-primary)' }}>{t('Password')}</h5>
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{t('Change your account password. You will need to sign in again.')}</p>
                </div>
                <form onSubmit={changePassword} className="space-y-2">
                    <PasswordInput aria-label={t('Current password')} className={inputClass} style={inputStyle} showLabel={t('Show password')} hideLabel={t('Hide password')} autoComplete="current-password" placeholder={t('Current password')} value={currentPassword} required onChange={event => setCurrentPassword(event.target.value)} />
                    <PasswordInput aria-label={t('New password')} className={inputClass} style={inputStyle} showLabel={t('Show password')} hideLabel={t('Hide password')} autoComplete="new-password" placeholder={t('New password (at least 12 characters)')} minLength={12} value={newPassword} required onChange={event => setNewPassword(event.target.value)} />
                    <PasswordInput aria-label={t('Confirm new password')} className={inputClass} style={inputStyle} showLabel={t('Show password')} hideLabel={t('Hide password')} autoComplete="new-password" placeholder={t('Confirm new password')} minLength={12} value={confirmPassword} required onChange={event => setConfirmPassword(event.target.value)} />
                    <button className={buttonClass} style={{ backgroundColor: 'var(--accent-color)' }} disabled={!!busyAction}>
                        {busyAction === 'password' ? <Loader2 className="h-4 w-4 animate-spin" /> : t('Change password')}
                    </button>
                </form>
            </section>

            <section className="space-y-3 rounded-xl border border-red-500/40 p-4">
                <div className="flex items-center gap-2 text-red-500">
                    <ShieldAlert className="h-5 w-5" />
                    <h5 className="font-semibold">{t('Delete Account')}</h5>
                </div>
                <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                    {t('Permanently delete your account and sign-in details. Existing messages and conversation history will be preserved.')}
                </p>
                <form onSubmit={deleteAccount} className="space-y-2">
                    <PasswordInput aria-label={t('Password to delete account')} className={inputClass} style={inputStyle} showLabel={t('Show password')} hideLabel={t('Hide password')} autoComplete="current-password" placeholder={t('Current password')} value={deletePassword} required onChange={event => setDeletePassword(event.target.value)} />
                    <input aria-label={t('Type DELETE to confirm')} className={inputClass} style={inputStyle} value={deleteConfirmation} placeholder={t('Type DELETE to confirm')} required onChange={event => setDeleteConfirmation(event.target.value)} />
                    <button className={`${buttonClass} flex items-center gap-2 bg-red-600 hover:bg-red-700`} disabled={!!busyAction}>
                        {busyAction === 'delete' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                        {t('Delete Account Permanently')}
                    </button>
                </form>
            </section>
        </div>
    );
}

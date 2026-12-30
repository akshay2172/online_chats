import PasswordInput from '../components/PasswordInput';
// frontend/pages/index.tsx - WITH AUTHENTICATION
import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/router';
import Landing from '../components/Landing';
import OrbitMark from '../components/OrbitMark';
import { disconnectSocket, restoreAuthenticatedSession } from '../utils/socket';

type ToastTone = 'success' | 'error';

function authError(status: number, fallback: string) {
  if (status === 429) return 'Too many requests. Please wait before trying again.';
  if (status >= 500) return 'Service temporarily unavailable. Please try again later.';
  return fallback;
}

const countries = [
  { name: 'United States', code: 'US', flag: '🇺🇸' },
  { name: 'United Kingdom', code: 'GB', flag: '🇬🇧' },
  { name: 'Canada', code: 'CA', flag: '🇨🇦' },
  { name: 'Australia', code: 'AU', flag: '🇦🇺' },
  { name: 'India', code: 'IN', flag: '🇮🇳' },
  { name: 'Germany', code: 'DE', flag: '🇩🇪' },
  { name: 'France', code: 'FR', flag: '🇫🇷' },
  { name: 'Japan', code: 'JP', flag: '🇯🇵' },
  { name: 'China', code: 'CN', flag: '🇨🇳' },
  { name: 'Brazil', code: 'BR', flag: '🇧🇷' },
  { name: 'Mexico', code: 'MX', flag: '🇲🇽' },
  { name: 'Spain', code: 'ES', flag: '🇪🇸' },
  { name: 'Italy', code: 'IT', flag: '🇮🇹' },
  { name: 'Russia', code: 'RU', flag: '🇷🇺' },
  { name: 'South Korea', code: 'KR', flag: '🇰🇷' },
  { name: 'Singapore', code: 'SG', flag: '🇸🇬' },
  { name: 'UAE', code: 'AE', flag: '🇦🇪' },
  { name: 'Saudi Arabia', code: 'SA', flag: '🇸🇦' },
  { name: 'Pakistan', code: 'PK', flag: '🇵🇰' },
  { name: 'Bangladesh', code: 'BD', flag: '🇧🇩' },
  { name: 'Sri Lanka', code: 'LK', flag: '🇱🇰' },
  { name: 'Other', code: 'GL', flag: '🌍' },
];

export default function Home() {
  const [view, setView] = useState<'choice' | 'guest' | 'login' | 'signup' | 'otp' | 'forgot-password' | 'reset-password'>('choice');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [gender, setGender] = useState('');
  const [country, setCountry] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [toasts, setToasts] = useState<{ id: number; text: string; tone: ToastTone }[]>([]);

  // OTP State
  const [otpCode, setOtpCode] = useState('');
  const [otpUserId, setOtpUserId] = useState('');
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [resetOtp, setResetOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const router = useRouter();
  const redirectQuery = router.query.redirect;
  const redirectPath = typeof redirectQuery === 'string' && /^\/invite\/[A-Za-z0-9_-]+$/.test(redirectQuery)
    ? redirectQuery
    : typeof router.query.profile === 'string' && /^[A-Za-z0-9_-]{1,50}$/.test(router.query.profile)
      ? '/room/general?profile=' + encodeURIComponent(router.query.profile)
      : null;
  const [appealing, setAppealing] = useState(false);
  const [reason, setReason] = useState('');
  const [appealResult, setAppealResult] = useState('');
  const [profileLoginRequired, setProfileLoginRequired] = useState(false);
  const openingProfile = redirectPath?.startsWith('/room/general?profile=') && router.query.appeal !== '1';
  const trimmedUsername = username.trim();
  const isUsernameValid = /^[A-Za-z0-9_-]{3,30}$/.test(trimmedUsername)
    && (isLoggedIn || trimmedUsername.length <= 20);
  const canJoinRoom = isUsernameValid && Boolean(gender) && Boolean(country);

  const toastId = useRef(0);
  const addToast = (text: string, tone: ToastTone = 'error') => {
    const id = ++toastId.current;
    setToasts(prev => [...prev.filter(t => t.text !== text), { id, text, tone }]);
    setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), 4000);
  };

  // Handle OTP Cooldown Timer
  useEffect(() => {
    let timer: NodeJS.Timeout;
    if (otpCooldown > 0) {
      timer = setInterval(() => setOtpCooldown(c => c - 1), 1000);
    }
    return () => clearInterval(timer);
  }, [otpCooldown]);

  // Check if user is already logged in
  useEffect(() => {
    if (!router.isReady) return;
    if (router.query.appeal === '1') {
      setAppealing(true);
      setView('login');
      return;
    }
    let active = true;
    const savedUsername = localStorage.getItem('username');
    void (async () => {
      // Render cached identity while the refresh cookie is checked, then use
      // the backend response as the authoritative account state.
      if (savedUsername) {
        setUsername(savedUsername);
        setGender(localStorage.getItem('gender') || 'other');
        setCountry(localStorage.getItem('country') || 'Unknown');
        setIsLoggedIn(true);
        setView('guest');
      }

      const status = await restoreAuthenticatedSession();
      if (!active) return;
      const restoredUsername = localStorage.getItem('username');
      if (status === 'ok' && restoredUsername) {
        setUsername(restoredUsername);
        setGender(localStorage.getItem('gender') || 'other');
        setCountry(localStorage.getItem('country') || 'Unknown');
        setIsLoggedIn(true);
        setView('guest');
        if (redirectPath) void router.replace(redirectPath).catch(() => {
          if (active) setProfileLoginRequired(true);
        });
      } else if (status === 'expired') {
        if (openingProfile) setProfileLoginRequired(true);
        localStorage.removeItem('registeredSession');
        localStorage.removeItem('username');
        setUsername('');
        setIsLoggedIn(false);
        setView(redirectPath ? 'login' : 'choice');
      } else if (redirectPath && (!savedUsername || openingProfile)) {
        if (openingProfile) setProfileLoginRequired(true);
        setView('login');
      }
    })();
    return () => { active = false; };
  }, [router.isReady, redirectPath, router.query.appeal, openingProfile]);

  // Save a login reply and open the general room.
  const applyLoginData = (data: any) => {
    localStorage.setItem('registeredSession', 'true');
    localStorage.removeItem('avatar');
    localStorage.setItem('username', data.username);
    const genderVal = data.gender || 'other';
    const countryVal = data.country || 'Unknown';
    localStorage.setItem('gender', genderVal);
    localStorage.setItem('country', countryVal);
    if (data.avatar) localStorage.setItem('avatar', data.avatar);
    if (data.bio) localStorage.setItem('bio', data.bio);
    if (data.displayName) localStorage.setItem('displayName', data.displayName);
    if (data.isVerified !== undefined) localStorage.setItem('isVerified', String(data.isVerified));

    if (!data.isVerified && data.userId) {
      setOtpUserId(data.userId);
    }

    setUsername(data.username);
    setGender(genderVal);
    setCountry(countryVal);
    setIsLoggedIn(true);

    if (redirectPath) {
      void router.push(redirectPath);
    } else {
      void router.push('/room/general');
    }
  };

  const requestAppeal = async (submit: boolean) => {
    if (isLoading) return;
    if (!email.trim() || !password) return setAppealResult('Enter your account email and password.');
    if (submit && !reason.trim()) return setAppealResult('Explain why the ban should be reviewed.');
    setIsLoading(true);
    setAppealResult('');
    try {
      const response = await fetch(process.env.NEXT_PUBLIC_API_URL + '/api/auth/appeal', {
        method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, ...(submit ? { reason: reason.trim() } : {}) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(typeof data.message === 'string' ? data.message : 'Unable to process this request.');
      const labels: Record<string, string> = {
        none: 'No appeal found.', stale: 'This appeal is no longer actionable.', pending: 'Your appeal is awaiting review.',
        approved: 'Appeal approved. You can log in again.', rejected: 'Appeal rejected.',
      };
      setAppealResult([data.active ? 'Platform ban active.' : 'No active platform ban.', labels[data.status], data.note].filter(Boolean).join(' '));
      if (submit) setReason('');
    } catch (error) {
      setAppealResult(error instanceof Error ? error.message : 'Unable to reach the server.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleLogin = async () => {
    // Disconnect any existing socket connection from a previous account  
    disconnectSocket();
    setIsLoading(true);
    try {
      const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email, password }),
      });

      if (response.ok) {
        const data = await response.json();
        applyLoginData(data);
      } else {
        if (response.status === 403 && /permanently banned/i.test((await response.json()).message || '')) {
          setAppealing(true);
          setAppealResult('Your account is permanently banned. You can request a review below.');
          return;
        }
        addToast(authError(response.status, 'Login failed. Check your email and password.'));
      }
    } catch (error) {
      addToast('Login error. Please check your connection.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSignup = async () => {
    if (!username || !email || !password || !gender || !country) {
      addToast('Please fill all fields');
      return;
    }
    
    if (username.length < 3) {
      addToast('Username must be at least 3 characters');
      return;
    }
    
    if (password.length < 12) {
      addToast('Password must be at least 12 characters');
      return;
    }
    
    if (!email.includes('@') || !email.includes('.')) {
      addToast('Please enter a valid email address');
      return;
    }

    setIsLoading(true);
    try {
      const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/api/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username,
          email,
          password,
          gender,
          country,
          displayName: displayName || username,
        }),
      });

      if (response.ok) {
        const data = await response.json();
        addToast('Account created! You can now login. Verify your email anytime for full access.', 'success');
        setOtpUserId(data.userId); 
        setView('login');
        setPassword(''); // Clear password
      } else {
        addToast(authError(response.status, 'Could not create your account. Check your details and try again.'));
      }
    } catch (error) {
      addToast('Signup error. Please check your connection.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (!otpCode || otpCode.length !== 6) {
      addToast('Please enter a valid 6-digit code');
      return;
    }

    setIsLoading(true);
    try {
      const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/api/auth/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: otpUserId, otp: otpCode }),
      });

      if (response.ok) {
        addToast('Email verified successfully! Please login.', 'success');
        setView('login');
      } else {
        addToast(authError(response.status, 'Could not verify the code. Check it and try again.'));
      }
    } catch (error) {
      addToast('Error verifying code. Please check your connection.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSendOtpFromLogin = async () => {  
    if (!otpUserId) {  
      addToast('Please login first to verify your email.');  
      return;  
    }  
    setIsLoading(true);  
    try {  
      const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/api/auth/send-otp`, {  
        method: 'POST',  
        headers: { 'Content-Type': 'application/json' },  
        body: JSON.stringify({ userId: otpUserId }),  
      });  

      if (response.ok) {  
        addToast('Verification code sent to your email.', 'success');
        setOtpCooldown(60);
        setView('otp');
      } else {  

        addToast(authError(response.status, 'Failed to send verification code.'));
      }  
    } catch (error) {  
      addToast('Error sending verification code.');  
    } finally {  
      setIsLoading(false);  
    }  
  };

  const handleResendOtp = async () => {
    if (otpCooldown > 0) return;

    setIsLoading(true);
    try {
      const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/api/auth/resend-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: otpUserId }),
      });

      if (response.ok) {
        addToast('A new code has been sent to your email.', 'success');
        setOtpCooldown(60);
      } else {
        addToast(authError(response.status, 'Could not resend the code. Please try again later.'));
        if (response.status === 429 || /wait/i.test(String((await response.json().catch(() => null))?.message ?? ''))) {
          setOtpCooldown(60);
        }
      }
    } catch (error) {
      addToast('Error resending code. Please check your connection.');
    } finally {
      setIsLoading(false);
    }
  };

  const requestPasswordReset = async () => {
    const resetEmail = email.trim();
    if (!resetEmail) {
      addToast('Enter the email address for your account.');
      return;
    }
    setIsLoading(true);
    try {
      const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/api/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: resetEmail }),
      });

      if (!response.ok) {
        addToast(authError(response.status, 'Could not request a reset code. Please try again.'));
        return;
      }
      setEmail(resetEmail);
      setResetOtp('');
      setOtpCooldown(60);
      setView('reset-password');
      addToast('If an account exists for that email, a reset code has been sent.', 'success');
    } catch {
      addToast('Could not request a reset code. Please check your connection.');
    } finally {
      setIsLoading(false);
    }
  };

  const submitPasswordReset = async () => {
    if (resetOtp.length !== 6) {
      addToast('Enter the 6-digit code from your email.');
      return;
    }
    if (newPassword.length < 12) {
      addToast('Your new password must be at least 12 characters long.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      addToast('The new passwords do not match.');
      return;
    }

    setIsLoading(true);
    try {
      const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/api/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, otp: resetOtp, newPassword }),
      });

      if (!response.ok) {
        addToast(authError(response.status, 'Could not reset your password. Check the code and try again.'));
        return;
      }
      setPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setResetOtp('');
      setView('login');
      addToast('Password reset. Log in with your new password.', 'success');
    } catch {
      addToast('Could not reset your password. Please check your connection.');
    } finally {
      setIsLoading(false);
    }
  };

  const joinRoom = () => {
    if (!isUsernameValid) return addToast('Username must be 3-20 characters and use only letters, numbers, underscores, or hyphens.');
    if (!gender) return addToast('Please select your gender');
    if (!country) return addToast('Please select your country');

    // Guest identity stays in tab-scoped storage, not in the URL.
    try {
      window.sessionStorage.setItem('guestIdentity', JSON.stringify({
        username: trimmedUsername,
        gender,
        country,
      }));
    } catch {
      // Session storage can be unavailable; the room page then asks to join again.
    }
    void router.push('/room/general');
  };

  const handleGuestLogin = async () => {
    // Disconnect any existing socket connection from a previous account  
    disconnectSocket();

    try {
      const response = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/api/auth/logout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
      });
      if (!response.ok) {
        addToast('Could not end the registered session. Please try again before continuing as a guest.');
        return;
      }
    } catch {
      addToast('Could not reach the server to end the registered session. Please try again when connected.');
      return;
    }

    // Clear any previous registered user session data so guest doesn't inherit identity
    localStorage.removeItem('accessToken');
    localStorage.removeItem('refreshToken');
    localStorage.removeItem('registeredSession');
    try { window.sessionStorage.removeItem('guestIdentity'); } catch { /* ignore */ }
    try { window.sessionStorage.removeItem('guestSession'); } catch { /* ignore */ }
    localStorage.removeItem('username');
    localStorage.removeItem('gender');
    localStorage.removeItem('country');
    localStorage.removeItem('avatar');
    localStorage.removeItem('bio');
    localStorage.removeItem('displayName');
    localStorage.removeItem('status');
    localStorage.removeItem('age');

    setUsername('');
    setGender('other');
    setCountry('');
    setIsLoggedIn(false);
    setView('guest');
  };

  const toastStack = (
    <div className="fixed inset-x-4 top-4 z-50 flex flex-col items-center gap-3 sm:inset-x-auto sm:right-5 sm:items-end" aria-live="polite" aria-atomic="false">
      {toasts.map(toast => (
        <div key={toast.id} role="status" className={`w-full max-w-sm rounded-lg border px-4 py-3 text-sm text-white shadow-lg animate-slide-in-right ${toast.tone === 'success' ? 'border-green-400/30 bg-green-700' : 'border-red-400/30 bg-red-600'}`}>
          {toast.text}
        </div>
      ))}
    </div>
  );

  if (openingProfile && !profileLoginRequired) {
    return <main role="status" className="grid min-h-screen place-items-center bg-gray-900 text-white">Opening profile…</main>;
  }

  if (view === 'choice') {
    return (
      <>
        <Landing login={() => setView('login')} signup={() => setView('signup')} guest={handleGuestLogin} />
        {toastStack}
      </>
    );
  }

  // Login Screen
  if (view === 'login') {
    return (
      <div className="orbit-auth min-h-screen flex items-center justify-center overflow-x-hidden bg-gradient-to-br from-gray-900 via-purple-900 to-blue-900">
        <div className="relative max-w-md w-full px-4">
          <div className="absolute -inset-4 bg-gradient-to-r from-blue-600 to-purple-600 rounded-3xl blur-xl opacity-30"></div>

          <div className="relative bg-gray-900 bg-opacity-90 backdrop-blur-sm p-4 sm:p-9 rounded-2xl shadow-2xl border border-gray-800">
            <div className="text-center mb-8">
              <OrbitMark />
              <h2 className="text-2xl font-bold text-white">{appealing ? 'Appeal a ban' : 'Welcome Back'}</h2>
              <p className="text-gray-400 text-sm mt-2">{appealing ? 'Verify your account to appeal a permanent platform ban or check its status.' : 'Login to your account'}</p>
            </div>

            <form className="space-y-4" onSubmit={e => { e.preventDefault(); void (appealing ? requestAppeal(true) : handleLogin()); }}>
              <label htmlFor="login-email" className="sr-only">Email</label>
              <input
                id="login-email"
                type="email"
                placeholder="Email"
                autoComplete="email"
                required
                className="w-full p-3 rounded-lg bg-gray-800 border border-gray-700 text-white placeholder-gray-500 outline-none focus:ring-2 focus:ring-blue-500"
                value={email}
                onChange={e => setEmail(e.target.value)}
              />
              <label htmlFor="login-password" className="sr-only">Password</label>
              <PasswordInput
                id="login-password"
                placeholder="Password"
                autoComplete="current-password"
                required
                className="w-full p-3 rounded-lg bg-gray-800 border border-gray-700 text-white placeholder-gray-500 outline-none focus:ring-2 focus:ring-blue-500"
                value={password}
                onChange={e => setPassword(e.target.value)}
              />
              {appealing && <>
                <label htmlFor="appeal-reason" className="block text-sm text-white">Why should we reconsider your ban?</label>
                <textarea id="appeal-reason" rows={4} maxLength={2000} required value={reason}
                  onChange={e => setReason(e.target.value)} placeholder="Describe what happened. Do not include your password."
                  className="w-full rounded-lg border border-gray-700 bg-gray-800 p-3 text-white" />
                <p className="text-xs text-gray-400">{reason.length} / 2000</p>
                <p role="status" className="break-words text-sm text-blue-200">{appealResult}</p>
                <button type="button" disabled={isLoading} className="text-sm text-blue-300 underline"
                  onClick={() => void requestAppeal(false)}>Check appeal status</button>
              </>}
              <div className="-mt-2 flex justify-end">
                <button
                  type="button"
                  onClick={() => setView('forgot-password')}
                  className="rounded px-1 py-1 text-sm font-semibold text-blue-300 underline underline-offset-4 hover:text-blue-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-300"
                >
                  Forgot password?
                </button>
              </div>
              <button
                type="submit"
                disabled={isLoading}
                className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isLoading ? 'Please wait…' : appealing ? 'Submit appeal' : 'Login'}
              </button>

              <button type="button" disabled={isLoading} className="w-full text-sm text-blue-300 hover:underline"
                onClick={() => { setAppealing(!appealing); setReason(''); setAppealResult(''); }}>
                {appealing ? 'Return to login' : 'Appeal a ban or check status'}
              </button>
              {otpUserId && (  
                <button  
                  type="button"
                  onClick={handleSendOtpFromLogin}  
                  disabled={isLoading}  
                  className="w-full py-2 text-purple-400 hover:text-purple-300 transition-colors text-sm"  
                >  
                  Verify your email (optional)  
                </button>  
              )}

              <button
                type="button"
                onClick={() => setView('choice')}
                className="w-full py-2 text-gray-400 hover:text-white transition-colors"
              >
                ← Back
              </button>
            </form>
          </div>
        </div>
        {toastStack}
      </div>
    );
  }

  if (view === 'forgot-password') {
    return (
      <div className="orbit-auth min-h-screen flex items-center justify-center overflow-x-hidden bg-gradient-to-br from-gray-900 via-purple-900 to-blue-900">
        <div className="relative max-w-md w-full px-4">
          <div className="absolute -inset-4 bg-gradient-to-r from-blue-600 to-purple-600 rounded-3xl blur-xl opacity-30"></div>
          <div className="relative bg-gray-900 bg-opacity-90 backdrop-blur-sm p-4 sm:p-9 rounded-2xl shadow-2xl border border-gray-800">
            <div className="text-center mb-8">
              <OrbitMark />
              <h2 className="text-2xl font-bold text-white">Reset your password</h2>
              <p className="text-gray-400 text-sm mt-2">Enter your account email and we’ll send a one-time code.</p>
            </div>
            <form className="space-y-4" onSubmit={e => { e.preventDefault(); void requestPasswordReset(); }}>
              <label htmlFor="reset-email" className="sr-only">Account email</label>
              <input
                id="reset-email"
                type="email"
                placeholder="Email"
                autoComplete="email"
                required
                className="w-full p-3 rounded-lg bg-gray-800 border border-gray-700 text-white placeholder-gray-500 outline-none focus:ring-2 focus:ring-blue-500"
                value={email}
                onChange={e => setEmail(e.target.value)}
              />
              <button
                type="submit"
                disabled={isLoading}
                className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isLoading ? 'Sending code…' : 'Send reset code'}
              </button>
              <button type="button" onClick={() => setView('login')} className="w-full py-2 text-gray-400 hover:text-white transition-colors">
                ← Back to login
              </button>
            </form>
          </div>
        </div>
        {toastStack}
      </div>
    );
  }

  if (view === 'reset-password') {
    return (
      <div className="orbit-auth min-h-screen flex items-center justify-center overflow-x-hidden bg-gradient-to-br from-gray-900 via-purple-900 to-blue-900">
        <div className="relative max-w-md w-full px-4">
          <div className="absolute -inset-4 bg-gradient-to-r from-blue-600 to-purple-600 rounded-3xl blur-xl opacity-30"></div>
          <div className="relative bg-gray-900 bg-opacity-90 backdrop-blur-sm p-4 sm:p-9 rounded-2xl shadow-2xl border border-gray-800">
            <div className="text-center mb-8">
              <OrbitMark />
              <h2 className="text-2xl font-bold text-white">Choose a new password</h2>
              <p className="text-gray-400 text-sm mt-2">Enter the code sent to {email}. It expires in 10 minutes.</p>
            </div>
            <form className="space-y-4" onSubmit={e => { e.preventDefault(); void submitPasswordReset(); }}>
              <label htmlFor="reset-otp" className="sr-only">Six digit reset code</label>
              <input
                id="reset-otp"
                type="text"
                placeholder="6-digit email code"
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                maxLength={6}
                className="w-full p-4 text-center text-2xl tracking-widest rounded-lg bg-gray-800 border border-gray-700 text-white placeholder-gray-500 outline-none focus:ring-2 focus:ring-purple-500"
                value={resetOtp}
                onChange={e => setResetOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
              />
              <label htmlFor="new-password" className="sr-only">New password</label>
              <PasswordInput
                id="new-password"
                placeholder="New password (at least 12 characters)"
                autoComplete="new-password"
                minLength={12}
                required
                className="w-full p-3 rounded-lg bg-gray-800 border border-gray-700 text-white placeholder-gray-500 outline-none focus:ring-2 focus:ring-purple-500"
                value={newPassword}
                onChange={e => setNewPassword(e.target.value)}
              />
              <label htmlFor="confirm-new-password" className="sr-only">Confirm new password</label>
              <PasswordInput
                id="confirm-new-password"
                placeholder="Confirm new password"
                autoComplete="new-password"
                minLength={12}
                required
                className="w-full p-3 rounded-lg bg-gray-800 border border-gray-700 text-white placeholder-gray-500 outline-none focus:ring-2 focus:ring-purple-500"
                value={confirmNewPassword}
                onChange={e => setConfirmNewPassword(e.target.value)}
              />
              <button
                type="submit"
                disabled={isLoading || resetOtp.length !== 6}
                className="w-full py-3 bg-purple-600 hover:bg-purple-700 text-white rounded-lg font-medium disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isLoading ? 'Resetting password…' : 'Set new password'}
              </button>
              <button
                type="button"
                onClick={() => void requestPasswordReset()}
                disabled={isLoading || otpCooldown > 0}
                className="w-full py-2 text-gray-400 hover:text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {otpCooldown > 0 ? `Resend code in ${otpCooldown}s` : 'Resend code'}
              </button>
              <button type="button" onClick={() => setView('login')} className="w-full py-2 text-gray-400 hover:text-white transition-colors">
                ← Back to login
              </button>
            </form>
          </div>
        </div>
        {toastStack}
      </div>
    );
  }

  // Signup Screen
  if (view === 'signup') {
    return (
      <div className="orbit-auth min-h-screen flex items-center justify-center overflow-x-hidden bg-gradient-to-br from-gray-900 via-purple-900 to-blue-900">
        <div className="relative max-w-md w-full px-4">
          <div className="absolute -inset-4 bg-gradient-to-r from-blue-600 to-purple-600 rounded-3xl blur-xl opacity-30"></div>

          <div className="relative bg-gray-900 bg-opacity-90 backdrop-blur-sm p-4 sm:p-9 rounded-2xl shadow-2xl border border-gray-800">
            <div className="text-center mb-8">
              <OrbitMark />
              <h2 className="text-2xl font-bold text-white">Create Account</h2>
              <p className="text-gray-400 text-sm mt-2">Join the global conversation</p>
            </div>

            <form className="space-y-4 max-h-[65vh] overflow-y-auto pr-2" onSubmit={e => { e.preventDefault(); void handleSignup(); }}>
              <label htmlFor="signup-username" className="sr-only">Username</label>
              <input
                id="signup-username"
                type="text"
                placeholder="Username (unique, cannot change)"
                autoComplete="username"
                required
                className="w-full p-3 rounded-lg bg-gray-800 border border-gray-700 text-white placeholder-gray-500 outline-none focus:border-purple-500 focus-visible:outline-none focus:ring-0"
                value={username}
                onChange={e => setUsername(e.target.value)}
                maxLength={20}
              />
              <label htmlFor="signup-display-name" className="sr-only">Display name</label>
              <input
                id="signup-display-name"
                type="text"
                placeholder="Display Name (shown to others)"
                autoComplete="nickname"
                className="w-full p-3 rounded-lg bg-gray-800 border border-gray-700 text-white placeholder-gray-500 outline-none focus:border-purple-500 focus-visible:outline-none focus:ring-0"
                value={displayName}
                onChange={e => setDisplayName(e.target.value)}
                maxLength={30}
              />
              <label htmlFor="signup-email" className="sr-only">Email</label>
              <input
                id="signup-email"
                type="email"
                placeholder="Email"
                autoComplete="email"
                required
                className="w-full p-3 rounded-lg bg-gray-800 border border-gray-700 text-white placeholder-gray-500 outline-none focus:border-purple-500 focus-visible:outline-none focus:ring-0"
                value={email}
                onChange={e => setEmail(e.target.value)}
              />
              <label htmlFor="signup-password" className="sr-only">Password</label>
              <PasswordInput
                id="signup-password"
                placeholder="Password"
                autoComplete="new-password"
                required
                className="w-full p-3 rounded-lg bg-gray-800 border border-gray-700 text-white placeholder-gray-500 outline-none focus:border-purple-500 focus-visible:outline-none focus:ring-0"
                value={password}
                onChange={e => setPassword(e.target.value)}
              />

              <div className="space-y-2">
                <span id="signup-gender-label" className="text-sm text-gray-300 font-medium">Gender</span>
                <div role="group" aria-labelledby="signup-gender-label" className="grid grid-cols-3 gap-2">
                  {['male', 'female', 'other'].map((g) => (
                    <button
                      key={g}
                      type="button"
                      aria-pressed={gender === g}
                      onClick={() => setGender(g)}
                      className={`px-1 py-3 rounded-lg border transition-all ${gender === g
                        ? 'bg-purple-900 border-purple-500 text-white'
                        : 'bg-gray-800 border-gray-700 text-gray-400 hover:border-gray-600'
                        }`}
                    >
                      <div className="flex flex-col items-center space-y-1">
                        <span className="text-xl">
                          {g === 'male' ? '♂️' : g === 'female' ? '♀️' : '⚧'}
                        </span>
                        <span className="text-xs font-medium capitalize">{g}</span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <label htmlFor="signup-country" className="sr-only">Country</label>
              <select
                id="signup-country"
                required
                className="w-full p-3 rounded-lg bg-gray-800 border border-gray-700 text-white outline-none focus:border-purple-500 focus-visible:outline-none focus:ring-0"
                value={country}
                onChange={e => setCountry(e.target.value)}
              >
                <option value="">Select Country</option>
                {countries.map((c) => (
                  <option key={c.code} value={c.name}>
                    {c.flag} {c.name}
                  </option>
                ))}
              </select>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full py-3 bg-purple-600 hover:bg-purple-700 text-white rounded-lg font-medium disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isLoading ? 'Creating...' : 'Sign Up'}
              </button>
              <button
                type="button"
                onClick={() => setView('choice')}
                className="w-full py-2 text-gray-400 hover:text-white transition-colors"
              >
                ← Back
              </button>
            </form>
          </div>
        </div>
        {toastStack}
      </div>
    );
  }

  // OTP Screen
  if (view === 'otp') {
    return (
      <div className="orbit-auth min-h-screen flex items-center justify-center overflow-x-hidden bg-gradient-to-br from-gray-900 via-purple-900 to-blue-900">
        <div className="relative max-w-md w-full px-4">
          <div className="absolute -inset-4 bg-gradient-to-r from-blue-600 to-purple-600 rounded-3xl blur-xl opacity-30"></div>

          <div className="relative bg-gray-900 bg-opacity-90 backdrop-blur-sm p-4 sm:p-9 rounded-2xl shadow-2xl border border-gray-800">
            <div className="text-center mb-8">
              <OrbitMark />
              <h2 className="text-2xl font-bold text-white">Verify Your Email</h2>
              <p className="text-gray-400 text-sm mt-2">We sent a 6-digit code to your email.</p>
            </div>

            <form className="space-y-4" onSubmit={e => { e.preventDefault(); void handleVerifyOtp(); }}>
              <label htmlFor="otp-code" className="sr-only">Six digit verification code</label>
              <input
                id="otp-code"
                type="text"
                placeholder="Enter 6-digit code"
                inputMode="numeric"
                autoComplete="one-time-code"
                aria-label="Six digit verification code"
                className="w-full p-4 text-center text-2xl tracking-widest rounded-lg bg-gray-800 border border-gray-700 text-white placeholder-gray-500 outline-none focus:ring-2 focus:ring-purple-500"
                value={otpCode}
                onChange={e => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                maxLength={6}
              />
              <button
                type="submit"
                disabled={isLoading || otpCode.length !== 6}
                className="w-full py-3 bg-purple-600 hover:bg-purple-700 text-white rounded-lg font-medium disabled:opacity-50 disabled:cursor-not-allowed transition-all"
              >
                {isLoading ? 'Verifying...' : 'Verify Email'}
              </button>
              
              <button
                type="button"
                onClick={handleResendOtp}
                disabled={isLoading || otpCooldown > 0}
                className="w-full py-2 text-gray-400 hover:text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {otpCooldown > 0 ? `Resend in ${otpCooldown}s` : 'Resend Code'}
              </button>

              <button
                type="button"
                onClick={() => setView('login')}
                className="w-full py-2 text-gray-500 text-sm hover:text-white transition-colors"
              >
                ← Back to Login
              </button>
            </form>
          </div>
        </div>
        {toastStack}
      </div>
    );
  }

  // Guest/Room Selection Screen
  return (
    <div className="orbit-auth min-h-screen flex items-center justify-center overflow-x-hidden bg-gradient-to-br from-gray-900 via-purple-900 to-blue-900">
      <div className="relative max-w-md w-full px-4">
        <div className="absolute -inset-4 bg-gradient-to-r from-blue-600 to-purple-600 rounded-3xl blur-xl opacity-30"></div>

        <div className="relative bg-gray-900 bg-opacity-90 backdrop-blur-sm p-4 sm:p-9 rounded-2xl shadow-2xl border border-gray-800 w-full space-y-6">
          <div className="text-center space-y-2">
            <OrbitMark />
            <h1 className="text-3xl font-bold text-white">Orbit</h1>
            <p className="text-gray-400 text-sm">Join conversations worldwide</p>
          </div>

          <div className="space-y-4">
            <div className="space-y-2">
              <label htmlFor="guest-username" className="text-sm text-gray-300 font-medium flex items-center">
                <span className="bg-gray-800 p-1 rounded mr-2">👤</span>
                Username
              </label>
              <input
                id="guest-username"
                type="text"
                placeholder="Enter your display name"
                className={`w-full p-3 rounded-lg bg-gray-800 border border-gray-700 text-white placeholder-gray-500 outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all ${isLoggedIn ? 'opacity-70 cursor-not-allowed' : ''}`}
                value={username}
                onChange={e => !isLoggedIn && setUsername(e.target.value)}
                readOnly={isLoggedIn}
                disabled={isLoggedIn}
                maxLength={20}
                aria-required="true"
              />
              {isLoggedIn && (
                <p className="text-xs text-gray-500 mt-1">Username cannot be changed for registered accounts</p>
              )}
              {!isLoggedIn && (
                <p className="text-xs text-gray-500 mt-1">Use 3-20 characters: letters, numbers, underscores, or hyphens.</p>
              )}
            </div>

            <div className="space-y-2">
              <label id="guest-gender-label" className="text-sm text-gray-300 font-medium flex items-center">
                <span className="bg-gray-800 p-1 rounded mr-2">⚧</span>
                Gender
              </label>
              <div role="group" aria-labelledby="guest-gender-label" className="grid grid-cols-3 gap-2">
                {['male', 'female', 'other'].map((g) => (
                  <button
                    key={g}
                    type="button"
                    aria-pressed={gender === g}
                    onClick={() => !isLoggedIn && setGender(g)}
                    disabled={isLoggedIn}
                    className={`px-1 py-3 rounded-lg border transition-all ${gender === g
                      ? 'bg-blue-900 border-blue-500 text-white'
                      : 'bg-gray-800 border-gray-700 text-gray-400 hover:border-gray-600 hover:text-white'
                      }`}
                  >
                    <div className="flex flex-col items-center space-y-1">
                      <span className="text-xl">
                        {g === 'male' ? '♂️' : g === 'female' ? '♀️' : '⚧'}
                      </span>
                      <span className="text-xs font-medium capitalize">{g}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor="guest-country" className="text-sm text-gray-300 font-medium flex items-center">
                <span className="bg-gray-800 p-1 rounded mr-2">🌍</span>
                Country
              </label>
              <div className="relative">
                <select
                  id="guest-country"
                  className={`w-full p-3 rounded-lg bg-gray-800 border border-gray-700 text-white appearance-none outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all pr-10 ${isLoggedIn ? 'opacity-70 cursor-not-allowed' : ''}`}
                  value={country}
                  onChange={e => !isLoggedIn && setCountry(e.target.value)}
                  disabled={isLoggedIn}
                  aria-required="true"
                >
                  <option value="" className="bg-gray-800">Select your country</option>
                  {countries.map((c) => (
                    <option key={c.code} value={c.name} className="bg-gray-800">
                      {c.flag} {c.name}
                    </option>
                  ))}
                </select>
                <div className="absolute right-3 top-1/2 transform -translate-y-1/2 pointer-events-none">
                  <span className="text-gray-500">▼</span>
                </div>
              </div>
              {country && (
                <div className="flex items-center space-x-2 text-sm text-gray-400">
                  <span>Selected:</span>
                  <span className="text-white">
                    {countries.find(c => c.name === country)?.flag} {country}
                  </span>
                </div>
              )}
            </div>
          </div>

          <button
            onClick={joinRoom}
            disabled={!canJoinRoom}
            className={`w-full py-3 rounded-lg font-bold text-lg transition-all duration-300 transform hover:scale-[1.02] ${canJoinRoom
              ? 'bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-700 hover:to-purple-700 shadow-lg shadow-blue-500/25'
              : 'bg-gray-800 text-gray-500 cursor-not-allowed'
              }`}
          >
            {canJoinRoom ? (
              <div className="flex items-center justify-center space-x-2">
                <span>🎯</span>
                <span>Join Chat Room</span>
              </div>
            ) : (
              trimmedUsername && !isUsernameValid ? 'Enter a valid username' : 'Complete all fields'
            )}
          </button>

          <button
            onClick={() => setView('choice')}
            className="w-full py-2 text-gray-400 hover:text-white transition-colors text-sm"
          >
            ← Change login method
          </button>

          <div className="text-center pt-4 border-t border-gray-800">
            <p className="text-xs text-gray-500">
              By joining, you agree to our community guidelines
            </p>
          </div>
        </div>
      </div>

      {toastStack}

    </div>
  );
}

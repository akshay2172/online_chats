import PasswordInput from '../components/PasswordInput';
// frontend/pages/index.tsx - WITH AUTHENTICATION
import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/router';
import { ArrowRight, Images, MessageCircle, MessagesSquare, Sticker, MoonStar, Sun, Users } from 'lucide-react';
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
  const inviteRedirectPath = typeof redirectQuery === 'string' && /^\/invite\/[A-Za-z0-9_-]+$/.test(redirectQuery)
    ? redirectQuery
    : null;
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
        if (inviteRedirectPath) void router.replace(inviteRedirectPath);
      } else if (status === 'expired') {
        localStorage.removeItem('registeredSession');
        localStorage.removeItem('username');
        setUsername('');
        setIsLoggedIn(false);
        setView(inviteRedirectPath ? 'login' : 'choice');
      } else if (inviteRedirectPath && !savedUsername) {
        setView('login');
      }
    })();
    return () => { active = false; };
  }, [router.isReady, inviteRedirectPath]);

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

    if (inviteRedirectPath) {
      void router.push(inviteRedirectPath);
    } else {
      void router.push('/room/general');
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
      <div className="min-h-screen flex items-center justify-center overflow-x-hidden bg-gradient-to-br from-gray-900 via-purple-900 to-blue-900">
        <div className="relative max-w-md w-full px-4">
          <div className="absolute -inset-4 bg-gradient-to-r from-blue-600 to-purple-600 rounded-3xl blur-xl opacity-30"></div>

          <div className="relative bg-gray-900 bg-opacity-90 backdrop-blur-sm p-6 sm:p-10 rounded-2xl shadow-2xl border border-gray-800">
            <div className="text-center mb-8">
              <h2 className="text-2xl font-bold text-white">Welcome Back</h2>
              <p className="text-gray-400 text-sm mt-2">Login to your account</p>
            </div>

            <form className="space-y-4" onSubmit={e => { e.preventDefault(); void handleLogin(); }}>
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
                {isLoading ? 'Logging in...' : 'Login'}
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
      <div className="min-h-screen flex items-center justify-center overflow-x-hidden bg-gradient-to-br from-gray-900 via-purple-900 to-blue-900">
        <div className="relative max-w-md w-full px-4">
          <div className="absolute -inset-4 bg-gradient-to-r from-blue-600 to-purple-600 rounded-3xl blur-xl opacity-30"></div>
          <div className="relative bg-gray-900 bg-opacity-90 backdrop-blur-sm p-6 sm:p-10 rounded-2xl shadow-2xl border border-gray-800">
            <div className="text-center mb-8">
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
      <div className="min-h-screen flex items-center justify-center overflow-x-hidden bg-gradient-to-br from-gray-900 via-purple-900 to-blue-900">
        <div className="relative max-w-md w-full px-4">
          <div className="absolute -inset-4 bg-gradient-to-r from-blue-600 to-purple-600 rounded-3xl blur-xl opacity-30"></div>
          <div className="relative bg-gray-900 bg-opacity-90 backdrop-blur-sm p-6 sm:p-10 rounded-2xl shadow-2xl border border-gray-800">
            <div className="text-center mb-8">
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
      <div className="min-h-screen flex items-center justify-center overflow-x-hidden bg-gradient-to-br from-gray-900 via-purple-900 to-blue-900">
        <div className="relative max-w-md w-full px-4">
          <div className="absolute -inset-4 bg-gradient-to-r from-blue-600 to-purple-600 rounded-3xl blur-xl opacity-30"></div>

          <div className="relative bg-gray-900 bg-opacity-90 backdrop-blur-sm p-6 sm:p-10 rounded-2xl shadow-2xl border border-gray-800">
            <div className="text-center mb-8">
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
                      className={`p-3 rounded-lg border transition-all ${gender === g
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
      <div className="min-h-screen flex items-center justify-center overflow-x-hidden bg-gradient-to-br from-gray-900 via-purple-900 to-blue-900">
        <div className="relative max-w-md w-full px-4">
          <div className="absolute -inset-4 bg-gradient-to-r from-blue-600 to-purple-600 rounded-3xl blur-xl opacity-30"></div>

          <div className="relative bg-gray-900 bg-opacity-90 backdrop-blur-sm p-6 sm:p-10 rounded-2xl shadow-2xl border border-gray-800">
            <div className="text-center mb-8">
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
    <div className="min-h-screen flex items-center justify-center overflow-x-hidden bg-gradient-to-br from-gray-900 via-purple-900 to-blue-900">
      <div className="relative max-w-md w-full px-4">
        <div className="absolute -inset-4 bg-gradient-to-r from-blue-600 to-purple-600 rounded-3xl blur-xl opacity-30"></div>

        <div className="relative bg-gray-900 bg-opacity-90 backdrop-blur-sm p-6 sm:p-10 rounded-2xl shadow-2xl border border-gray-800 w-full space-y-6">
          <div className="text-center space-y-2">
            <div className="inline-block p-3 bg-gradient-to-r from-blue-500 to-purple-500 rounded-full">
              <span className="text-3xl">💬</span>
            </div>
            <h1 className="text-3xl font-bold bg-gradient-to-r from-blue-400 to-purple-400 bg-clip-text text-transparent">
              Global Chat
            </h1>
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
                    className={`p-3 rounded-lg border transition-all ${gender === g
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

type LandingProps = {
  login: () => void;
  signup: () => void;
  guest: () => void;
};

function Landing({ login, signup, guest }: LandingProps) {
  return (
    <div className="night">
      <header>
        <strong><MessagesSquare size={29} color="#baa6ff" />Global Chat</strong>
        <nav>
          <button onClick={login}>Log in</button>
          <button className="outlineAction" onClick={signup}>Create account</button>
        </nav>
      </header>
      <main>
        <section>
          <h1>The world is<br /><em>still awake.</em></h1>
          <p>Meet people in public rooms, share photos and GIFs, or take the conversation to a private chat.</p>
          <div className="actions">
            <button className="primary" onClick={guest}>Continue as guest <ArrowRight size={19} /></button>
            <button className="outlineAction" onClick={signup}>Create account</button>
          </div>
          <small>By continuing, you agree to our community guidelines.</small>
        </section>
        <div className="scene" aria-hidden="true">
          <svg viewBox="0 0 600 580" className="sky">
            <defs>
              <radialGradient id="dusk" cx=".55" cy=".65" r=".58">
                <stop stopColor="#ffad89" />
                <stop offset=".33" stopColor="#ac70b0" />
                <stop offset=".62" stopColor="#554792" />
                <stop offset="1" stopColor="#18172e" />
              </radialGradient>
              <linearGradient id="moon" x2="0" y2="1">
                <stop stopColor="#fff5cd" /><stop offset="1" stopColor="#ffb39d" />
              </linearGradient>
              <path id="pine" d="M0 0l-5 20 3-1-7 15 5-2-9 19 7-3-10 20 14-4v9h4v-9l14 4-10-20 7 3-9-19 5 2-7-15 3 1Z" />
              <clipPath id="horizon"><circle cx="300" cy="290" r="263" /></clipPath>
            </defs>
            <g clipPath="url(#horizon)">
              <path fill="url(#dusk)" d="M0 0h600v580H0z" />
              {Array.from({length: 112}, (_, i) => (
                <circle key={i} cx={(i*197)%559} cy={(i*i*43)%347} r={i%5===0?1.45:.75} fill="#ffeacd" opacity={.4+i%6/10} />
              ))}
              <circle cx="340" cy="244" r="105" fill="#ffceab" opacity=".09" />
              <circle cx="340" cy="244" r="91" fill="url(#moon)" />
              <path fill="#ffc6be" opacity=".58" d="M193 238l97-4 47 4zm181 21 65-6 68 6zm-228 23 106-7 55 7z" />
              <path fill="#84609f" d="M0 335l102-64 69 46 61-23 21 7 47-23 23 14 19-4 37 19 86-44 135 45v280H0Z" />
              <path fill="#503f80" d="M0 209l104 57 33 3 95 57 62 15 38-10 44 8 119-61 105-47v360H0Z" />
              <path fill="#30295c" d="M0 251Q134 296 242 367L340 386Q457 322 600 300V580H0Z" />
              <path fill="#171832" d="M0 304Q100 340 217 411T600 334V580H0Z" />
              {Array.from({length: 55}, (_, i) => {
                const x = i*11;
                const scale = (1+Math.abs(x-300)/150)*(.28+(i*37%19)/38);
                return <use key={i} href="#pine" fill="#101126" transform={`translate(${x} ${467-Math.abs(300-x)*.32-scale*64}) scale(${scale})`} />;
              })}
              <path fill="#101126" d="M0 361L300 462 600 361V580H0Z" />
              <path fill="#090a18" d="M0 370Q278 565 600 378V580H0Z" />
            </g>
            <path fill="#ffe3bf" d="M211 95q2 13 11 14-9 1-11 14-1-13-11-14 10-1 11-14M442 57q2 18 14 19-12 2-14 19-2-17-14-19 12-1 14-19M77 376q1 12 10 13-9 1-10 13-2-12-10-13 8-1 10-13" />
          </svg>
          <div className="bubble">
            <MoonStar size={38} />
            <div><b>Maya</b>Anyone up for a late-night chat?</div>
          </div>
          <div className="bubble reply">
            <Sun size={38} />
            <div><b>Kai</b>It’s sunrise here in Tokyo!</div>
          </div>
        </div>
      </main>
      <footer>
        <span><Users />Public rooms</span>
        <span><MessageCircle />Direct messages</span>
        <span><Sticker />GIFs &amp; stickers</span>
        <span><Images />Media sharing</span>
      </footer>
      <style jsx>{`
        .night {
          min-height:100svh;
          background:radial-gradient(ellipse at 76% 46%, #211b3d, transparent 52%), #0c0c15;
          color:#faf8ff;
          font-family:Arial, sans-serif;
          display:flex;
          flex-direction:column;
        }
        header,main,footer {width:min(87%,1190px);margin:auto;display:flex;align-items:center;justify-content:space-between}
        header {padding:28px 0;border-bottom:1px solid #ffffff15}
        strong,nav,button,.actions,span,.bubble {display:flex;align-items:center;gap:12px}
        strong {font-size:23px;letter-spacing:-1px}
        nav {gap:28px}
        button {cursor:pointer;justify-content:center;font-size:15px;font-weight:600;color:inherit;transition:background .2s,color .2s}
        button:hover {color:#c6afff}
        button:focus-visible {outline:3px solid #ffdaac;outline-offset:4px}
        .outlineAction,.primary {padding:0 24px;border:1px solid #ffffff40;border-radius:100px;height:54px}
        nav .outlineAction {height:43px;padding:0 20px}
        .outlineAction:hover {background:#ffffff10}
        main {flex:1;padding:44px 0}
        section {width:48%}
        h1 {font-size:clamp(58px,6.95vw,96px);letter-spacing:-.068em;line-height:1.03;font-weight:600;margin:0}
        em {font-family:Georgia,'Times New Roman',serif;font-weight:400;font-size:1.1em;color:#c4abff;letter-spacing:-.055em}
        p {font-size:clamp(17px,1.4vw,20px);line-height:1.6;color:#bab8cb;max-width:440px;margin:26px 0 34px}
        .primary {background:#bea5ff;color:#19132a;border-color:transparent}
        .primary:hover {background:#d2beff;color:#100c1a}
        small {display:block;color:#9895aa;font-size:12px;margin-top:18px}
        .scene {position:relative;width:51%;font-size:clamp(13px,1.12vw,16px)}
        .sky {width:100%;display:block}
        .bubble {position:absolute;left:0;top:25%;background:#242339f5;border:1px solid #ffffff29;padding:1em 1.22em;border-radius:20px 20px 20px 4px;box-shadow:0 12px 34px #08061747;line-height:1.5}
        .bubble :global(svg) {padding:8px;background:#564782;color:#eadfff;border-radius:50%}
        b {display:block;font-size:.86em;color:#c9b6ff;margin-bottom:2px}
        .reply {left:auto;right:0;top:62%;border-radius:20px 20px 4px 20px}
        .reply b {color:#ffc59a}
        .reply :global(svg) {background:#74464e;color:#ffdaab}
        footer {border-top:1px solid #ffffff1c;padding:36px 4%;color:#c2bed3;font-size:15px}
        span :global(svg) {color:#bba5f4;width:21px}
        @media(max-width:1080px) {
          .actions button {padding:0 16px;font-size:14px}
          header,main,footer {width:92%}
        }
        @media(max-width:890px) {
          main {flex-direction:column;text-align:center;gap:20px}
          section,.scene {width:min(100%,500px)}
          p {margin:20px auto 26px}
          .actions {justify-content:center}
          .bubble {text-align:left}
          footer {display:grid;grid-template-columns:1fr 1fr;gap:20px;width:min(92%,480px);padding:26px 0;font-size:14px}
        }
        @media(max-width:540px) {
          header {padding:18px 0}
          strong {font-size:18px;gap:6px}
          nav {gap:12px}
          nav button,nav .outlineAction {font-size:13px}
          nav .outlineAction {padding:0 11px;height:36px}
          h1 {font-size:13.5vw}
          p {font-size:16px;max-width:340px}
          .actions {gap:8px}
          .actions button {font-size:13px;padding:0 12px;height:48px;gap:6px}
          .bubble {font-size:12px;padding:8px 10px;gap:7px;top:21%}
          .reply {top:63%}
          small {font-size:11px}
          main {padding:38px 0 24px}
          span {gap:7px}
        }
        @media(max-width:370px) {
          nav .outlineAction {display:none}
          .actions {flex-direction:column}
          .actions button {width:100%}
          footer {font-size:12px}
        }
      `}</style>
    </div>
  );
}

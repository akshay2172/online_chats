// frontend/pages/index.tsx - WITH AUTHENTICATION
import { useState, useEffect } from 'react';
import { useRouter } from 'next/router';
import { LogIn, UserPlus, Users } from 'lucide-react';
import { disconnectSocket, restoreAuthenticatedSession } from '../utils/socket';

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
  const [toasts, setToasts] = useState<{ id: number; text: string }[]>([]);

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

  const addToast = (text: string) => {
    const id = Date.now();
    setToasts(prev => [...prev, { id, text }]);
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

      const data = await response.json();

      if (response.ok) {
        applyLoginData(data);
      } else {
        const errorMessage = Array.isArray(data.message) ? data.message.join(', ') : data.message;
        addToast('Login failed: ' + (errorMessage || 'Please try again'));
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

      const data = await response.json();

      if (response.ok) {
        addToast('Account created! You can now login. Verify your email anytime for full access.');
        setOtpUserId(data.userId); 
        setView('login');
        setPassword(''); // Clear password
      } else {
        const errorMessage = Array.isArray(data.message) ? data.message.join(', ') : data.message;
        addToast('Signup failed: ' + (errorMessage || 'Please try again'));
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

      const data = await response.json();

      if (response.ok) {
        addToast('Email verified successfully! Please login.');
        setView('login');
      } else {
        const errorMessage = Array.isArray(data.message) ? data.message.join(', ') : data.message;
        addToast('Verification failed: ' + (errorMessage || 'Invalid code'));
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
      const data = await response.json();  
      if (response.ok) {  
        addToast('Verification code sent to your email.');  
        setView('otp');  
      } else {  
        const errorMessage = Array.isArray(data.message) ? data.message.join(', ') : data.message;  
        addToast(errorMessage || 'Failed to send verification code.');  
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

      const data = await response.json();

      if (response.ok) {
        addToast('A new code has been sent to your email.');
        setOtpCooldown(60);
      } else {
        const errorMessage = Array.isArray(data.message) ? data.message.join(', ') : data.message;
        addToast('Failed to resend: ' + (errorMessage || 'Please try again later.'));
        if (errorMessage && errorMessage.includes('wait')) {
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
      const data = await response.json();
      if (!response.ok) {
        const errorMessage = Array.isArray(data.message) ? data.message.join(', ') : data.message;
        addToast(errorMessage || 'Could not request a reset code. Please try again.');
        return;
      }
      setEmail(resetEmail);
      setResetOtp('');
      setOtpCooldown(60);
      setView('reset-password');
      addToast(data.message || 'If an account exists for that email, a reset code has been sent.');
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
      const data = await response.json();
      if (!response.ok) {
        const errorMessage = Array.isArray(data.message) ? data.message.join(', ') : data.message;
        addToast(errorMessage || 'Could not reset your password. Please try again.');
        return;
      }
      setPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setResetOtp('');
      setView('login');
      addToast(data.message || 'Password reset. Log in with your new password.');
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
        <div key={toast.id} role="status" className="w-full max-w-sm rounded-lg border border-red-400/30 bg-red-600 px-4 py-3 text-sm text-white shadow-lg animate-slide-in-right">
          {toast.text}
        </div>
      ))}
    </div>
  );

  // Choice Screen
  if (view === 'choice') {
    return (
      <div className="min-h-screen flex items-center justify-center overflow-x-hidden bg-gradient-to-br from-gray-900 via-purple-900 to-blue-900">
        <div className="relative max-w-md w-full px-4">
          <div className="absolute -inset-4 bg-gradient-to-r from-blue-600 to-purple-600 rounded-3xl blur-xl opacity-30"></div>

          <div className="relative bg-gray-900 bg-opacity-90 backdrop-blur-sm p-6 sm:p-10 rounded-2xl shadow-2xl border border-gray-800">
            {/* Header */}
            <div className="text-center mb-8">
              <div className="inline-block p-3 bg-gradient-to-r from-blue-500 to-purple-500 rounded-full mb-4">
                <span className="text-3xl">💬</span>
              </div>
              <h1 className="text-3xl font-bold bg-gradient-to-r from-blue-400 to-purple-400 bg-clip-text text-transparent">
                Welcome to Global Chat
              </h1>
              <p className="text-gray-400 text-sm mt-2">Choose how to continue</p>
            </div>

            <div className="space-y-4">
              <button
                onClick={() => setView('login')}
                className="w-full py-4 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium flex items-center justify-center gap-2 transition-all transform hover:scale-105"
              >
                <LogIn className="w-5 h-5" />
                Login with Account
              </button>

              <button
                onClick={() => setView('signup')}
                className="w-full py-4 bg-purple-600 hover:bg-purple-700 text-white rounded-lg font-medium flex items-center justify-center gap-2 transition-all transform hover:scale-105"
              >
                <UserPlus className="w-5 h-5" />
                Create New Account
              </button>

              <div className="relative my-6">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-gray-700"></div>
                </div>
                <div className="relative flex justify-center text-sm">
                  <span className="px-2 bg-gray-900 text-gray-400">or</span>
                </div>
              </div>

              <button
                onClick={handleGuestLogin}
                className="w-full py-4 bg-gray-700 hover:bg-gray-600 text-white rounded-lg font-medium flex items-center justify-center gap-2 transition-all transform hover:scale-105"
              >
                <Users className="w-5 h-5" />
                Continue as Guest
              </button>
            </div>

            <div className="text-center mt-6">
              <p className="text-xs text-gray-500">
                By continuing, you agree to our community guidelines
              </p>
            </div>

          </div>
        </div>
        {toastStack}
      </div>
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
              <input
                id="login-password"
                type="password"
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
              <input
                id="new-password"
                type="password"
                placeholder="New password (at least 12 characters)"
                autoComplete="new-password"
                minLength={12}
                required
                className="w-full p-3 rounded-lg bg-gray-800 border border-gray-700 text-white placeholder-gray-500 outline-none focus:ring-2 focus:ring-purple-500"
                value={newPassword}
                onChange={e => setNewPassword(e.target.value)}
              />
              <label htmlFor="confirm-new-password" className="sr-only">Confirm new password</label>
              <input
                id="confirm-new-password"
                type="password"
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
                className="w-full p-3 rounded-lg bg-gray-800 border border-gray-700 text-white placeholder-gray-500 outline-none focus:ring-2 focus:ring-purple-500"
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
                className="w-full p-3 rounded-lg bg-gray-800 border border-gray-700 text-white placeholder-gray-500 outline-none focus:ring-2 focus:ring-purple-500"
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
                className="w-full p-3 rounded-lg bg-gray-800 border border-gray-700 text-white placeholder-gray-500 outline-none focus:ring-2 focus:ring-purple-500"
                value={email}
                onChange={e => setEmail(e.target.value)}
              />
              <label htmlFor="signup-password" className="sr-only">Password</label>
              <input
                id="signup-password"
                type="password"
                placeholder="Password"
                autoComplete="new-password"
                required
                className="w-full p-3 rounded-lg bg-gray-800 border border-gray-700 text-white placeholder-gray-500 outline-none focus:ring-2 focus:ring-purple-500"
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
                className="w-full p-3 rounded-lg bg-gray-800 border border-gray-700 text-white outline-none focus:ring-2 focus:ring-purple-500"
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

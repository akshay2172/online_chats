import Head from 'next/head';
import '../styles/globals.css';
import type { AppProps } from 'next/app';
import { useState, useEffect, createContext, useContext, useCallback } from 'react';
import { useRouter } from 'next/router';
import { AchievementUnlockedToast, BadgeCollectionModal } from '../components/badges/BadgeOverlays';
import {
  DEFAULT_LANGUAGE_REGION_PREFERENCES,
  LANGUAGE_REGION_STORAGE_KEY,
  formatDate,
  formatDateSeparator,
  formatDateTime,
  formatRelativeTimestamp,
  formatTimeAgo,
  formatTime,
  normalizeLanguageRegionPreferences,
  translate,
  type LanguageRegionPreferences,
} from '../utils/language-region';

interface LanguageRegionContextType {
  preferences: LanguageRegionPreferences;
  updatePreferences: (preferences: LanguageRegionPreferences) => void;
  t: (text: string) => string;
  formatDate: (date: Date | string | number) => string;
  formatTime: (date: Date | string | number) => string;
  formatDateTime: (date: Date | string | number) => string;
  formatDateSeparator: (date: Date | string | number) => string;
  formatRelativeTimestamp: (date: Date | string | number) => string;
  formatTimeAgo: (date: Date | string | number) => string;
}

export const LanguageRegionContext = createContext<LanguageRegionContextType>({
  preferences: DEFAULT_LANGUAGE_REGION_PREFERENCES,
  updatePreferences: () => { },
  t: text => text,
  formatDate: date => formatDate(date, DEFAULT_LANGUAGE_REGION_PREFERENCES),
  formatTime: date => formatTime(date, DEFAULT_LANGUAGE_REGION_PREFERENCES),
  formatDateTime: date => formatDateTime(date, DEFAULT_LANGUAGE_REGION_PREFERENCES),
  formatDateSeparator: date => formatDateSeparator(date, DEFAULT_LANGUAGE_REGION_PREFERENCES, text => translate(DEFAULT_LANGUAGE_REGION_PREFERENCES.language, text)),
  formatRelativeTimestamp: date => formatRelativeTimestamp(date, DEFAULT_LANGUAGE_REGION_PREFERENCES, text => translate(DEFAULT_LANGUAGE_REGION_PREFERENCES.language, text)),
  formatTimeAgo: date => formatTimeAgo(date, DEFAULT_LANGUAGE_REGION_PREFERENCES, text => translate(DEFAULT_LANGUAGE_REGION_PREFERENCES.language, text)),
});

export const useLanguageRegion = () => useContext(LanguageRegionContext);

// Create a context for dark mode to share across components
interface DarkModeContextType {
  darkMode: boolean;
  toggleDarkMode: () => void;
  setDarkMode: (value: boolean) => void;
}

export const DarkModeContext = createContext<DarkModeContextType>({
  darkMode: false,
  toggleDarkMode: () => { },
  setDarkMode: () => { },
});

export const useDarkMode = () => useContext(DarkModeContext);

export default function App({ Component, pageProps }: AppProps) {
  const router = useRouter();
  const [darkMode, setDarkModeState] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [languageRegion, setLanguageRegion] = useState<LanguageRegionPreferences>(DEFAULT_LANGUAGE_REGION_PREFERENCES);

  const updateLanguageRegion = useCallback((preferences: LanguageRegionPreferences) => {
    const normalized = normalizeLanguageRegionPreferences(preferences);
    setLanguageRegion(normalized);
    localStorage.setItem(LANGUAGE_REGION_STORAGE_KEY, JSON.stringify(normalized));
    window.dispatchEvent(new CustomEvent('languageRegionChanged', { detail: normalized }));
  }, []);

  const t = useCallback((text: string) => translate(languageRegion.language, text), [languageRegion.language]);
  const loadSavedLanguageRegion = useCallback(async () => {
    const token = localStorage.getItem('accessToken');
    if (!token) return;
    const apiBase = (
      process.env.NEXT_PUBLIC_API_URL ||
      process.env.NEXT_PUBLIC_SOCKET_URL ||
      'http://localhost:3001'
    ).replace(/\/+$/, '');
    try {
      const response = await fetch(`${apiBase}/api/auth/language-region`, {
        credentials: 'include',
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Could not load language and region preferences.');
      const normalized = normalizeLanguageRegionPreferences(data);
      setLanguageRegion(normalized);
      localStorage.setItem(LANGUAGE_REGION_STORAGE_KEY, JSON.stringify(normalized));
    } catch (error) {
      console.error('Could not load language and region preferences:', error);
    }
  }, []);
  const localeContextValue: LanguageRegionContextType = {
    preferences: languageRegion,
    updatePreferences: updateLanguageRegion,
    t,
    formatDate: date => formatDate(date, languageRegion),
    formatTime: date => formatTime(date, languageRegion),
    formatDateTime: date => formatDateTime(date, languageRegion),
    formatDateSeparator: date => formatDateSeparator(date, languageRegion, t),
    formatRelativeTimestamp: date => formatRelativeTimestamp(date, languageRegion, t),
    formatTimeAgo: date => formatTimeAgo(date, languageRegion, t),
  };

  // Apply dark mode to document
  const applyDarkMode = useCallback((isDark: boolean) => {
    if (isDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, []);

  useEffect(() => {
    setMounted(true);
    const storedLanguageRegion = localStorage.getItem(LANGUAGE_REGION_STORAGE_KEY);
    if (storedLanguageRegion) {
      try {
        setLanguageRegion(normalizeLanguageRegionPreferences(JSON.parse(storedLanguageRegion)));
      } catch {
        console.error('Could not read saved language and region preferences.');
      }
    }

    // Check system preference and saved preference
    const savedMode = localStorage.getItem('darkMode');
    const systemPrefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;

    const isDark = savedMode !== null ? savedMode === 'true' : systemPrefersDark;
    setDarkModeState(isDark);
    applyDarkMode(isDark);
  }, [applyDarkMode]);

  useEffect(() => {
    void loadSavedLanguageRegion();
    router.events.on('routeChangeComplete', loadSavedLanguageRegion);
    return () => router.events.off('routeChangeComplete', loadSavedLanguageRegion);
  }, [router.events, loadSavedLanguageRegion]);

  useEffect(() => {
    const applyLanguageRegion = (preferences: unknown) => {
      const normalized = normalizeLanguageRegionPreferences(preferences);
      setLanguageRegion(normalized);
      document.documentElement.lang = normalized.language;
      document.documentElement.dir = normalized.language === 'ar' ? 'rtl' : 'ltr';
    };
    const handlePreferenceChange = (event: Event) => {
      applyLanguageRegion((event as CustomEvent).detail);
    };
    const handleStorageChange = (event: StorageEvent) => {
      if (event.key !== LANGUAGE_REGION_STORAGE_KEY || !event.newValue) return;
      try {
        applyLanguageRegion(JSON.parse(event.newValue));
      } catch {
        console.error('Could not read updated language and region preferences.');
      }
    };

    document.documentElement.lang = languageRegion.language;
    document.documentElement.dir = languageRegion.language === 'ar' ? 'rtl' : 'ltr';
    window.addEventListener('languageRegionChanged', handlePreferenceChange);
    window.addEventListener('storage', handleStorageChange);
    return () => {
      window.removeEventListener('languageRegionChanged', handlePreferenceChange);
      window.removeEventListener('storage', handleStorageChange);
    };
  }, [languageRegion.language]);

  // Listen for system theme changes
  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (e: MediaQueryListEvent) => {
      const savedMode = localStorage.getItem('darkMode');
      // Only auto-switch if user hasn't manually set preference
      if (savedMode === null) {
        setDarkModeState(e.matches);
        applyDarkMode(e.matches);
      }
    };

    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, [applyDarkMode]);

  // Listen for dark mode changes from other components/tabs
  useEffect(() => {
    const handleDarkModeChange = () => {
      const isDark = localStorage.getItem('darkMode') === 'true';
      setDarkModeState(isDark);
      applyDarkMode(isDark);
    };

    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'darkMode') {
        handleDarkModeChange();
      }
    };

    window.addEventListener('darkModeChanged', handleDarkModeChange as EventListener);
    window.addEventListener('storage', handleStorageChange);

    return () => {
      window.removeEventListener('darkModeChanged', handleDarkModeChange as EventListener);
      window.removeEventListener('storage', handleStorageChange);
    };
  }, [applyDarkMode]);

  const toggleDarkMode = useCallback(() => {
    const newMode = !darkMode;
    setDarkModeState(newMode);
    localStorage.setItem('darkMode', String(newMode));
    applyDarkMode(newMode);
    // Notify other components and tabs
    window.dispatchEvent(new CustomEvent('darkModeChanged', { detail: newMode }));
  }, [darkMode, applyDarkMode]);

  const setDarkMode = useCallback((value: boolean) => {
    setDarkModeState(value);
    localStorage.setItem('darkMode', String(value));
    applyDarkMode(value);
    window.dispatchEvent(new CustomEvent('darkModeChanged', { detail: value }));
  }, [applyDarkMode]);

  // Mobile browsers can resize just the visual viewport for the software keyboard.
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const style = document.documentElement.style;
    const sync = () => {
      if (viewport.scale !== 1) {
        style.removeProperty('--orbit-height');
        style.removeProperty('--orbit-top');
        return;
      }
      style.setProperty('--orbit-height', viewport.height + 'px');
      style.setProperty('--orbit-top', viewport.offsetTop + 'px');
    };
    sync();
    viewport.addEventListener('resize', sync);
    viewport.addEventListener('scroll', sync);
    return () => {
      viewport.removeEventListener('resize', sync);
      viewport.removeEventListener('scroll', sync);
    };
  }, []);

  const metadata = (
    <Head>
      <title>Orbit</title>
      <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content" />
      <meta name="description" content="Join public rooms, start private chats and share photos and voice messages on Orbit." />
      <link rel="icon" type="image/webp" href="/orbit.webp" />
      <link rel="apple-touch-icon" href="/orbit.webp" />
    </Head>
  );

  // Prevent hydration mismatch by not rendering until mounted
  if (!mounted) {
    return (
      <LanguageRegionContext.Provider value={localeContextValue}>
        {metadata}
        <div style={{ visibility: 'hidden' }}>
          <Component {...pageProps} />
        </div>
      </LanguageRegionContext.Provider>
    );
  }

  return (
    <LanguageRegionContext.Provider value={localeContextValue}>
      {metadata}
      <DarkModeContext.Provider value={{ darkMode, toggleDarkMode, setDarkMode }}>
        <Component {...pageProps} />
        <AchievementUnlockedToast />
        <BadgeCollectionModal />
      </DarkModeContext.Provider>
    </LanguageRegionContext.Provider>
  );
}

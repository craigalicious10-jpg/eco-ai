import React, { useEffect, useState } from 'react';
import type { UserProfile } from '../shared/types';
import { DashboardView } from './components/DashboardView';
import { Layout, type PageId } from './components/Layout';
import { ScannerView } from './components/ScannerView';
import { apiFetch, setMemoryAuthToken } from './utils/api';
import type { Lang } from './utils/i18n';

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Unexpected application error' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6 text-center">
          <div className="max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3">
            <h1 className="text-lg font-bold text-slate-900 dark:text-white">Something went wrong</h1>
            <p className="text-sm text-slate-600 dark:text-slate-300">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-xl bg-emerald-900 text-white text-sm font-semibold"
            >
              Reload App
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function isSubpathHost(): boolean {
  const host = window.location.hostname.toLowerCase();
  return host.endsWith('.github.io');
}

function resolveInitialPage(): PageId {
  const params = new URLSearchParams(window.location.search);
  const pageParam = (params.get('page') || '').toLowerCase();
  const hash = window.location.hash.replace(/^#\/?/, '').toLowerCase();
  const path = window.location.pathname.replace(/\/+$/, '').toLowerCase();
  if (pageParam === 'dashboard' || hash === 'dashboard' || path.endsWith('/dashboard')) {
    return 'dashboard';
  }
  return 'scan';
}

export default function App() {
  const [page, setPage] = useState<PageId>(resolveInitialPage);
  const [user, setUser] = useState<UserProfile | null>(null);

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('ecoai_theme');
      return saved === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  const [lang] = useState<Lang>('en');

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem('ecoai_theme', theme);
    } catch {
      // Ignore storage failures in restricted contexts
    }
  }, [theme]);

  useEffect(() => {
    apiFetch<{ user: UserProfile | null; token?: string }>('/api/auth/me')
      .then((res) => {
        if (res.token) setMemoryAuthToken(res.token);
        if (res.user) {
          setUser(res.user);
        }
      })
      .catch(() => {});
  }, []);

  const handleNavigate = (next: PageId) => {
    setPage(next);
    if (isSubpathHost()) {
      const url = new URL(window.location.href);
      if (next === 'dashboard') {
        url.searchParams.set('page', 'dashboard');
      } else {
        url.searchParams.delete('page');
      }
      window.history.pushState({}, '', url.toString());
    } else {
      const targetPath = next === 'scan' ? '/' : '/dashboard';
      if (window.location.pathname !== targetPath) {
        window.history.pushState({}, '', targetPath);
      }
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useEffect(() => {
    const onPop = () => setPage(resolveInitialPage());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  return (
    <AppErrorBoundary>
      <Layout
        page={page}
        onNavigate={handleNavigate}
        lang={lang}
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
      >
        {page === 'scan' && (
          <ScannerView
            lang={lang}
            user={user}
            onNavigateDashboard={() => handleNavigate('dashboard')}
          />
        )}

        {page === 'dashboard' && (
          <DashboardView
            user={user}
            onNavigateScan={() => handleNavigate('scan')}
          />
        )}
      </Layout>
    </AppErrorBoundary>
  );
}

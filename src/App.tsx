import { useEffect, useState } from 'react';
import { Analytics } from '@vercel/analytics/react';
import type { UserProfile } from '../shared/types';
import { DashboardView } from './components/DashboardView';
import { Layout, type PageId } from './components/Layout';
import { ScannerView } from './components/ScannerView';
import { apiFetch, setMemoryAuthToken } from './utils/api';
import type { Lang } from './utils/i18n';

function resolveInitialPage(): PageId {
  const path = window.location.pathname.replace(/^\//, '').toLowerCase();
  if (path === 'dashboard') return 'dashboard';
  return 'scan';
}

export default function App() {
  const [page, setPage] = useState<PageId>(resolveInitialPage);
  const [user, setUser] = useState<UserProfile | null>(null);

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('ecoai_theme');
    return saved === 'dark' ? 'dark' : 'light';
  });

  const [lang] = useState<Lang>('en');

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    localStorage.setItem('ecoai_theme', theme);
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
    const targetPath = next === 'scan' ? '/' : '/dashboard';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useEffect(() => {
    const onPop = () => setPage(resolveInitialPage());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  return (
    <>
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
      <Analytics />
    </>
  );
}

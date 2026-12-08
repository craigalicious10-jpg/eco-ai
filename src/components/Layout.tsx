import React from 'react';
import { Camera, History, Moon, Sun } from 'lucide-react';
import { useOnlineStatus } from '../hooks/usePWAInstall';
import { t, type Lang } from '../utils/i18n';

export type PageId = 'scan' | 'dashboard';

interface LayoutProps {
  page: PageId;
  onNavigate: (page: PageId) => void;
  lang: Lang;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  children: React.ReactNode;
}

export const Layout: React.FC<LayoutProps> = ({
  page,
  onNavigate,
  lang,
  theme,
  onToggleTheme,
  children,
}) => {
  const isOnline = useOnlineStatus();

  const navItems: Array<{ id: PageId; label: string; icon: React.ReactNode }> = [
    { id: 'scan', label: t(lang, 'nav_scan'), icon: <Camera className="w-4 h-4" /> },
    { id: 'dashboard', label: t(lang, 'nav_dashboard'), icon: <History className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Top Bar (3-zone contract) */}
      <header className="sticky top-0 z-30 h-14 sm:h-16 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md">
        <div className="max-w-5xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => onNavigate('scan')}
            className="font-display text-lg font-bold tracking-tight text-emerald-900 dark:text-emerald-400 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-emerald-600 rounded"
          >
            ECO AI
          </button>

          <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-6">
            {navItems.map((item) => {
              const active = page === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  className={`min-h-[40px] inline-flex items-center gap-2 px-1 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-emerald-600 ${
                    active
                      ? 'border-emerald-800 text-emerald-900 dark:border-emerald-400 dark:text-emerald-300'
                      : 'border-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      {!isOnline && (
        <div
          role="status"
          className="px-4 py-2 bg-amber-600 text-white text-xs font-medium text-center"
        >
          {t(lang, 'offline_banner')}
        </div>
      )}

      <main className="flex-1 px-4 sm:px-6 py-6 sm:py-8 pb-24 md:pb-12 max-w-5xl w-full mx-auto">
        {children}
      </main>

      {/* Mobile Fixed Bottom Tab Bar (Scan & Dashboard only) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-16 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid grid-cols-2 items-center"
      >
        {navItems.map((tab) => {
          const active = page === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onNavigate(tab.id)}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-xs font-medium ${
                active ? 'text-emerald-800 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};

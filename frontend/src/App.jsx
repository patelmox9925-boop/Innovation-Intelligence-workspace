import { useEffect, useState } from 'react';
import { api } from './api.js';
import AnalysisPage from './pages/AnalysisPage.jsx';
import NewAnalysisPage from './pages/NewAnalysisPage.jsx';
import SettingsPage from './pages/SettingsPage.jsx';

function Mark() {
  // Two overlapping circles: "your idea" and "what already exists".
  return (
    <svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="12" cy="16" r="9" fill="none" stroke="var(--color-accent)" strokeWidth="2.5" />
      <circle cx="20" cy="16" r="9" fill="none" stroke="var(--color-text)" strokeWidth="2.5" />
    </svg>
  );
}

function useRoute() {
  const read = () => window.location.hash.replace(/^#/, '') || '/';
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => { setRoute(read()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return [route, (to) => { window.location.hash = to; }];
}

export default function App() {
  const [route, navigate] = useRoute();
  const [mode, setMode] = useState(null);
  useEffect(() => {
    api('/api/health').then((h) => setMode(h.mode)).catch(() => {});
  }, []);

  const m = route.match(/^\/analysis\/([0-9a-f-]{36})$/);
  const nav = [['/', 'Analyze', !m && route !== '/settings'], ['/settings', 'Settings', route === '/settings']];

  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-10 focus:rounded-control focus:bg-accent focus:px-3 focus:py-1.5 focus:text-ink">Skip to content</a>
      {mode === 'demo' && (
        <div className="border-b border-warn/40 bg-warn/10 px-4 py-1.5 text-center text-sm text-warn" role="status">
          Demo mode: GitHub and the language models are simulated with fictional data.
        </div>
      )}
      <header className="border-b border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-4 sm:px-6">
          <a href="#/" className="flex items-center gap-3">
            <Mark />
            <span className="text-base font-semibold tracking-tight">Innovation Intelligence Workspace</span>
          </a>
          <nav aria-label="Main" className="ml-auto flex gap-1">
            {nav.map(([to, label, on]) => (
              <a key={to} href={`#${to}`} aria-current={on ? 'page' : undefined} className={`rounded-control px-3 py-1.5 text-sm ${on ? 'bg-raised text-text' : 'text-muted hover:text-text'}`}>{label}</a>
            ))}
          </nav>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
        {route === '/settings' ? <SettingsPage /> : m ? <AnalysisPage id={m[1]} navigate={navigate} /> : <NewAnalysisPage navigate={navigate} mode={mode} />}
      </main>
    </>
  );
}

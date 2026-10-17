import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';

/** Poll an analysis while it runs. Keeps the last good data on screen if a poll fails. */
export function useAnalysis(id) {
  const [analysis, setAnalysis] = useState(null);
  const [error, setError] = useState(null);
  const timer = useRef(null);

  const load = useCallback(async () => {
    try {
      const a = await api(`/api/analyses/${id}`);
      setAnalysis(a);
      setError(null);
      return a;
    } catch (e) {
      setError(e);
      return null;
    }
  }, [id]);

  useEffect(() => {
    let cancelled = false;
    setAnalysis(null);
    const tick = async () => {
      const a = await load();
      if (cancelled) return;
      const keep = !a || a.status === 'running';
      if (keep) timer.current = setTimeout(tick, a ? 1500 : 4000);
    };
    tick();
    return () => {
      cancelled = true;
      clearTimeout(timer.current);
    };
  }, [id, load]);

  return { analysis, error, reload: load, setAnalysis };
}

export function remember(entry) {
  try {
    const list = JSON.parse(localStorage.getItem('iiw.recent') || '[]').filter((x) => x.id !== entry.id);
    localStorage.setItem('iiw.recent', JSON.stringify([entry, ...list].slice(0, 8)));
  } catch { /* storage may be unavailable; recents are a convenience only */ }
}
export function recents() {
  try { return JSON.parse(localStorage.getItem('iiw.recent') || '[]'); } catch { return []; }
}

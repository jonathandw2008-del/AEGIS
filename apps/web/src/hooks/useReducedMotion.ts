import { useEffect, useState } from 'react';
import { useAppStore } from '@/store/useAppStore';

/** True when the OS requests reduced motion OR the user enabled it in Settings. */
export function useReducedMotion() {
  const pref = useAppStore((s) => s.preferences.reduceMotion);
  const [os, setOs] = useState(() => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setOs(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return pref || os;
}

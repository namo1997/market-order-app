import { useCallback, useEffect, useRef, useState } from 'react';

// Keep bottom bars and sheets above the on-screen keyboard (mobile browsers do not
// shrink the layout viewport): publish the covered height as --kb.
export const useKeyboardInset = () => {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return undefined;
    const update = () => {
      const covered = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      document.documentElement.style.setProperty('--kb', `${covered > 80 ? covered : 0}px`);
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => { vv.removeEventListener('resize', update); vv.removeEventListener('scroll', update); };
  }, []);
};

export const useToast = () => {
  const [toast, setToast] = useState(null);
  const timer = useRef(null);
  const show = useCallback((text, bad = false) => {
    clearTimeout(timer.current);
    setToast({ text, bad });
    timer.current = setTimeout(() => setToast(null), bad ? 3500 : 1600);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  return [toast, show];
};

// Second tap within 3 s confirms a destructive action; no dialog.
export const useConfirmTap = () => {
  const [armed, setArmed] = useState(null);
  const timer = useRef(null);
  const tap = useCallback((key, action) => {
    if (armed === key) { clearTimeout(timer.current); setArmed(null); action(); return; }
    setArmed(key);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setArmed(null), 3000);
  }, [armed]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return [armed, tap];
};

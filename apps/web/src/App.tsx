import { Suspense, lazy, useEffect, useRef } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { MotionConfig } from 'framer-motion';
import Lenis from 'lenis';
import Landing from './pages/Landing';

// Route-split: the dashboard (and its grants/data code) is only fetched when
// the user opens /app, so the landing bundle stays lean.
const Dashboard = lazy(() => import('./pages/Dashboard'));
const AttackLab = lazy(() => import('./pages/AttackLab'));

/** Pro-max focus-on-route-change: when the route changes, move focus to
    the new page's main landmark. Skipped on first load and for in-page
    hash navigation, where focus should stay put. */
function RouteFocus() {
  const { pathname } = useLocation();
  const prev = useRef(pathname);
  useEffect(() => {
    if (prev.current === pathname) return;
    prev.current = pathname;
    if (window.location.hash) return;
    document.querySelector<HTMLElement>('main')?.focus({ preventScroll: true });
  }, [pathname]);
  return null;
}

export default function App() {
  useEffect(() => {
    if (
      matchMedia('(prefers-reduced-motion: reduce)').matches ||
      location.search.includes('nolenis')
    ) {
      return;
    }
    const lenis = new Lenis({ lerp: 0.1, anchors: { offset: 0 } });
    let r = 0;
    const raf = (t: number) => {
      lenis.raf(t);
      r = requestAnimationFrame(raf);
    };
    r = requestAnimationFrame(raf);
    return () => {
      cancelAnimationFrame(r);
      lenis.destroy();
    };
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <RouteFocus />
        <Suspense fallback={null}>
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/about" element={<Navigate to="/" replace />} />
            <Route path="/app" element={<Dashboard />} />
            <Route path="/lab" element={<AttackLab />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </MotionConfig>
  );
}

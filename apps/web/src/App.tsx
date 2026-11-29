import { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { MotionConfig } from 'framer-motion';
import Lenis from 'lenis';
import Landing from './pages/Landing';

// Route-split: the dashboard (and its grants/data code) is only fetched when
// the user opens /app, so the landing bundle stays lean.
const Dashboard = lazy(() => import('./pages/Dashboard'));

export default function App() {
  useEffect(() => {
    if (
      matchMedia('(prefers-reduced-motion: reduce)').matches ||
      location.search.includes('nolenis')
    ) {
      return;
    }
    const lenis = new Lenis({ lerp: 0.1, anchors: { offset: -96 } });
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
        <Suspense fallback={null}>
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/about" element={<Navigate to="/" replace />} />
            <Route path="/app" element={<Dashboard />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </MotionConfig>
  );
}

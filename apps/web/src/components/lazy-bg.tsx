import { useEffect, useRef, useState, type CSSProperties } from 'react';

/**
 * useLazyBackground — below-the-fold background images load only when the
 * section is about to enter view (IntersectionObserver, 200px margin).
 * Above the fold it loads immediately. Returns a ref to attach and the
 * style to apply (no background-image until loaded).
 */
export function useLazyBackground(url: string): { ref: React.RefObject<HTMLElement>; style: CSSProperties } {
  const ref = useRef<HTMLElement>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setLoaded(true);
      return;
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setLoaded(true);
          io.disconnect();
        }
      },
      { rootMargin: '200px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return {
    ref,
    style: loaded
      ? { backgroundImage: `url(${url})`, backgroundSize: 'cover', backgroundPosition: 'center' }
      : {},
  };
}

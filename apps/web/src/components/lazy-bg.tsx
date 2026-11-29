import { useEffect, useRef, useState, type CSSProperties } from 'react';

/**
 * useLazyBackground — below-the-fold background images load only when the
 * section is about to enter view (IntersectionObserver, 200px margin).
 * Above the fold it loads immediately. Returns a ref to attach and the
 * style to apply (no background-image until loaded).
 *
 * Responsive sizes (4K rule, 29 Nov 2026): pass a `largeUrl` and wide
 * screens (>= 1024px) get the large asset (2736px, 1.42x at 1920px);
 * small screens keep the small one. The choice is made when the image
 * loads, not at module time.
 */
export function useLazyBackground(url: string, largeUrl?: string): { ref: React.RefObject<HTMLElement>; style: CSSProperties } {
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
  const picked =
    largeUrl && typeof matchMedia !== 'undefined' && matchMedia('(min-width: 1024px)').matches ? largeUrl : url;
  return {
    ref,
    style: loaded
      ? { backgroundImage: `url(${picked})`, backgroundSize: 'cover', backgroundPosition: 'center' }
      : {},
  };
}

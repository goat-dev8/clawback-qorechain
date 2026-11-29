import { useEffect, useRef, useState } from 'react';

type Variant = 'paper' | 'accent' | 'dark';
const PALETTES: Record<Variant, { dot: string; edge: string; hot: string }> = {
  paper: { dot: '23,19,12', edge: '179,39,30', hot: '179,39,30' },
  accent: { dot: '255,255,255', edge: '255,255,255', hot: '255,220,210' },
  dark: { dot: '255,255,255', edge: '179,39,30', hot: '255,120,100' },
};

/** Triangular lattice: slow scroll drift + click shockwave rings. DPR capped, paused off-screen.
 *  Deliberately NO pointer-following: nothing tracks the mouse. */
export function Lattice({
  variant = 'paper',
  spacing,
  intensity = 1,
  scrollFollow = true,
}: {
  variant?: Variant;
  spacing?: number;
  intensity?: number;
  scrollFollow?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv || !cv.parentElement) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const pal = PALETTES[variant];
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const touch = matchMedia('(pointer: coarse)').matches;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    let W = 0;
    let H = 0;
    let raf = 0;
    let visible = true;
    let last = 0;
    const S = spacing ?? (touch ? 34 : 28);
    const RY = S * 0.866;
    const rings: { x: number; y: number; t: number }[] = [];

    const resize = () => {
      const r = cv.parentElement!.getBoundingClientRect();
      W = r.width;
      H = r.height;
      cv.width = Math.max(1, W * dpr);
      cv.height = Math.max(1, H * dpr);
      cv.style.width = `${W}px`;
      cv.style.height = `${H}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (still) draw(0);
    };
    const local = (e: PointerEvent) => {
      const r = cv.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top, inside: e.clientY >= r.top && e.clientY <= r.bottom };
    };
    const click = (e: PointerEvent) => {
      const p = local(e);
      if (p.inside && rings.length < 4) rings.push({ x: p.x, y: p.y, t: performance.now() });
    };

    function draw(now: number) {
      ctx!.clearRect(0, 0, W, H);
      const t = now / 1000;
      const sy = scrollFollow ? window.scrollY * 0.18 : 0;
      const oy = -(sy % (RY * 2));
      const cols = Math.ceil(W / S) + 2;
      const rows = Math.ceil(H / RY) + 3;
      const px: number[] = [];
      const py: number[] = [];
      const heat: number[] = [];
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          let x = (i - 1) * S + (j % 2 ? S / 2 : 0);
          let y = (j - 1) * RY + oy;
          const w = still ? 0 : Math.sin(x * 0.012 + t * 0.6 + sy * 0.01) * Math.cos(y * 0.014 - t * 0.45);
          x += w * 2.2;
          y += w * 2.2;
          let h = 0;
          for (const r of rings) {
            const rad = (now - r.t) * 0.55;
            const d = Math.hypot(x - r.x, y - r.y);
            const band = Math.abs(d - rad);
            if (band < 26) h = Math.max(h, (1 - band / 26) * Math.max(0, 1 - rad / 900));
          }
          px.push(x);
          py.push(y);
          heat.push(h);
        }
      }
      ctx!.lineWidth = 1;
      for (let j = 0; j < rows - 1; j++) {
        for (let i = 0; i < cols; i++) {
          const k = j * cols + i;
          const hk = heat[k];
          if (hk <= 0.02) continue;
          const b = (j + 1) * cols;
          const odd = j % 2 === 1;
          const nb = [
            i + 1 < cols ? k + 1 : -1,
            odd ? b + i : i > 0 ? b + i - 1 : -1,
            odd ? (i + 1 < cols ? b + i + 1 : -1) : b + i,
          ];
          for (const n of nb) {
            if (n < 0 || n >= px.length) continue;
            const a = Math.min(hk, heat[n]);
            if (a <= 0.02) continue;
            ctx!.strokeStyle = `rgba(${pal.edge},${(a * 0.55 * intensity).toFixed(3)})`;
            ctx!.beginPath();
            ctx!.moveTo(px[k], py[k]);
            ctx!.lineTo(px[n], py[n]);
            ctx!.stroke();
          }
        }
      }
      for (let k = 0; k < px.length; k++) {
        const h = heat[k];
        ctx!.fillStyle = h > 0.05 ? `rgba(${pal.hot},${(0.35 + h * 0.6) * intensity})` : `rgba(${pal.dot},${0.2 * intensity})`;
        const s = 1.1 + h * 1.6;
        ctx!.fillRect(px[k] - s / 2, py[k] - s / 2, s, s);
      }
      while (rings.length && now - rings[0].t > 1800) rings.shift();
    }

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (!visible || document.hidden) return;
      // Cap canvas work at ~30 fps on every device: the drift is slow and
      // 4x-CPU-throttled phones stay smooth.
      if (now - last < 33) return;
      last = now;
      draw(now);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(cv.parentElement);
    resize();
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
    });
    io.observe(cv);
    if (!still && !touch) {
      raf = requestAnimationFrame(loop);
      addEventListener('pointerdown', click);
    } else {
      // Reduced motion, or touch: one static draw, re-drawn on scroll
      // (drift only) while the canvas is on screen. No rAF loop on
      // phones — the loop was the main cost in the 4x-CPU scroll test.
      draw(0);
      addEventListener('scroll', () => { if (visible) draw(0); }, { passive: true });
    }
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      removeEventListener('pointerdown', click);
    };
  }, [variant, spacing, intensity, scrollFollow]);
  return <canvas ref={ref} className="cb-lattice" aria-hidden />;
}

/**
 * ByteField: the real bytes of `/cosmos.authz.v1beta1.MsgRevoke` as a grid
 * of tappable cells, with the claw drawn as a strip ABOVE the grid and the
 * probe text BELOW it — all three in normal flow, so nothing can ever
 * cover anything else. (The old version overlaid the grid on the claw SVG:
 * the 6×44px grid was taller than the SVG box, so the last row of cells
 * covered the caption, and the caption sat under the nav on wide screens.)
 * Hover inspects one byte's hex; scroll scatters the cells.
 */
export function ByteField({ bytes }: { bytes: number[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [scattered, setScattered] = useState(false);

  useEffect(() => {
    // Scatter ONLY once the hero has actually been scrolled past.
    const onScroll = () => setScattered(window.scrollY > 300);
    addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => removeEventListener('scroll', onScroll);
  }, []);

  const cols = 6;
  return (
    <div role="img" aria-label={`Byte field of the MsgRevoke type URL: ${bytes.length} bytes`}>
      {/* Claw strip: three talons sweeping horizontally across the card top. */}
      <svg viewBox="0 0 600 110" className="mx-auto w-full max-w-[360px]" aria-hidden>
        <path d="M20 85 C 180 20, 420 20, 580 75" fill="none" stroke="#b3271e" strokeWidth="9" strokeLinecap="round" />
        <path d="M20 102 C 200 45, 400 45, 580 95" fill="none" stroke="#17130c" strokeWidth="9" strokeLinecap="round" />
        <path d="M40 58 C 220 8, 380 8, 560 52" fill="none" stroke="#b3271e" strokeWidth="9" strokeLinecap="round" opacity="0.45" />
      </svg>
      <div
        className="mx-auto mt-4 grid w-full max-w-[360px] place-content-center"
        style={{ gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: 6 }}
      >
        {bytes.map((b, i) => (
          <button
            key={i}
            type="button"
            aria-label={`byte ${i}, hex 0x${b.toString(16).padStart(2, '0').toUpperCase()}, character ${String.fromCharCode(b)}`}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
            className="cb-mono flex aspect-square min-h-[44px] w-full items-center justify-center rounded-[6px] border text-[12px] font-bold transition-transform duration-500"
            style={{
              background: hover === i ? '#b3271e' : '#fcfaf5',
              color: hover === i ? '#fcfaf5' : '#17130c',
              borderColor: '#d8d0bf',
              transform: scattered
                ? `translate(${(Math.sin(i * 2.7) * 26).toFixed(1)}px, ${(Math.cos(i * 1.9) * 18).toFixed(1)}px) rotate(${(Math.sin(i) * 24).toFixed(0)}deg)`
                : 'translate(0,0) rotate(0deg)',
              transitionTimingFunction: 'cubic-bezier(0.16,1,0.3,1)',
            }}
          >
            {String.fromCharCode(b)}
          </button>
        ))}
      </div>
      {/* relative + z-10: the caption always paints above any scattered cell. */}
      <p className="cb-mono relative z-10 mt-4 min-h-[40px] text-center text-[13px] leading-relaxed text-inksoft" data-testid="byte-probe" aria-live="polite">
        {hover !== null ? (
          <>byte {hover} · 0x{bytes[hover].toString(16).padStart(2, '0').toUpperCase()} · “{String.fromCharCode(bytes[hover])}”</>
        ) : (
          <>
            <span className="block">31 bytes · hover a cell to inspect one byte</span>
            <span className="block">/cosmos.authz.v1beta1.MsgRevoke</span>
          </>
        )}
      </p>
    </div>
  );
}

/**
 * ClawStrokes — the hero's claw marks, as pure vector.
 *
 * Replaces the generated raster backdrop (hero-bg.webp / hero-bg-large.webp,
 * 29 Nov 2026): that image was a 2736x912 file stretched with
 * `background-size: cover` over a ~1500px-tall hero, so it upscaled,
 * pixelated, and carried its own yellow tint across the whole page.
 * Vector paths are sharp at any size and cannot pixelate; the hero
 * background is plain clean cream (#F7F3E9) with no tint.
 *
 * Three tapered slashes, drawn as filled paths with organic, slightly
 * irregular edges (wide in the middle, pointed at both ends), running
 * diagonally down the far right edge. The strokes live only in the right
 * ~55% of the viewBox and the container fades to transparent on its left
 * side, so no stroke can ever cross the headline, the subheading, or the
 * status line. Static — no animation, nothing follows the mouse.
 */
export function ClawStrokes() {
  return (
    <div className="cb-claws" aria-hidden="true">
      <svg viewBox="0 0 460 1200" preserveAspectRatio="xMaxYMid slice" focusable="false">
        {/* Slash 1 — leftmost, longest, thinnest. */}
        <path
          fill="#a82318"
          opacity="0.92"
          d="M398 28
             C 348 300, 292 640, 224 1010
             C 205 1096, 186 1148, 168 1180
             C 158 1160, 162 1112, 178 1032
             C 232 700, 300 360, 372 34
             C 378 8, 392 6, 398 28 Z"
        />
        {/* Slash 2 — middle, thickest. */}
        <path
          fill="#b3271e"
          opacity="0.95"
          d="M452 168
             C 408 430, 352 760, 292 1060
             C 276 1136, 260 1176, 244 1196
             C 232 1174, 236 1124, 252 1042
             C 306 740, 366 420, 424 158
             C 432 132, 448 138, 452 168 Z"
        />
        {/* Slash 3 — rightmost, shortest. */}
        <path
          fill="#a82318"
          opacity="0.88"
          d="M448 420
             C 414 640, 376 880, 336 1080
             C 324 1140, 312 1178, 300 1194
             C 290 1174, 294 1130, 308 1058
             C 342 860, 382 630, 420 414
             C 426 392, 444 396, 448 420 Z"
        />
        {/* A few small flecks near the tips, for an organic torn edge. */}
        <circle cx="168" cy="1188" r="4" fill="#a82318" opacity="0.7" />
        <circle cx="150" cy="1152" r="2.5" fill="#a82318" opacity="0.55" />
        <circle cx="246" cy="1192" r="3" fill="#b3271e" opacity="0.7" />
        <circle cx="302" cy="1196" r="2.5" fill="#a82318" opacity="0.55" />
      </svg>
    </div>
  );
}

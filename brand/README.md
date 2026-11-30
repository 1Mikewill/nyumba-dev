# Brand source art

Master brand artwork, kept for provenance and for re-deriving production
assets if the brand ever needs to change again. Not served by the app --
this directory is outside `public/` (Vite's `publicDir`) deliberately, so
none of it ends up in the built `dist/` bundle.

Actual production assets derived from these live in `public/`, are already
tracked in git there, and are what the app actually references. Nothing here
needs duplicating into `public/` — if a favicon or logo ever needs
regenerating, come back to these source files.

- `omari-icon-master-1024.png` — the O+house icon with the "OMARI PLATFORM"
  wordmark on a dark ground (#080906), the master of the supplied favicon
  set. Production assets from it:
  - `public/favicon.ico`, `favicon-16.png`, `favicon-32.png`, `favicon-48.png`,
    `favicon-192.png`, `favicon-512.png`, `apple-touch-icon.png` — the
    supplied set as-is (16/32 and the .ico are an icon-only crop; 48 and up
    carry the wordmark).
  - `public/omari-mark.png` — icon-only mark (no wordmark) used for the
    splash screen, the dashboard sidebars and the About modal. 256×256,
    cropped from this master at (208, 59)–(816, 667) to match the supplied
    favicon-32's framing, with the flat backdrop lifted to the app's
    #0F0F0D theme colour so it sits seamlessly on the splash, then
    palette-quantized. It replaced the retired gold globe emblem.
- `omari-logo-square-charcoal-2048.jpg` — full lockup (architectural mark +
  "OMARI PLATFORM" wordmark) on a dark ground; source of
  `public/omari-logo-full.png` (header, footer, auth modals, emails).
- `omari-logo-square-ivory-2048.jpg` — same lockup on a light ground; was
  the source of the previous "O" monogram favicon set, which the O+house
  set above replaced.

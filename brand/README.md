# Brand source art

Master brand artwork, kept for provenance and for re-deriving production
assets if the brand ever needs to change again. Not served by the app --
this directory is outside `public/` (Vite's `publicDir`) deliberately, so
none of it ends up in the built `dist/` bundle.

Actual production assets derived from these (`public/favicon-16.png` through
`public/favicon-512.png`, `public/favicon.ico`, `public/omari-logo-full.png`)
live in `public/`, are already tracked in git there, and are what the app
actually references. Nothing here needs duplicating into `public/` — if a
favicon or logo ever needs regenerating, come back to these two source files.

- `omari-logo-square-charcoal-2048.jpg` — full lockup (architectural mark +
  "OMARI PLATFORM" wordmark) on a dark ground.
- `omari-logo-square-ivory-2048.jpg` — same lockup on a light ground; used
  as the source for the isolated "O" monogram (`omari-mark*.png`,
  the favicon set) since its high contrast made clean edge-detection
  straightforward.

# Nova Analyzer — design commit-sheet

**Brief:** a chess analysis tool (dashboard/panel, not a landing page). A player
types a Chess.com username, sees the profile + recent games, clicks a game and
gets a full Stockfish review. Audience: club players on phone and desktop.

**References studied (patterns, not assets):**
- Lichess analysis board — board left, eval bar beside it, move list panel
  right, dense but calm dark UI.
- Chess.com profile/games — avatar + rating chips, games as scannable rows
  with result color coding.
- Chess.com Game Review — move labels with distinct colors, accuracy summary
  cards, eval graph with blunder markers.

**Dials:** DESIGN_VARIANCE 4 / MOTION_INTENSITY 3 / VISUAL_DENSITY 7
(panel rules: low variance, high density, minimal motion).

## Tokens

- Brand accent (one hue): nova amber `#f5b544`, hover `#ffc95e`,
  ink-on-accent `#1a1206`.
- Background: `#0e1216`; panel `#161d24`; panel-raised `#1d2630`;
  border `#26313c`.
- Text: `#e8edf2` primary, `#9fb0bf` secondary (both ≥ 4.5:1 on panels).
- Board: light `#ece0d1`, dark `#739552` (classic green/cream, readable
  pieces at small sizes).
- Move labels: Brilliant `#1baca6`, Great `#5c8bb0`, Best `#81b64c`,
  Excellent `#81b64c`, Good `#95a5a6`, Book `#a88865`, Forced `#7a8694`,
  Inaccuracy `#f0c15c`, Mistake `#e6912c`, Blunder `#ca3431`.
- Result: win `#81b64c`, loss `#ca3431`, draw `#9fb0bf`.
- Type: Sora (display/headings) + IBM Plex Sans (body) + IBM Plex Mono
  (ratings, evals, move numbers). Never Inter-only.
- Radius: 12px cards, 8px controls. Spacing scale: 4/8/12/16/24/32.
- Touch targets ≥ 44px on interactive rows/buttons; visible amber focus ring.

## Rules

- No purple/blue AI gradients, no glassmorphism, no three-equal-card hero.
  The first screen IS the tool: search bar on top, content below.
- Real icons only (Lucide). No emoji as icons. Chess pieces come from the
  board library, never hand-drawn.
- "Nova Analyzer — By SazzudinAli" in the header, footer, README and title.
- One accent color; status colors only for chess meaning (labels/results).
- Motion: 150–200ms ease on hover/panel changes only; board piece animation
  from the library; respect `prefers-reduced-motion`.
- Mobile: single column, board full-width, move list below board, sticky
  analysis controls. No sideways scroll at 390px.

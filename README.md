# Nova Analyzer

### By SazzudinAli

**Analyze and review any game with Stockfish 19 — free, unlimited, zero subscription.**

[![Live site](https://img.shields.io/badge/live-nova--analyzer-f5b544)](https://sazzudinali765.github.io/nova-analyzer/)
[![Engine](https://img.shields.io/badge/engine-Stockfish%2019-009e73)](https://stockfishchess.org/)
[![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-blue)](LICENSE)
[![CI](https://github.com/SazzudinAli765/nova-analyzer/actions/workflows/deploy.yml/badge.svg)](https://github.com/SazzudinAli765/nova-analyzer/actions/workflows/deploy.yml)

**Live site:** https://sazzudinali765.github.io/nova-analyzer/

Nova Analyzer fetches any Chess.com player's public profile, ratings and recent
games, then reviews every move with the Stockfish 19 chess engine running
entirely in your browser. Game analysis and review here are completely
free: no subscription, no login, no daily limit, and your games are never
uploaded. Analyze as many games as you want, whenever you want. There is
no cloud computing behind it — the engine runs on your device, at roughly
90% of cloud-analysis accuracy.

**Contributions are welcomed!** See [CONTRIBUTING.md](CONTRIBUTING.md) —
bug reports, accuracy feedback and pull requests all help.

---

## How it works

| You | → | Nova Analyzer | → | Chess.com API | → | Engine | → | Report |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Chess.com username or paste a PGN | | Website (Home / Analyze / About) or terminal (`nova` command) | | Profile, ratings, games | | **[ Rust / Stockfish ]** | | Labels, accuracy, critical moments, export |

## Engine strength

Nova Analyzer does not use the weak single-threaded lite build by default.
It picks the strongest Stockfish 19 build your browser can run:

| Mode | Engine build | Depth | Time / position | Best for |
| --- | --- | ---: | ---: | --- |
| **Fast** (default) | Lite, **multi-threaded** (all CPU cores, up to 8) | 16 | 0.7 s | Quick review, batch report |
| **Standard** | Lite, **multi-threaded** | 20 | 2.5 s | Full game review |
| **Deep** | **Full NNUE network, multi-threaded** (~94 MB, downloaded once, then cached) | 24 | 4 s | Maximum strength |

- Multi-threading works on static hosting through a cross-origin-isolation
  service worker (`public/coi-serviceworker.js`); the first visit may reload
  once while it switches on.
- 256 MB transposition hash.
- If a browser cannot do cross-origin isolation, the engine falls back to
  single-threaded automatically — analysis never breaks.
- Engine files are fetched unmodified from the official `stockfish` npm
  package at build time (see `scripts/fetch-engine.mjs`); they are not
  committed to this repo.

## Pages

| Page | What it does |
| --- | --- |
| **Home** | Search any Chess.com username and see how the analyzer works. |
| **Analyze** | Player profile, ratings, game list with filters, batch report, and the full move-by-move Stockfish review. Paste any PGN to analyze games from anywhere. |
| **About** | How the engine, accuracy and labels work, plus accessibility and privacy notes. |

Shareable links work too: `…/#/analyze?u=Hikaru` opens the Analyze page with
that player already loaded.

## Features

- **Player fetch** — profile, title, league, followers, clubs and tournaments
  from the public Chess.com API, plus Rapid / Blitz / Bullet / Daily / Chess960
  ratings with best ratings and win-draw-loss records.
- **Game list** — recent games, 5 at a time, with opening, termination,
  Chess.com accuracy (when available), format/result/opponent filters, and
  month-by-month archive loading.
- **Stockfish 19 review** — every move graded **Brilliant → Blunder**, accuracy
  and average centipawn loss for both players, opening/middlegame/endgame
  accuracy, eval bar and graph, best-move arrow, engine line, label badge on
  the moved piece, and the five critical moments where the game turned.
- **Batch report** — analyze your last 10 games at once: average accuracy,
  blunders per game, weakest phase, White vs Black accuracy and opening
  performance.
- **Exports** — download an annotated PGN (with evals and labels) or a full
  JSON report for any analyzed game.
- **Paste a PGN** — analyze games from Lichess, over-the-board, or anywhere
  else.

## Colorblind-friendly by design

Move quality is **never shown by color alone**:

- Every label has its own **icon and name** (sparkles for Brilliant, star for Great, crown for Best,
  book for Book, warning triangle for Mistake, octagon-cross for Blunder, …).
- The label palette is colorblind-safe (Okabe–Ito inspired, spread across hue
  and brightness).
- The eval graph marks **blunders with diamonds, mistakes with triangles and
  inaccuracies with circles**.
- Result badges always show **W / D / L** as text, and the best-move arrow is
  blue with a written explanation.
- Full keyboard navigation (arrow keys step through the game) and visible
  focus outlines.

## How accuracy works

Accuracy is based on win-percentage loss per move:

1. Each position is evaluated before and after the move; evaluations become
   win percentages (Lichess curve), with eval **capped at ±1000 cp** — beyond
   that the position is decided, and extra centipawns must not keep inflating
   win% loss. Forced mates are capped the same way.
2. The engine's own top move always scores **0 loss** (any gap there is search
   noise between two independent searches).
3. **Book and Forced moves are not scored** — theory moves
   must not inflate a player's accuracy.
4. Per-move accuracy uses the Lichess formula
   `103.1668 · e^(−0.04354 · winLoss) − 3.1669`, with win% loss **capped at
   40 points** — past that the move is simply a blunder and is not scored
   further toward zero.
5. Player accuracy blends a **volatility-weighted mean** (moves in sharp,
   swinging positions count more, 65%) with the **harmonic mean** (blunders
   hurt, 35%). Moves in **decided positions** (win% under 5 or over 95)
   count at reduced weight, since the game is already settled there.

> **Note:** Accuracy is a model, not a measurement — different tools can
> legitimately differ by a few points on the same game. Deep mode, with the
> Full NNUE network, gives the most reliable numbers here.

## Backend + terminal (Rust)

The `backend/` folder is a single Rust program, `nova` — fastest practical
backend language, minimal resources, one small binary, no downloads. It has
a **built-in Rust chess engine** (alpha-beta search, transposition table,
quiescence search, piece-square evaluation), and can optionally drive native
Stockfish for maximum strength.

```bash
cd backend
cargo build --release

./target/release/nova player Hikaru
./target/release/nova analyze --username Hikaru --depth 16
./target/release/nova analyze --pgn game.pgn --depth 24 --json
./target/release/nova analyze --username Hikaru --engine stockfish
./target/release/nova serve --port 8787
# API: GET /health · GET /api/player/:username · POST /api/analyze {pgn, depth}
```

Terminal output uses text tags (`[!!]` Brilliant, `[??]` Blunder, …), never
color alone.

## Languages used

Percentages by lines of code in this repo (lockfiles and generated files
excluded):

| Language | Share | Used for |
| --- | ---: | --- |
| TypeScript + React | 53.4% | Web app: Home / Analyze / About pages, board, labels, accuracy |
| Rust | 29.6% | Backend API, terminal CLI, built-in chess engine |
| CSS | 9.9% | Design system, layout, colorblind-safe styling |
| Markdown | 3.3% | README and design notes |
| YAML | 1.0% | GitHub Actions CI / deploy |
| JavaScript | 0.9% | Engine download script, build config |
| JSON / TOML / HTML / SVG | 1.9% | Configs, page shell, favicon |
| C++ | — | Stockfish 19 engine itself (WebAssembly in browser, optional native binary) — upstream code, not counted above |

## Tech stack

- **React + TypeScript + Vite** — UI and build
- **Rust (Axum + Tokio + shakmaty)** — backend API, terminal CLI, built-in engine
- **Stockfish 19 (WebAssembly)** — browser engine in a Web Worker;
  multi-threaded lite for Fast/Standard, Full NNUE for Deep
- **chess.js** — PGN parsing and move generation
- **react-chessboard** — board rendering
- **Chess.com Published-Data API** — public player and game data
- **GitHub Actions + GitHub Pages** — CI and free hosting; every push to
  `main` tests, builds and deploys automatically

## Run locally

```bash
git clone https://github.com/SazzudinAli765/nova-analyzer.git
cd nova-analyzer
npm install
npm run dev
```

The Stockfish engine files are downloaded automatically on `npm run dev` /
`npm run build` (see `scripts/fetch-engine.mjs`); they are not committed to
the repo.

```bash
npm test        # unit tests
npm run build   # production build into dist/
```

## Contributing

**Contributions are welcome!** Bug reports, accuracy feedback, engine
improvements, accessibility fixes and new features are all appreciated. See
[CONTRIBUTING.md](CONTRIBUTING.md) for setup, project layout and pull-request
guidelines. Found a game where the accuracy looks wrong? Open an issue with
the game link and the numbers — those reports directly improve the model.

## Privacy

Player data comes from Chess.com's public API — the same profile, ratings and
games anyone can see. Analysis happens locally in your browser; nothing you
analyze is sent to a server. There are no accounts, no tracking and no ads.

## License and credits

- Nova Analyzer is free software under the **GPL-3.0** license (see
  [`LICENSE`](LICENSE)), the same license as Stockfish.
- Engine: [Stockfish](https://stockfishchess.org/) by the Stockfish team,
  WebAssembly builds by Nathan Rugg (`stockfish` npm package).
- Data: [Chess.com Published-Data API](https://www.chess.com/news/view/published-data-api).
- Not affiliated with Chess.com or the Stockfish project.

---

**Nova Analyzer — By SazzudinAli**

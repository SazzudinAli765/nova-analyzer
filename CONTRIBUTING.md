# Contributing to Nova Analyzer

**Contributions are welcome — thank you for helping make Nova Analyzer better.**

Nova Analyzer is free software (GPL-3.0) by SazzudinAli. Bug reports, accuracy
comparisons, engine improvements, accessibility fixes, translations and new
features are all appreciated.

## Ways to contribute

- **Report a bug** — open an issue with the game link/PGN, the mode you used
  (Fast / Standard / Deep), your browser, and what looked wrong. A screenshot
  helps a lot.
- **Accuracy mismatch** — if our accuracy/labels differ a lot from Chess.com's
  Game Review on the same game, open an issue with both numbers and the game
  link. These reports directly improve the accuracy model.
- **Suggest a feature** — open an issue describing the problem it solves.
- **Send code** — fork, branch, and open a pull request (see below).

## Development setup

```bash
git clone https://github.com/SazzudinAli765/nova-analyzer.git
cd nova-analyzer
npm install
npm run dev        # Stockfish engine files download automatically
npm test           # unit tests (Vitest)
npm run build      # typecheck + production build
```

Rust backend / terminal:

```bash
cd backend
cargo build --release
cargo test
./target/release/nova player Hikaru
```

## Project layout

| Path | What lives there |
| --- | --- |
| `src/App.tsx` | App shell: Home / Analyze / About, search, game selection |
| `src/components/` | Board review, batch report, profile + game list, label icons |
| `src/lib/analysis.ts` | Labels, accuracy formula, summaries, exports |
| `src/lib/engine.ts` | Stockfish Web Worker wrapper (lite multi-threaded / Full NNUE) |
| `src/lib/chesscom.ts` | Chess.com Published-Data API client |
| `src/lib/types.ts` | Shared types and depth modes |
| `backend/` | Rust API + terminal CLI + built-in chess engine |
| `scripts/fetch-engine.mjs` | Downloads Stockfish builds at build time |
| `public/coi-serviceworker.js` | Cross-origin isolation for multi-threaded engine |

## Pull request guidelines

1. Keep changes focused — one fix or feature per PR.
2. Match the existing style: TypeScript, 2-space indent, single quotes,
   comments that explain *why*, not *what*.
3. **Accessibility is a feature:** move quality must never be shown by color
   alone — every label keeps its icon + text, graph markers keep their shapes.
4. Accuracy/engine changes: explain the reasoning and, if possible, show
   before/after numbers on a real game versus Chess.com's review.
5. Run `npm test` and `npm run build` before opening the PR; CI does the same.
6. Do not commit engine binaries, `node_modules`, or `dist/` — they are
   generated/downloaded at build time.

## License

By contributing, you agree your contribution is licensed under the project's
**GPL-3.0** license, the same license as Stockfish.

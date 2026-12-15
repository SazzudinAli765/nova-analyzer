import { Chess } from 'chess.js';
import type { EngineLine, EngineVariant, PositionEval } from './types';

/**
 * Thin UCI wrapper around the Stockfish 19 WebAssembly worker.
 * The engine file is served from <base>/engine/ (downloaded at build time,
 * see scripts/fetch-engine.mjs) and runs unmodified in its own worker.
 */

export function winPercentFromCp(cp: number): number {
  // Lichess win-percentage curve, eval capped at +/-10 pawns: beyond that the position is decided and extra
  // centipawns must not keep inflating win% loss (that was dragging the
  // losing player's accuracy far too low).
  const capped = Math.max(-1000, Math.min(1000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * capped)) - 1);
}

export function winPercent(cp: number | null, mate: number | null): number {
  if (mate !== null) {
    if (mate === 0) return winPercentFromCp(-1000); // checkmated side to move
    // A forced mate is a decided position, not 99.9%: cap it at the same
    // +/-1000cp ceiling so mate-score swings don't produce 70+ point losses.
    return winPercentFromCp(mate > 0 ? 1000 : -1000);
  }
  return winPercentFromCp(cp ?? 0);
}

function uciToSan(fen: string, uci: string): string | null {
  try {
    const chess = new Chess(fen);
    const move = chess.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: uci.length > 4 ? uci[4] : undefined,
    });
    return move?.san ?? null;
  } catch {
    return null;
  }
}

function pvToSan(fen: string, pvUci: string[], max = 8): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (const uci of pvUci.slice(0, max)) {
    try {
      const move = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        promotion: uci.length > 4 ? uci[4] : undefined,
      });
      if (!move) break;
      out.push(move.san);
    } catch {
      break;
    }
  }
  return out;
}

interface PendingSearch {
  fen: string;
  resolve: (lines: EngineLine[]) => void;
  reject: (err: Error) => void;
  lines: Map<number, EngineLine>;
  bestMove: string | null;
}

export class StockfishEngine {
  private worker: Worker | null = null;
  private ready: Promise<void> | null = null;
  private pending: PendingSearch | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private cache = new Map<string, PositionEval>();
  engineName = 'Stockfish 19';
  /** Which build is loaded: multi-threaded lite, or Full NNUE for Deep. */
  variant: EngineVariant = 'lite';
  private loadedFile = '';

  /**
   * Pick the strongest build this browser can run:
   * - Deep: Full NNUE network (single-threaded, ~94 MB once, then cached).
   * - Fast/Standard: multi-threaded lite when cross-origin isolated
   *   (all CPU cores), else lite single-threaded.
   */
  private engineFile(): string {
    // Deep uses the multi-threaded Full NNUE build when isolation allows:
    // all cores instead of one, which is what made Deep crawl on phones.
    if (this.variant === 'full') {
      return window.crossOriginIsolated ? 'stockfish-19.js' : 'stockfish-19-single.js';
    }
    return window.crossOriginIsolated ? 'stockfish-19-lite.js' : 'stockfish-19-lite-single.js';
  }

  setVariant(variant: EngineVariant) {
    if (variant === this.variant && this.worker) return;
    this.variant = variant;
    if (this.worker && this.loadedFile !== this.engineFile()) {
      this.worker.terminate();
      this.worker = null;
      this.ready = null;
      this.pending = null;
      this.cache.clear();
    }
  }

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.loadedFile = this.engineFile();
      const url = `${import.meta.env.BASE_URL}engine/${this.loadedFile}`;
      this.worker = new Worker(url);
      this.worker.onmessage = (ev: MessageEvent) => this.onLine(String(ev.data));
      this.worker.onerror = () => {
        this.pending?.reject(new Error('Stockfish worker failed to load.'));
        this.pending = null;
      };
    }
    return this.worker;
  }

  private send(cmd: string) {
    this.ensureWorker().postMessage(cmd);
  }

  private onLine(line: string) {
    if (line.startsWith('id name ')) {
      this.engineName = line.slice('id name '.length).trim();
      return;
    }
    const p = this.pending;
    if (!p) return;
    if (line.startsWith('info ') && line.includes(' pv ')) {
      const depth = Number(line.match(/\bdepth (\d+)/)?.[1] ?? 0);
      const multipv = Number(line.match(/\bmultipv (\d+)/)?.[1] ?? 1);
      // UCI scores are from the side-to-move perspective; convert to White.
      const whiteToMove = p.fen.split(' ')[1] !== 'b';
      const cpMatch = line.match(/\bscore cp (-?\d+)/);
      const mateMatch = line.match(/\bscore mate (-?\d+)/);
      const pv = line.split(' pv ')[1]?.trim().split(/\s+/) ?? [];
      const wdl = line.match(/\bwdl (\d+) (\d+) (\d+)/);
      // WDL is from the side-to-move perspective; expected score = win + draw/2.
      const wdlWinWhite = wdl
        ? (() => {
            const expected = (Number(wdl[1]) + Number(wdl[2]) / 2) / 10;
            return whiteToMove ? expected : 100 - expected;
          })()
        : undefined;
      if (!pv.length || (!cpMatch && !mateMatch)) return;
      const sign = whiteToMove ? 1 : -1;
      p.lines.set(multipv, {
        multipv,
        cp: cpMatch ? sign * Number(cpMatch[1]) : null,
        mate: mateMatch ? sign * Number(mateMatch[1]) : null,
        depth,
        wdlWinWhite,
        pvUci: pv,
        pvSan: pvToSan(p.fen, pv),
      });
    } else if (line.startsWith('bestmove')) {
      const best = line.split(/\s+/)[1];
      p.bestMove = best && best !== '(none)' ? best : null;
      const lines = [...p.lines.values()].sort((a, b) => a.multipv - b.multipv);
      this.pending = null;
      p.resolve(lines);
    }
  }

  init(): Promise<void> {
    if (!this.ready) {
      this.ready = new Promise<void>((resolve, reject) => {
        const worker = this.ensureWorker();
        // Deep's Full NNUE build is ~94 MB: on a phone connection the first
        // download alone can take minutes, so it gets a long window. A
        // short timeout here was what left Deep stuck on "took too long".
        const limitMs = this.variant === 'full' ? 240_000 : 60_000;
        const timeout = setTimeout(
          () => reject(new Error('Stockfish took too long to start. Check your connection and try again.')),
          limitMs,
        );
        const handler = (ev: MessageEvent) => {
          const line = String(ev.data);
          if (line.startsWith('id name ')) this.engineName = line.slice('id name '.length).trim();
          if (line === 'uciok') this.send('isready');
          if (line === 'readyok') {
            clearTimeout(timeout);
            worker.removeEventListener('message', handler);
            this.send('setoption name Hash value 256');
            // Stockfish's own win/draw/loss model: a better win% than any
            // centipawn curve, and what server reviews are based on.
            this.send('setoption name UCI_ShowWDL value true');
            if (this.loadedFile === 'stockfish-19-lite.js' || this.loadedFile === 'stockfish-19.js') {
              const threads = Math.max(1, Math.min(8, navigator.hardwareConcurrency || 4));
              this.send(`setoption name Threads value ${threads}`);
            }
            resolve();
          }
        };
        worker.addEventListener('message', handler);
        this.send('uci');
      }).catch((err: Error) => {
        // Never cache a failed start — that wedged the engine until reload.
        this.worker?.terminate();
        this.worker = null;
        this.ready = null;
        if (this.variant === 'full') {
          // Full NNUE could not load (slow network / low memory): fall back
          // to the multi-threaded lite build at the same depth instead of
          // failing the whole review.
          this.variant = 'lite';
          return this.init();
        }
        throw err;
      });
    }
    return this.ready;
  }

  /** Evaluate one position. Searches are serialized through a queue. */
  evaluate(fen: string, depth: number, capMs: number, multiPv = 2): Promise<PositionEval> {
    const cacheKey = `${this.variant}|${fen}|${depth}|${multiPv}`;
    const cached = this.cache.get(cacheKey);
    if (cached) return Promise.resolve(cached);

    const run = async (): Promise<PositionEval> => {
      await this.init();
      const chess = new Chess(fen);
      if (chess.isCheckmate()) {
        // Side to move is mated.
        const whiteMated = chess.turn() === 'w';
        const result: PositionEval = {
          fen,
          bestMoveUci: null,
          bestMoveSan: null,
          lines: [],
          winWhite: whiteMated ? 0 : 100,
          cpWhite: null,
          mateWhite: whiteMated ? -0 : 0,
        };
        this.cache.set(cacheKey, result);
        return result;
      }
      if (chess.isDraw() || chess.isStalemate()) {
        const result: PositionEval = {
          fen,
          bestMoveUci: null,
          bestMoveSan: null,
          lines: [],
          winWhite: 50,
          cpWhite: 0,
          mateWhite: null,
        };
        this.cache.set(cacheKey, result);
        return result;
      }

      const lines = await new Promise<EngineLine[]>((resolve, reject) => {
        this.pending = { fen, resolve, reject, lines: new Map(), bestMove: null };
        this.send(`setoption name MultiPV value ${multiPv}`);
        this.send(`position fen ${fen}`);
        this.send(`go depth ${depth} movetime ${capMs}`);
      });
      const top = lines[0];
      const bestMoveUci = top?.pvUci[0] ?? null;
      const result: PositionEval = {
        fen,
        bestMoveUci,
        bestMoveSan: bestMoveUci ? uciToSan(fen, bestMoveUci) : null,
        lines,
        // Cap at the same decided-position ceiling as the cp curve.
        winWhite: top ? Math.max(2.45, Math.min(97.55, top.wdlWinWhite ?? winPercent(top.cp, top.mate))) : 50,
        cpWhite: top?.cp ?? null,
        mateWhite: top?.mate ?? null,
      };
      this.cache.set(cacheKey, result);
      return result;
    };

    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }

  /**
   * Download the Full NNUE build with progress, into the same cache the
   * service worker serves the worker from. Resolves instantly when the
   * build is already cached, so the download bar only shows once.
   */
  async prefetchFull(onProgress: (pct: number, mbDone: number, mbTotal: number) => void): Promise<void> {
    const wasm = window.crossOriginIsolated ? 'stockfish-19.wasm' : 'stockfish-19-single.wasm';
    const url = `${import.meta.env.BASE_URL}engine/${wasm}`;
    try {
      if ('caches' in window && (await caches.match(url))) return;
    } catch {
      /* cache unavailable: fall through to download */
    }
    const res = await fetch(url);
    if (!res.ok || !res.body) throw new Error('Could not download the Deep engine. Check your connection.');
    const total = Number(res.headers.get('content-length') ?? 99_169_054);
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let done = 0;
    for (;;) {
      const { done: finished, value } = await reader.read();
      if (finished) break;
      if (value) {
        chunks.push(value);
        done += value.length;
        onProgress(Math.min(99, Math.floor((done / total) * 100)), done / 1_000_000, total / 1_000_000);
      }
    }
    try {
      if ('caches' in window) {
        const cache = await caches.open('nova-engine-v1');
        await cache.put(
          url,
          new Response(new Blob(chunks as BlobPart[]), {
            headers: { 'Content-Type': 'application/wasm' },
          }),
        );
      }
    } catch {
      /* caching is best-effort; the HTTP cache still helps */
    }
    onProgress(100, total / 1_000_000, total / 1_000_000);
  }

  stop() {
    if (this.pending) this.send('stop');
  }

  terminate() {
    this.worker?.terminate();
    this.worker = null;
    this.ready = null;
    this.pending = null;
  }
}

/** Shared singleton so the engine + position cache survive across games. */
export const engine = new StockfishEngine();

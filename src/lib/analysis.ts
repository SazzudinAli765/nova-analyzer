/**
 * Game analysis: labels, accuracy and summaries.
 * Accuracy is tuned to land close to Chess.com's Game Review — see the
 * README "How accuracy works" section for the exact method.
 */
import { Chess } from 'chess.js';
import type {
  AnalyzedMove,
  ChessGame,
  GameAnalysis,
  MoveLabel,
  PlayerGameSummary,
  PositionEval,
} from './types';
import { engine } from './engine';

const PIECE_VALUES: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

export const LABEL_ORDER: MoveLabel[] = [
  'Brilliant',
  'Great',
  'Best',
  'Excellent',
  'Good',
  'Book',
  'Forced',
  'Inaccuracy',
  'Mistake',
  'Blunder',
];

/**
 * Colorblind-safe palette (Okabe–Ito inspired, spread across hue AND
 * brightness). Color is never the only signal: every label also has its
 * own icon and text, and graph markers use different shapes.
 */
export const LABEL_COLORS: Record<MoveLabel, string> = {
  Brilliant: '#00c2a8',
  Great: '#56b4e9',
  Best: '#009e73',
  Excellent: '#7fd08a',
  Good: '#b8c4ce',
  Book: '#cc79a7',
  Forced: '#8a94a6',
  Inaccuracy: '#f0e442',
  Mistake: '#e69f00',
  Blunder: '#d55e00',
};

export const LABEL_DESCRIPTIONS: Record<MoveLabel, string> = {
  Brilliant: 'A sacrifice that is also the engine’s best move.',
  Great: 'The only move that holds the position.',
  Best: 'The engine’s top choice.',
  Excellent: 'Nearly as good as the best move.',
  Good: 'A solid move with a small loss.',
  Book: 'Known opening theory.',
  Forced: 'The only legal move.',
  Inaccuracy: 'A small mistake — win chance slips.',
  Mistake: 'A clear error — the position worsens.',
  Blunder: 'A serious error — the game can turn on it.',
};

/** Lichess-style per-move accuracy from win-percentage loss. */
export function moveAccuracy(winLoss: number): number {
  if (winLoss <= 0) return 100;
  // Loss capped at 40 points: past that the move is simply a blunder, and
  // Chess.com does not keep scoring it toward zero. Uncapped, a few huge
  // losses in lost positions dragged the loser's accuracy far below theirs.
  const loss = Math.min(winLoss, 40);
  const acc = 103.1668 * Math.exp(-0.04354 * loss) - 3.1669;
  return Math.max(0, Math.min(100, acc));
}

export function classifyMove(args: {
  winLoss: number;
  playedBest: boolean;
  isForced: boolean;
  ply: number;
  /** Win% gap between best and second-best line, mover perspective. */
  gapToSecond: number;
  isSacrifice: boolean;
}): MoveLabel {
  const { winLoss, playedBest, isForced, ply, gapToSecond, isSacrifice } = args;
  if (isForced) return 'Forced';
  if (ply < 10 && winLoss < 5) return 'Book';
  if (playedBest || winLoss < 0.5) {
    if (isSacrifice && gapToSecond >= 5) return 'Brilliant';
    if (gapToSecond >= 10) return 'Great';
    return 'Best';
  }
  if (winLoss < 2) return 'Excellent';
  if (winLoss < 5) return 'Good';
  if (winLoss < 10) return 'Inaccuracy';
  if (winLoss < 20) return 'Mistake';
  return 'Blunder';
}

function phaseOf(fen: string, ply: number): AnalyzedMove['phase'] {
  const board = fen.split(' ')[0];
  let material = 0;
  for (const ch of board) {
    const v = PIECE_VALUES[ch.toLowerCase()];
    if (v && ch.toLowerCase() !== 'p') material += v;
  }
  if (material <= 26) return 'Endgame';
  if (ply < 24) return 'Opening';
  return 'Middlegame';
}

function cpForLoss(evalPos: PositionEval): number {
  if (evalPos.mateWhite !== null) return evalPos.mateWhite >= 0 ? 1000 : -1000;
  return Math.max(-1000, Math.min(1000, evalPos.cpWhite ?? 0));
}

export interface ParsedGame {
  fens: string[]; // fens[i] = position before ply i; last entry = final position
  sans: string[];
  ucis: string[];
  colors: Array<'w' | 'b'>;
  captures: boolean[];
  checks: boolean[];
  sacrifices: boolean[];
  legalMoveCounts: number[];
}

export function parseGame(pgn: string): ParsedGame {
  const chess = new Chess();
  chess.loadPgn(pgn);
  const history = chess.history({ verbose: true });
  const replay = new Chess();
  // Respect a custom start position if the PGN has one.
  const startFen = chess.header()['FEN'];
  if (startFen) replay.load(startFen);

  const out: ParsedGame = {
    fens: [],
    sans: [],
    ucis: [],
    colors: [],
    captures: [],
    checks: [],
    sacrifices: [],
    legalMoveCounts: [],
  };

  for (const move of history) {
    out.fens.push(replay.fen());
    out.legalMoveCounts.push(replay.moves().length);
    const played = replay.move(move.san);
    if (!played) break;
    out.sans.push(played.san);
    out.ucis.push(played.from + played.to + (played.promotion ?? ''));
    out.colors.push(played.color);
    out.captures.push(Boolean(played.captured));
    out.checks.push(played.san.includes('+') || played.san.includes('#'));
    // Sacrifice: moved a piece worth at least 2 more than what it captured,
    // and the opponent can now capture it with something cheaper or equal.
    const movedValue = PIECE_VALUES[played.piece] ?? 0;
    const capturedValue = played.captured ? (PIECE_VALUES[played.captured] ?? 0) : 0;
    let sacrifice = false;
    if (movedValue - capturedValue >= 2 && !replay.isCheckmate()) {
      const replies = replay.moves({ verbose: true });
      sacrifice = replies.some(
        (r) =>
          r.to === played.to && r.captured === played.piece && (PIECE_VALUES[r.piece] ?? 0) <= movedValue,
      );
    }
    out.sacrifices.push(sacrifice);
  }
  out.fens.push(replay.fen());
  return out;
}

/**
 * Game accuracy the Lichess/Chess.com way:
 * - Book and Forced moves are not scored (Chess.com excludes theory; counting
 *   92% opening moves was inflating the winner's number).
 * - Aggregation blends a volatility-weighted mean (moves in sharp, swinging
 *   positions count more, 65%) with the harmonic mean (blunders hurt, 35%).
 *   An even blend punished the losing side far more than Chess.com does.
 * - Moves in decided positions (mover win% under 5 or over 95) count at
 *   reduced weight: the game is already settled there.
 */
export function gameAccuracy(accs: number[], weights: number[]): number {
  if (!accs.length) return 100;
  const wSum = weights.reduce((a, b) => a + b, 0) || accs.length;
  const weighted = accs.reduce((a, acc, i) => a + acc * (weights[i] ?? 1), 0) / wSum;
  const harmonic = accs.length / accs.reduce((a, b) => a + 1 / Math.max(10, b), 0);
  return weighted * 0.65 + harmonic * 0.35;
}

/** Volatility weight per ply: std-dev of White win% in a window around the move. */
function volatilityWeights(winWhiteSeq: number[]): number[] {
  const n = winWhiteSeq.length;
  const windowSize = Math.max(2, Math.min(8, Math.ceil(n / 10)));
  return winWhiteSeq.map((_, i) => {
    const from = Math.max(0, i - windowSize);
    const slice = winWhiteSeq.slice(from, i + 1);
    const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
    const sd = Math.sqrt(slice.reduce((a, b) => a + (b - mean) ** 2, 0) / slice.length);
    return Math.max(0.5, Math.min(12, sd));
  });
}

function summarize(moves: AnalyzedMove[], color: 'w' | 'b', weights: number[]): PlayerGameSummary {
  const mine = moves.filter((m) => m.color === color);
  const counts = Object.fromEntries(LABEL_ORDER.map((l) => [l, 0])) as Record<MoveLabel, number>;
  for (const m of mine) counts[m.label]++;

  const scored = mine.filter((m) => m.label !== 'Forced' && m.label !== 'Book');
  const weightOf = (m: AnalyzedMove) => {
    const moverWin = color === 'w' ? m.evalBefore.winWhite : 100 - m.evalBefore.winWhite;
    const decided = moverWin < 5 || moverWin > 95 ? 0.35 : moverWin < 10 || moverWin > 90 ? 0.6 : 1;
    return (weights[m.ply] ?? 1) * decided;
  };
  const accuracy = gameAccuracy(
    scored.map((m) => m.accuracy),
    scored.map(weightOf),
  );
  const acpl = scored.length ? scored.reduce((a, m) => a + m.cpLoss, 0) / scored.length : 0;

  const phaseAccuracy: PlayerGameSummary['phaseAccuracy'] = {};
  for (const phase of ['Opening', 'Middlegame', 'Endgame'] as const) {
    const inPhase = scored.filter((m) => m.phase === phase);
    if (inPhase.length >= 2) {
      phaseAccuracy[phase] = gameAccuracy(
        inPhase.map((m) => m.accuracy),
        inPhase.map(weightOf),
      );
    }
  }
  return { accuracy, acpl, counts, phaseAccuracy };
}

export interface AnalyzeOptions {
  depth: number;
  capMs: number;
  engineVariant?: 'lite' | 'full';
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

/** Analyze every move of a game with Stockfish. */
export async function analyzeGame(game: ChessGame, opts: AnalyzeOptions): Promise<GameAnalysis> {
  engine.setVariant(opts.engineVariant ?? 'lite');
  const parsed = parseGame(game.pgn);
  const total = parsed.fens.length;
  const evals: PositionEval[] = [];

  for (let i = 0; i < total; i++) {
    if (opts.signal?.aborted) {
      engine.stop();
      throw new DOMException('Analysis cancelled', 'AbortError');
    }
    // MultiPV 2 before each move (for Great/Brilliant detection), 1 for the final position.
    const multiPv = i < total - 1 ? 2 : 1;
    evals.push(await engine.evaluate(parsed.fens[i], opts.depth, opts.capMs, multiPv));
    opts.onProgress?.(i + 1, total);
  }

  const buildMoves = (): AnalyzedMove[] =>
    parsed.sans.map((san, ply) => {
      const color = parsed.colors[ply];
      const before = evals[ply];
      const after = evals[ply + 1];
      const winBefore = color === 'w' ? before.winWhite : 100 - before.winWhite;
      const winAfter = color === 'w' ? after.winWhite : 100 - after.winWhite;
      const playedBest = before.bestMoveUci === parsed.ucis[ply];
      // The engine's own top move cannot lose win%: any gap here is search
      // noise between two independent searches, and counting it punished
      // best moves (and inflated/deflated both players vs Chess.com).
      const winLoss = playedBest ? 0 : Math.max(0, winBefore - winAfter);

      const cpBefore = color === 'w' ? cpForLoss(before) : -cpForLoss(before);
      const cpAfter = color === 'w' ? cpForLoss(after) : -cpForLoss(after);
      const cpLoss = Math.min(1000, Math.max(0, cpBefore - cpAfter));

      let gapToSecond = 0;
      if (before.lines.length >= 2) {
        const [first, second] = before.lines;
        const winFirst = color === 'w' ? winOf(first) : 100 - winOf(first);
        const winSecond = color === 'w' ? winOf(second) : 100 - winOf(second);
        gapToSecond = Math.max(0, winFirst - winSecond);
      }

      const label = classifyMove({
        winLoss,
        playedBest,
        isForced: parsed.legalMoveCounts[ply] <= 1,
        ply,
        gapToSecond,
        isSacrifice: parsed.sacrifices[ply],
      });

      return {
        ply,
        moveNumber: Math.floor(ply / 2) + 1,
        color,
        san,
        uci: parsed.ucis[ply],
        fenBefore: parsed.fens[ply],
        fenAfter: parsed.fens[ply + 1],
        label,
        winLoss,
        cpLoss,
        accuracy: moveAccuracy(winLoss),
        evalBefore: before,
        evalAfter: after,
        bestMoveSan: before.bestMoveSan,
        bestMoveUci: before.bestMoveUci,
        phase: phaseOf(parsed.fens[ply], ply),
        isCapture: parsed.captures[ply],
        isCheck: parsed.checks[ply],
      };
    });

  let moves = buildMoves();

  // Second pass: the moves that decide accuracy and labels are the big
  // losses, so re-search those positions deeper (depth +4, double time)
  // before grading them. Quiet positions keep the first-pass eval.
  const criticalPlies = new Set<number>();
  for (const m of moves) {
    if (m.winLoss >= 8) {
      criticalPlies.add(m.ply);
      criticalPlies.add(m.ply + 1);
    }
  }
  if (criticalPlies.size && !opts.signal?.aborted) {
    for (const i of [...criticalPlies].sort((a, b) => a - b)) {
      if (opts.signal?.aborted) break;
      const multiPv = i < total - 1 ? 2 : 1;
      evals[i] = await engine.evaluate(parsed.fens[i], opts.depth + 4, opts.capMs * 2, multiPv);
    }
    moves = buildMoves();
  }

  const critical = [...moves]
    .filter((m) => m.winLoss >= 10)
    .sort((a, b) => b.winLoss - a.winLoss)
    .slice(0, 5)
    .sort((a, b) => a.ply - b.ply);

  return {
    game,
    depth: opts.depth,
    moves,
    white: summarize(moves, 'w', volatilityWeights(evals.map((e) => e.winWhite))),
    black: summarize(moves, 'b', volatilityWeights(evals.map((e) => e.winWhite))),
    critical,
    analyzedAt: Date.now(),
  };
}

function winOf(line: { cp: number | null; mate: number | null; wdlWinWhite?: number }): number {
  if (line.wdlWinWhite !== undefined) return Math.max(2.45, Math.min(97.55, line.wdlWinWhite));
  if (line.mate !== null) return line.mate > 0 ? 97.55 : 2.45; // capped like winPercent()
  const cp = line.cp ?? 0;
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export function formatEval(cpWhite: number | null, mateWhite: number | null): string {
  if (mateWhite !== null) {
    if (mateWhite === 0) return '#';
    return mateWhite > 0 ? `M${mateWhite}` : `-M${Math.abs(mateWhite)}`;
  }
  const pawns = (cpWhite ?? 0) / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(2)}`;
}

/** Annotated PGN with evals + labels, ready to import anywhere. */
export function annotatedPgn(analysis: GameAnalysis): string {
  const { game, moves } = analysis;
  const headers = [
    `[Event "Chess.com ${game.timeClass} game"]`,
    `[Site "Chess.com"]`,
    `[Date "${new Date(game.endTime * 1000).toISOString().slice(0, 10).replaceAll('-', '.')}"]`,
    `[White "${game.white.username}"]`,
    `[Black "${game.black.username}"]`,
    `[WhiteElo "${game.white.rating}"]`,
    `[BlackElo "${game.black.rating}"]`,
    `[Opening "${game.opening}"]`,
    `[Annotator "Nova Analyzer by SazzudinAli (Stockfish 19, depth ${analysis.depth})"]`,
    '',
  ].join('\n');

  const parts: string[] = [];
  for (const m of moves) {
    if (m.color === 'w') parts.push(`${m.moveNumber}.`);
    const evalText = formatEval(m.evalAfter.cpWhite, m.evalAfter.mateWhite);
    const note =
      m.label === 'Best' || m.label === 'Book' || m.label === 'Forced'
        ? `{${m.label} · eval ${evalText}}`
        : `{${m.label} · eval ${evalText}${m.bestMoveSan && m.bestMoveSan !== m.san ? ` · best was ${m.bestMoveSan}` : ''}}`;
    parts.push(m.san, note);
  }
  return `${headers}${parts.join(' ')}\n`;
}

export function analysisJson(analysis: GameAnalysis): string {
  return JSON.stringify(
    {
      tool: 'Nova Analyzer',
      author: 'SazzudinAli',
      engine: 'Stockfish 19',
      depth: analysis.depth,
      game: {
        url: analysis.game.url,
        white: analysis.game.white,
        black: analysis.game.black,
        opening: analysis.game.opening,
        timeClass: analysis.game.timeClass,
        timeControl: analysis.game.timeControl,
      },
      summary: { white: analysis.white, black: analysis.black },
      moves: analysis.moves.map((m) => ({
        ply: m.ply,
        moveNumber: m.moveNumber,
        color: m.color,
        san: m.san,
        label: m.label,
        winLoss: Number(m.winLoss.toFixed(2)),
        cpLoss: Math.round(m.cpLoss),
        accuracy: Number(m.accuracy.toFixed(1)),
        bestMove: m.bestMoveSan,
        phase: m.phase,
      })),
    },
    null,
    2,
  );
}

export function downloadText(filename: string, text: string, mime = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

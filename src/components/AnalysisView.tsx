/**
 * Move-by-move game review: board, eval bar/graph, labels, accuracy,
 * critical moments and exports. Grading logic is in lib/analysis.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chessboard } from 'react-chessboard';
import {
  Brain,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Download,
  FileJson,
  FileText,
  Flame,
  RotateCcw,
  Square,
} from 'lucide-react';
import type { ChessGame, DepthMode, GameAnalysis, MoveLabel } from '../lib/types';
import { LabelIcon } from './LabelIcon';
import { DEPTH_MODES } from '../lib/types';
import { engine } from '../lib/engine';
import {
  LABEL_COLORS,
  LABEL_ORDER,
  analysisJson,
  analyzeGame,
  annotatedPgn,
  downloadText,
  formatEval,
  parseGame,
} from '../lib/analysis';

interface Props {
  game: ChessGame;
  username: string;
  depthMode: DepthMode;
  setDepthMode: (mode: DepthMode) => void;
  cached?: GameAnalysis;
  onAnalyzed: (analysis: GameAnalysis) => void;
}

export function AnalysisView({ game, username, depthMode, setDepthMode, cached, onAnalyzed }: Props) {
  const [analysis, setAnalysis] = useState<GameAnalysis | null>(cached ?? null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<{ pct: number; mbDone: number; mbTotal: number } | null>(null);
  const [ply, setPly] = useState(-1);
  const playerColor = game.white.username.toLowerCase() === username.toLowerCase() ? 'white' : 'black';
  const [orientation, setOrientation] = useState<'white' | 'black'>(playerColor);
  const abortRef = useRef<AbortController | null>(null);
  const runIdRef = useRef(0);

  const startFen = useMemo(() => {
    try {
      return parseGame(game.pgn).fens[0];
    } catch {
      return 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    }
  }, [game.pgn]);

  const run = useCallback(
    async (mode: DepthMode) => {
      const runId = ++runIdRef.current;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setError(null);
      try {
        if (DEPTH_MODES[mode].engine === 'full') {
          // Deep's Full NNUE build downloads once (~94 MB) with a visible
          // bar; options stay locked until it is ready.
          let shown = false;
          await engine.prefetchFull((pct, mbDone, mbTotal) => {
            if (runIdRef.current !== runId) return;
            shown = true;
            setDownloading({ pct, mbDone, mbTotal });
          });
          if (shown && runIdRef.current === runId) setDownloading(null);
          if (runIdRef.current !== runId) return;
        }
        setProgress({ done: 0, total: 1 });
        const result = await analyzeGame(game, {
          depth: DEPTH_MODES[mode].depth,
          capMs: DEPTH_MODES[mode].capMs,
          engineVariant: DEPTH_MODES[mode].engine,
          signal: controller.signal,
          onProgress: (done, total) => {
            if (runIdRef.current === runId) setProgress({ done, total });
          },
        });
        if (runIdRef.current !== runId) return;
        setAnalysis(result);
        setPly(-1);
        onAnalyzed(result);
      } catch (err) {
        if (runIdRef.current !== runId) return;
        if (err instanceof DOMException && err.name === 'AbortError') {
          setError('Analysis cancelled. Press Analyze to run it again.');
        } else {
          setError(err instanceof Error ? err.message : 'Analysis failed. Try again.');
        }
      } finally {
        if (runIdRef.current === runId) {
          setProgress(null);
          setDownloading(null);
        }
      }
    },
    [game, onAnalyzed],
  );

  // Auto-analyze when a new game is opened (unless we already have this depth cached).
  useEffect(() => {
    setOrientation(playerColor);
    setPly(-1);
    if (cached && cached.depth === DEPTH_MODES[depthMode].depth) {
      setAnalysis(cached);
      return;
    }
    setAnalysis(null);
    void run(depthMode);
    return () => abortRef.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.url]);

  const changeDepth = (mode: DepthMode) => {
    setDepthMode(mode);
    void run(mode);
  };

  const moves = analysis?.moves ?? [];
  const selected = ply >= 0 ? moves[ply] : undefined;
  const fen = selected ? selected.fenAfter : startFen;
  const evalNow = selected ? selected.evalAfter : moves[0]?.evalBefore;
  const winWhite = evalNow?.winWhite ?? 50;
  const evalText = evalNow ? formatEval(evalNow.cpWhite, evalNow.mateWhite) : '0.00';
  const evalBarText = evalNow?.mateWhite != null ? evalText : evalText.replace(/\.\d$/, '');

  const arrows = useMemo(() => {
    if (!selected?.bestMoveUci || selected.bestMoveUci === selected.uci) return [];
    return [
      {
        startSquare: selected.bestMoveUci.slice(0, 2),
        endSquare: selected.bestMoveUci.slice(2, 4),
        color: 'rgba(86, 180, 233, 0.9)',
      },
    ];
  }, [selected]);

  const squareStyles = useMemo(() => {
    if (!selected) return {};
    const color = LABEL_COLORS[selected.label];
    return {
      [selected.uci.slice(0, 2)]: { backgroundColor: `${color}55` },
      [selected.uci.slice(2, 4)]: { backgroundColor: `${color}88` },
    };
  }, [selected]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (!moves.length) return;
      if (ev.key === 'ArrowRight') setPly((p) => Math.min(moves.length - 1, p + 1));
      if (ev.key === 'ArrowLeft') setPly((p) => Math.max(-1, p - 1));
      if (ev.key === 'Home') setPly(-1);
      if (ev.key === 'End') setPly(moves.length - 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [moves.length]);

  // Label icon badge sits on the moved piece's destination square,
  // so the label is readable by icon, not color alone.
  const badgePos = useMemo(() => {
    if (!selected) return null;
    const file = selected.uci.charCodeAt(2) - 97; // a=0 … h=7
    const rank = Number(selected.uci[3]); // 1 … 8
    const col = orientation === 'white' ? file : 7 - file;
    const row = orientation === 'white' ? 8 - rank : rank - 1;
    return { left: `${(col + 1) * 12.5}%`, top: `${row * 12.5}%` };
  }, [selected, orientation]);

  const topPlayer = orientation === 'white' ? game.black : game.white;
  const bottomPlayer = orientation === 'white' ? game.white : game.black;
  const whiteBarHeight = orientation === 'white' ? winWhite : 100 - winWhite;

  return (
    <section className="panel" aria-label="Game analysis">
      <h2>
        <Brain className="panel-icon" size={21} />
        {game.white.username} vs {game.black.username}
        <span className="muted" style={{ fontSize: 14, fontWeight: 500 }}>
          {game.opening} · {game.timeClass}
        </span>
      </h2>

      <div className="depth-picker" role="group" aria-label="Engine depth">
        {(Object.keys(DEPTH_MODES) as DepthMode[]).map((mode) => (
          <button
            key={mode}
            className={`depth-option${depthMode === mode ? ' active' : ''}`}
            onClick={() => changeDepth(mode)}
            disabled={downloading !== null || (progress !== null && depthMode === mode)}
          >
            <b>{DEPTH_MODES[mode].label}</b>
            <span>{DEPTH_MODES[mode].blurb}</span>
          </button>
        ))}
        {progress || downloading ? (
          <button
            className="btn"
            onClick={() => {
              runIdRef.current++;
              abortRef.current?.abort();
              setDownloading(null);
              setProgress(null);
              setError('Analysis cancelled. Press Analyze to run it again.');
            }}
          >
            <Square size={16} /> Cancel
          </button>
        ) : (
          <button className="btn" onClick={() => void run(depthMode)}>
            <Brain size={16} /> {analysis ? 'Re-analyze' : 'Analyze'}
          </button>
        )}
      </div>

      {downloading && (
        <div className="progress-wrap" aria-live="polite">
          <div
            className="progress-track"
            role="progressbar"
            aria-valuenow={downloading.pct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Deep engine download progress"
          >
            <div className="progress-fill" style={{ width: `${downloading.pct}%` }} />
          </div>
          <div className="progress-text">
            <span>
              Downloading Deep engine… {downloading.mbDone.toFixed(0)} of {downloading.mbTotal.toFixed(0)} MB
            </span>
            <span className="progress-pct">{downloading.pct}%</span>
            <span>One time only — cached after this</span>
          </div>
        </div>
      )}

      {progress &&
        (() => {
          // Live percentage. It holds at 99% while the final deeper
          // re-checks run, so a full bar never claims "done" early.
          const pct = progress.total
            ? Math.min(99, Math.floor((progress.done / progress.total) * 100))
            : 0;
          return (
            <div className="progress-wrap" aria-live="polite">
              <div
                className="progress-track"
                role="progressbar"
                aria-valuenow={pct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Analysis progress"
              >
                <div className="progress-fill" style={{ width: `${pct}%` }} />
              </div>
              <div className="progress-text">
                <span>
                  Stockfish 19 analyzing… position {progress.done} of {progress.total}
                </span>
                <span className="progress-pct">{pct}%</span>
                <span>Depth {DEPTH_MODES[depthMode].depth} · runs in your browser</span>
              </div>
            </div>
          );
        })()}
      {error && <div className="error-banner">{error}</div>}

      <div className="analysis-grid">
        <div>
          <div className="board-players">
            <span>{topPlayer.username}</span>
            <span className="bp-rating">{topPlayer.rating}</span>
          </div>
          <div className="board-wrap">
            <div className="eval-bar" aria-label={`Evaluation ${evalText}`}>
              <div className="eval-bar-white" style={{ height: `${whiteBarHeight}%` }} />
              <div className="eval-bar-label" style={{ bottom: 0 }}>
                {evalBarText}
              </div>
            </div>
            <div className="board-box">
              <Chessboard
                options={{
                  position: fen,
                  boardOrientation: orientation,
                  allowDragging: false,
                  allowDrawingArrows: false,
                  arrows,
                  squareStyles,
                  darkSquareStyle: { backgroundColor: '#739552' },
                  lightSquareStyle: { backgroundColor: '#ece0d1' },
                  boardStyle: { borderRadius: '8px', overflow: 'hidden' },
                }}
              />
              {selected && badgePos && (
                <span
                  className="piece-label-badge"
                  style={{
                    ...badgePos,
                    borderColor: LABEL_COLORS[selected.label],
                    color: LABEL_COLORS[selected.label],
                  }}
                  role="img"
                  aria-label={`${selected.san}: ${selected.label}`}
                  title={`${selected.san}: ${selected.label}`}
                >
                  <LabelIcon label={selected.label} size={18} />
                </span>
              )}
            </div>
          </div>
          <div className="board-players">
            <span>{bottomPlayer.username}</span>
            <span className="bp-rating">{bottomPlayer.rating}</span>
          </div>

          <div className="board-controls">
            <button
              className="icon-btn"
              aria-label="First position"
              disabled={!moves.length}
              onClick={() => setPly(-1)}
            >
              <ChevronsLeft size={19} />
            </button>
            <button
              className="icon-btn"
              aria-label="Previous move"
              disabled={!moves.length}
              onClick={() => setPly((p) => Math.max(-1, p - 1))}
            >
              <ChevronLeft size={19} />
            </button>
            <button
              className="icon-btn"
              aria-label="Next move"
              disabled={!moves.length}
              onClick={() => setPly((p) => Math.min(moves.length - 1, p + 1))}
            >
              <ChevronRight size={19} />
            </button>
            <button
              className="icon-btn"
              aria-label="Last move"
              disabled={!moves.length}
              onClick={() => setPly(moves.length - 1)}
            >
              <ChevronsRight size={19} />
            </button>
            <button
              className="icon-btn"
              aria-label="Flip board"
              onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
            >
              <RotateCcw size={18} />
            </button>
            <span className="muted" style={{ fontSize: 13 }}>
              {selected
                ? `Move ${selected.moveNumber}${selected.color === 'b' ? '…' : '.'} ${selected.san}`
                : 'Start position · use ← → keys'}
            </span>
          </div>

          {analysis && <EvalGraph analysis={analysis} ply={ply} onSelect={setPly} />}
        </div>

        <div>
          {analysis ? (
            <>
              <div className="summary-cards">
                <SummaryCard name={game.white.username} rating={game.white.rating} summary={analysis.white} />
                <SummaryCard name={game.black.username} rating={game.black.rating} summary={analysis.black} />
              </div>

              <div className="move-detail" aria-live="polite">
                {selected ? (
                  <>
                    <div className="md-title">
                      <span>
                        {selected.moveNumber}
                        {selected.color === 'b' ? '…' : '.'} {selected.san}
                      </span>
                      <span className="label-badge" style={{ background: LABEL_COLORS[selected.label] }}>
                        <LabelIcon label={selected.label} size={14} /> {selected.label}
                      </span>
                      <span className="mono muted" style={{ fontSize: 13.5 }}>
                        eval {formatEval(selected.evalAfter.cpWhite, selected.evalAfter.mateWhite)}
                      </span>
                    </div>
                    <div className="md-body">
                      {selected.label === 'Best' ||
                      selected.label === 'Great' ||
                      selected.label === 'Brilliant'
                        ? 'Engine’s top choice.'
                        : selected.bestMoveSan && selected.bestMoveSan !== selected.san
                          ? `Best was ${selected.bestMoveSan} (blue arrow). `
                          : ''}
                      {selected.winLoss >= 0.5
                        ? `Win chance lost: ${selected.winLoss.toFixed(1)} points · ${selected.phase.toLowerCase()}`
                        : `No win chance lost · ${selected.phase.toLowerCase()}`}
                      {selected.evalBefore.lines[0]?.pvSan.length
                        ? ` · Engine line: ${selected.evalBefore.lines[0].pvSan.join(' ')}`
                        : ''}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="md-title">Game review ready</div>
                    <div className="md-body">
                      Click any move, a critical moment, or use the arrow keys to step through the game. Blue
                      arrow = engine’s best move. Every label has its own icon, so you never need color alone
                      to read the review.
                    </div>
                  </>
                )}
              </div>

              {analysis.critical.length > 0 && (
                <div className="critical-list">
                  <h3 style={{ fontSize: 15, display: 'flex', gap: 8, alignItems: 'center' }}>
                    <Flame size={17} color="#f5b544" /> Critical moments
                  </h3>
                  {analysis.critical.map((m) => (
                    <button key={m.ply} className="critical-item" onClick={() => setPly(m.ply)}>
                      <LabelIcon label={m.label} size={15} />
                      <span>
                        <b>
                          {m.moveNumber}
                          {m.color === 'b' ? '…' : '.'} {m.san}
                        </b>{' '}
                        <span className="muted">
                          {m.label} · lost {m.winLoss.toFixed(1)} win points
                          {m.bestMoveSan ? ` · best was ${m.bestMoveSan}` : ''}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}

              <MoveList analysis={analysis} ply={ply} onSelect={setPly} />

              <div className="export-row">
                <button
                  className="btn btn-small"
                  onClick={() =>
                    downloadText(
                      `nova-analyzer-${game.white.username}-vs-${game.black.username}.pgn`,
                      annotatedPgn(analysis),
                    )
                  }
                >
                  <FileText size={15} /> Annotated PGN
                </button>
                <button
                  className="btn btn-small"
                  onClick={() =>
                    downloadText(
                      `nova-analyzer-${game.white.username}-vs-${game.black.username}.json`,
                      analysisJson(analysis),
                      'application/json',
                    )
                  }
                >
                  <FileJson size={15} /> JSON report
                </button>
                <a className="btn btn-small" href={game.url} target="_blank" rel="noreferrer">
                  <Download size={15} /> Original on Chess.com
                </a>
              </div>
            </>
          ) : (
            <div className="move-detail">
              <div className="md-title">{progress ? 'Analyzing every move…' : 'Ready to analyze'}</div>
              <div className="md-body">
                Stockfish 19 evaluates each position at depth {DEPTH_MODES[depthMode].depth}, then Nova
                Analyzer labels every move, calculates accuracy for both players, and finds the critical
                moments. Nothing is uploaded — it all runs on your device.
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function SummaryCard({
  name,
  rating,
  summary,
}: {
  name: string;
  rating: number;
  summary: GameAnalysis['white'];
}) {
  const phases = Object.entries(summary.phaseAccuracy)
    .map(([phase, acc]) => `${phase} ${acc?.toFixed(0)}%`)
    .join(' · ');
  return (
    <div className="summary-card">
      <div className="sc-name">
        {name}{' '}
        <span className="muted mono" style={{ fontSize: 13 }}>
          ({rating})
        </span>
      </div>
      <div className="sc-accuracy">{summary.accuracy.toFixed(1)}%</div>
      <div className="sc-sub">
        accuracy · avg centipawn loss {summary.acpl.toFixed(0)}
        {phases ? (
          <>
            <br />
            {phases}
          </>
        ) : null}
      </div>
      <div className="label-counts">
        {LABEL_ORDER.filter((l: MoveLabel) => summary.counts[l] > 0).map((label) => (
          <span className="label-chip" key={label}>
            <LabelIcon label={label} size={14} />
            {label} {summary.counts[label]}
          </span>
        ))}
      </div>
    </div>
  );
}

function MoveList({
  analysis,
  ply,
  onSelect,
}: {
  analysis: GameAnalysis;
  ply: number;
  onSelect: (ply: number) => void;
}) {
  const pairs: Array<[GameAnalysis['moves'][number] | undefined, GameAnalysis['moves'][number] | undefined]> =
    [];
  for (let i = 0; i < analysis.moves.length; i += 2) {
    pairs.push([analysis.moves[i], analysis.moves[i + 1]]);
  }
  return (
    <div className="move-list" aria-label="Move list">
      {pairs.map(([white, black], i) => (
        <div className="move-pair" key={i}>
          <div className="move-num">{i + 1}.</div>
          {[white, black].map((m) =>
            m ? (
              <button
                key={m.ply}
                className={`move-cell sev-${m.label.toLowerCase()}${ply === m.ply ? ' active' : ''}`}
                onClick={() => onSelect(m.ply)}
                title={`${m.label} · win loss ${m.winLoss.toFixed(1)}`}
              >
                <LabelIcon label={m.label} size={15} />
                {m.san}
                <span className="mv-eval">{formatEval(m.evalAfter.cpWhite, m.evalAfter.mateWhite)}</span>
              </button>
            ) : (
              <span key="empty" />
            ),
          )}
        </div>
      ))}
    </div>
  );
}

function EvalGraph({
  analysis,
  ply,
  onSelect,
}: {
  analysis: GameAnalysis;
  ply: number;
  onSelect: (ply: number) => void;
}) {
  const W = 600;
  const H = 120;
  const points = useMemo(() => {
    const wins = [
      analysis.moves[0]?.evalBefore.winWhite ?? 50,
      ...analysis.moves.map((m) => m.evalAfter.winWhite),
    ];
    return wins.map((win, i) => ({
      x: wins.length > 1 ? (i / (wins.length - 1)) * W : 0,
      y: H - (win / 100) * H,
      win,
    }));
  }, [analysis]);

  const line = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const area = `0,${H} ${line} ${W},${H}`;

  return (
    <div className="eval-graph">
      <h3>Evaluation graph — White win %</h3>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        height="110"
        role="img"
        aria-label="Evaluation graph"
        onClick={(ev) => {
          const rect = (ev.currentTarget as SVGSVGElement).getBoundingClientRect();
          const ratio = (ev.clientX - rect.left) / rect.width;
          const idx = Math.round(ratio * (points.length - 1));
          onSelect(Math.max(-1, Math.min(analysis.moves.length - 1, idx - 1)));
        }}
        style={{ cursor: 'pointer', display: 'block' }}
      >
        <line x1="0" y1={H / 2} x2={W} y2={H / 2} stroke="#39434d" strokeDasharray="4 4" />
        <polygon points={area} fill="rgba(245,181,68,0.16)" />
        <polyline points={line} fill="none" stroke="#f5b544" strokeWidth="2" />
        {analysis.moves
          .filter((m) => m.label === 'Blunder' || m.label === 'Mistake' || m.label === 'Inaccuracy')
          .map((m) => {
            const p = points[m.ply + 1];
            if (!p) return null;
            const r = m.label === 'Blunder' ? 6 : 5;
            // Shape carries the meaning too: diamond = blunder,
            // triangle = mistake, circle = inaccuracy.
            const shape =
              m.label === 'Blunder'
                ? `${p.x},${p.y - r} ${p.x + r},${p.y} ${p.x},${p.y + r} ${p.x - r},${p.y}`
                : m.label === 'Mistake'
                  ? `${p.x},${p.y - r} ${p.x + r},${p.y + r} ${p.x - r},${p.y + r}`
                  : null;
            return shape ? (
              <polygon
                key={m.ply}
                points={shape}
                fill={LABEL_COLORS[m.label]}
                stroke="#0e1216"
                strokeWidth="1.5"
              >
                <title>
                  {m.moveNumber}. {m.san} — {m.label}
                </title>
              </polygon>
            ) : (
              <circle
                key={m.ply}
                cx={p.x}
                cy={p.y}
                r="4"
                fill={LABEL_COLORS[m.label]}
                stroke="#0e1216"
                strokeWidth="1.5"
              >
                <title>
                  {m.moveNumber}. {m.san} — {m.label}
                </title>
              </circle>
            );
          })}
        {ply >= 0 && points[ply + 1] && (
          <circle
            cx={points[ply + 1].x}
            cy={points[ply + 1].y}
            r="5.5"
            fill="#fff"
            stroke="#f5b544"
            strokeWidth="2.5"
          />
        )}
      </svg>
    </div>
  );
}

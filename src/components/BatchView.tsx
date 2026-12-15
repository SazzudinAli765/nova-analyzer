/** Batch report: analyze the last 10 games and summarize patterns. */
import { useMemo, useRef, useState } from 'react';
import { BarChart3, Play, Square, Target, TrendingUp } from 'lucide-react';
import type { ChessGame, GameAnalysis } from '../lib/types';
import { DEPTH_MODES } from '../lib/types';
import { analyzeGame } from '../lib/analysis';
import { resultFor } from '../lib/chesscom';

interface Props {
  games: ChessGame[];
  username: string;
  getCached: (game: ChessGame, depth: number) => GameAnalysis | undefined;
  onAnalyzed: (analysis: GameAnalysis) => void;
  onOpenGame: (game: ChessGame) => void;
}

interface Row {
  game: ChessGame;
  analysis: GameAnalysis;
  accuracy: number;
  blunders: number;
  mistakes: number;
  result: 'win' | 'loss' | 'draw';
  color: 'White' | 'Black';
}

export function BatchView({ games, username, getCached, onAnalyzed, onOpenGame }: Props) {
  const [rows, setRows] = useState<Row[]>([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const batchGames = games.slice(0, 10);

  const run = async () => {
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setError(null);
    setRows([]);
    const collected: Row[] = [];
    try {
      for (let i = 0; i < batchGames.length; i++) {
        const game = batchGames[i];
        setProgress(
          `Game ${i + 1} of ${batchGames.length}: ${game.white.username} vs ${game.black.username}`,
        );
        const analysis =
          getCached(game, DEPTH_MODES.fast.depth) ??
          (await analyzeGame(game, {
            depth: DEPTH_MODES.fast.depth,
            capMs: DEPTH_MODES.fast.capMs,
            engineVariant: DEPTH_MODES.fast.engine,
            signal: controller.signal,
            onProgress: (done, total) =>
              setProgress(
                `Game ${i + 1} of ${batchGames.length}: ${game.white.username} vs ${game.black.username} · position ${done}/${total}`,
              ),
          }));
        onAnalyzed(analysis);
        const isWhite = game.white.username.toLowerCase() === username.toLowerCase();
        const summary = isWhite ? analysis.white : analysis.black;
        collected.push({
          game,
          analysis,
          accuracy: summary.accuracy,
          blunders: summary.counts.Blunder,
          mistakes: summary.counts.Mistake,
          result: resultFor(game, username),
          color: isWhite ? 'White' : 'Black',
        });
        setRows([...collected]);
      }
      setProgress('Done');
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setProgress('Cancelled — partial results below.');
      } else {
        setError(err instanceof Error ? err.message : 'Batch analysis failed.');
      }
    } finally {
      setRunning(false);
    }
  };

  const summary = useMemo(() => {
    if (!rows.length) return null;
    const avgAccuracy = rows.reduce((a, r) => a + r.accuracy, 0) / rows.length;
    const blundersPerGame = rows.reduce((a, r) => a + r.blunders, 0) / rows.length;
    const mistakesPerGame = rows.reduce((a, r) => a + r.mistakes, 0) / rows.length;
    const wins = rows.filter((r) => r.result === 'win').length;
    const draws = rows.filter((r) => r.result === 'draw').length;
    const losses = rows.filter((r) => r.result === 'loss').length;

    const phases: Record<string, number[]> = { Opening: [], Middlegame: [], Endgame: [] };
    for (const row of rows) {
      const s = row.color === 'White' ? row.analysis.white : row.analysis.black;
      for (const [phase, acc] of Object.entries(s.phaseAccuracy)) {
        if (acc != null) phases[phase]?.push(acc);
      }
    }
    const phaseAvg = Object.entries(phases)
      .filter(([, list]) => list.length > 0)
      .map(([phase, list]) => ({ phase, acc: list.reduce((a, b) => a + b, 0) / list.length }));
    const weakest = phaseAvg.length ? [...phaseAvg].sort((a, b) => a.acc - b.acc)[0] : undefined;

    const openings = new Map<
      string,
      { games: number; wins: number; draws: number; losses: number; acc: number[] }
    >();
    for (const row of rows) {
      const key = row.game.opening;
      const entry = openings.get(key) ?? { games: 0, wins: 0, draws: 0, losses: 0, acc: [] };
      entry.games++;
      if (row.result === 'win') entry.wins++;
      else if (row.result === 'draw') entry.draws++;
      else entry.losses++;
      entry.acc.push(row.accuracy);
      openings.set(key, entry);
    }
    const openingRows = [...openings.entries()]
      .map(([name, e]) => ({
        name,
        ...e,
        avgAcc: e.acc.reduce((a, b) => a + b, 0) / e.acc.length,
      }))
      .sort((a, b) => b.games - a.games);

    const byColor = (color: 'White' | 'Black') => {
      const list = rows.filter((r) => r.color === color);
      return list.length ? list.reduce((a, r) => a + r.accuracy, 0) / list.length : undefined;
    };

    return {
      avgAccuracy,
      blundersPerGame,
      mistakesPerGame,
      wins,
      draws,
      losses,
      phaseAvg,
      weakest,
      openingRows,
      whiteAcc: byColor('White'),
      blackAcc: byColor('Black'),
    };
  }, [rows]);

  return (
    <section className="panel" aria-label="Batch analysis">
      <h2>
        <BarChart3 className="panel-icon" size={21} /> Batch report — last {batchGames.length} games
      </h2>
      <p className="muted" style={{ margin: '8px 0 0', maxWidth: 680 }}>
        Analyze your recent games together at Fast depth to find patterns: average accuracy, blunders per
        game, weakest phase, and how your openings are performing.
      </p>

      <div style={{ display: 'flex', gap: 10, marginTop: 16, flexWrap: 'wrap', alignItems: 'center' }}>
        {running ? (
          <button className="btn" onClick={() => abortRef.current?.abort()}>
            <Square size={16} /> Cancel batch
          </button>
        ) : (
          <button className="btn btn-primary" onClick={() => void run()} disabled={batchGames.length === 0}>
            <Play size={16} /> Analyze last {batchGames.length} games
          </button>
        )}
        {progress && (
          <span className="muted" aria-live="polite">
            {progress}
          </span>
        )}
      </div>
      {error && <div className="error-banner">{error}</div>}

      {summary && (
        <>
          <div className="batch-stats">
            <div className="batch-stat">
              <div className="bs-value">{summary.avgAccuracy.toFixed(1)}%</div>
              <div className="bs-label">Average accuracy</div>
            </div>
            <div className="batch-stat">
              <div className="bs-value">{summary.blundersPerGame.toFixed(1)}</div>
              <div className="bs-label">Blunders / game</div>
            </div>
            <div className="batch-stat">
              <div className="bs-value">{summary.mistakesPerGame.toFixed(1)}</div>
              <div className="bs-label">Mistakes / game</div>
            </div>
            <div className="batch-stat">
              <div className="bs-value">
                {summary.wins}W · {summary.draws}D · {summary.losses}L
              </div>
              <div className="bs-label">Results in batch</div>
            </div>
            {summary.weakest && (
              <div className="batch-stat">
                <div className="bs-value">{summary.weakest.phase}</div>
                <div className="bs-label">Weakest phase · {summary.weakest.acc.toFixed(0)}% accuracy</div>
              </div>
            )}
            {(summary.whiteAcc != null || summary.blackAcc != null) && (
              <div className="batch-stat">
                <div className="bs-value">
                  {summary.whiteAcc?.toFixed(0) ?? '—'}% / {summary.blackAcc?.toFixed(0) ?? '—'}%
                </div>
                <div className="bs-label">Accuracy as White / Black</div>
              </div>
            )}
          </div>

          {summary.phaseAvg.length > 0 && (
            <p className="muted" style={{ marginTop: 14 }}>
              <TrendingUp size={15} style={{ verticalAlign: -2 }} /> Phase accuracy:{' '}
              {summary.phaseAvg.map((p) => `${p.phase} ${p.acc.toFixed(0)}%`).join(' · ')}
            </p>
          )}

          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Opening</th>
                  <th>Games</th>
                  <th>W-D-L</th>
                  <th>Avg accuracy</th>
                </tr>
              </thead>
              <tbody>
                {summary.openingRows.map((o) => (
                  <tr key={o.name}>
                    <td>{o.name}</td>
                    <td className="mono">{o.games}</td>
                    <td className="mono">
                      {o.wins}-{o.draws}-{o.losses}
                    </td>
                    <td className="mono">{o.avgAcc.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Game</th>
                  <th>Result</th>
                  <th>Your accuracy</th>
                  <th>Blunders</th>
                  <th>Mistakes</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.game.url} className="clickable" onClick={() => onOpenGame(row.game)}>
                    <td>
                      {row.game.white.username} vs {row.game.black.username}
                      <span className="muted"> · {row.game.opening}</span>
                    </td>
                    <td style={{ textTransform: 'capitalize' }}>{row.result}</td>
                    <td className="mono">{row.accuracy.toFixed(1)}%</td>
                    <td className="mono">{row.blunders}</td>
                    <td className="mono">{row.mistakes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>
            <Target size={14} style={{ verticalAlign: -2 }} /> Click a game row to open its full move-by-move
            review.
          </p>
        </>
      )}
    </section>
  );
}

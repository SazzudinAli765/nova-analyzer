/**
 * Nova Analyzer — By SazzudinAli
 * App shell: Home / Analyze / About pages, player search, game selection.
 * Analysis itself lives in components/AnalysisView.tsx + lib/analysis.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  Brain,
  ChartColumn,
  CircleUser,
  ExternalLink,
  Eye,
  History,
  House,
  Info,
  LoaderCircle,
  Search,
  ShieldCheck,
  Sparkles,
  Swords,
  TriangleAlert,
} from 'lucide-react';
import type { ChessGame, DepthMode, GameAnalysis, PlayerBundle } from './lib/types';
import {
  ChessComError,
  fetchGamesFromArchive,
  fetchPlayer,
  fetchRecentGames,
  openingNameFromEcoUrl,
  resultFor,
} from './lib/chesscom';
import { LABEL_DESCRIPTIONS, LABEL_ORDER } from './lib/analysis';
import { ProfileCard, GameRow } from './components/ProfileAndGames';
import { AnalysisView } from './components/AnalysisView';
import { BatchView } from './components/BatchView';
import { LabelIcon } from './components/LabelIcon';

const DEMO_PLAYERS = ['Hikaru', 'MagnusCarlsen', 'GothamChess'];
const GITHUB_URL = 'https://github.com/SazzudinAli765/nova-analyzer';

type Route = 'home' | 'analyze' | 'about';

function parseRoute(): { route: Route; username: string } {
  const hash = window.location.hash.replace(/^#/, '');
  const [path, query] = hash.split('?');
  const params = new URLSearchParams(query ?? '');
  const route: Route = path === '/analyze' ? 'analyze' : path === '/about' ? 'about' : 'home';
  return { route, username: params.get('u') ?? '' };
}

function go(route: Route, username?: string) {
  const base = route === 'home' ? '#/' : `#/${route}`;
  window.location.hash = username ? `${base}?u=${encodeURIComponent(username)}` : base;
}

export default function App() {
  const [{ route, username: routeUsername }, setRouteState] = useState(parseRoute);
  const [input, setInput] = useState('');
  const [username, setUsername] = useState('');
  const [bundle, setBundle] = useState<PlayerBundle | null>(null);
  const [games, setGames] = useState<ChessGame[]>([]);
  const [archives, setArchives] = useState<string[]>([]);
  const [loadedArchives, setLoadedArchives] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ChessGame | null>(null);
  const [depthMode, setDepthMode] = useState<DepthMode>('fast');
  const [timeFilter, setTimeFilter] = useState('all');
  const [resultFilter, setResultFilter] = useState('all');
  const [textFilter, setTextFilter] = useState('');
  const [visibleGames, setVisibleGames] = useState(5);
  const [showPgn, setShowPgn] = useState(false);
  const [pgnText, setPgnText] = useState('');
  const analysisCache = useRef(new Map<string, GameAnalysis>());
  const analysisRef = useRef<HTMLDivElement>(null);
  const loadedForRef = useRef('');

  useEffect(() => {
    const onHash = () => {
      setRouteState(parseRoute());
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const search = useCallback(async (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    loadedForRef.current = clean.toLowerCase();
    setLoading(true);
    setError(null);
    setSelected(null);
    try {
      const player = await fetchPlayer(clean);
      const recent = await fetchRecentGames(player.profile.username);
      setBundle(player);
      setUsername(player.profile.username);
      setGames(recent.games);
      setVisibleGames(5);
      setArchives(recent.archives);
      setLoadedArchives(recent.loadedArchives);
      setTimeFilter('all');
      setResultFilter('all');
      setTextFilter('');
    } catch (err) {
      setBundle(null);
      setGames([]);
      loadedForRef.current = '';
      setError(
        err instanceof ChessComError
          ? err.message
          : 'Something went wrong while fetching that player. Try again.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  // Arriving on #/analyze?u=name (from Home search or a shared link) loads that player.
  useEffect(() => {
    if (route === 'analyze' && routeUsername && loadedForRef.current !== routeUsername.toLowerCase()) {
      setInput(routeUsername);
      void search(routeUsername);
    }
  }, [route, routeUsername, search]);

  const loadOlder = async () => {
    const idx = archives.length - 1 - loadedArchives;
    if (idx < 0) return;
    setLoadingMore(true);
    try {
      const older = await fetchGamesFromArchive(archives[idx]);
      setGames((prev) => [...prev, ...older]);
      setLoadedArchives((n) => n + 1);
    } catch {
      setError('Could not load older games. Try again in a moment.');
    } finally {
      setLoadingMore(false);
    }
  };

  const openGame = (game: ChessGame) => {
    setSelected(game);
    requestAnimationFrame(() => {
      analysisRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const analyzePgn = () => {
    try {
      const chess = new Chess();
      chess.loadPgn(pgnText);
      const headers = chess.header();
      const game: ChessGame = {
        url: '',
        pgn: pgnText,
        fen: chess.fen(),
        white: { username: headers.White || 'White', rating: Number(headers.WhiteElo) || 0, result: '' },
        black: { username: headers.Black || 'Black', rating: Number(headers.BlackElo) || 0, result: '' },
        timeClass: 'custom',
        timeControl: headers.TimeControl || '',
        rules: 'chess',
        rated: false,
        endTime: Math.floor(Date.now() / 1000),
        ecoUrl: headers.ECOUrl ?? undefined,
        opening: headers.Opening || openingNameFromEcoUrl(headers.ECOUrl ?? undefined),
        termination: headers.Termination ?? undefined,
      };
      setUsername(game.white.username);
      setError(null);
      openGame(game);
    } catch {
      setError('That PGN could not be read. Paste a complete game PGN and try again.');
    }
  };

  const filteredGames = useMemo(() => {
    return games.filter((g) => {
      if (timeFilter !== 'all' && g.timeClass !== timeFilter) return false;
      if (resultFilter !== 'all' && resultFor(g, username) !== resultFilter) return false;
      if (textFilter) {
        const hay = `${g.white.username} ${g.black.username} ${g.opening}`.toLowerCase();
        if (!hay.includes(textFilter.toLowerCase())) return false;
      }
      return true;
    });
  }, [games, timeFilter, resultFilter, textFilter, username]);

  const cacheKey = (game: ChessGame, depth: number) => `${game.url || game.pgn.slice(0, 80)}|${depth}`;

  const searchForm = (onSubmitName: (name: string) => void) => (
    <form
      className="search-row"
      onSubmit={(ev) => {
        ev.preventDefault();
        onSubmitName(input);
      }}
    >
      <label className="search-box">
        <Search size={19} color="#9fb0bf" />
        <input
          value={input}
          onChange={(ev) => setInput(ev.target.value)}
          placeholder="Chess.com username, e.g. Hikaru"
          aria-label="Chess.com username"
          autoComplete="off"
          spellCheck={false}
        />
      </label>
      <button className="btn btn-primary" type="submit" disabled={loading || !input.trim()}>
        {loading ? <LoaderCircle size={18} className="spin" /> : <Search size={18} />}
        {loading ? 'Fetching…' : 'Fetch player'}
      </button>
    </form>
  );

  const demoChips = (onPick: (name: string) => void) => (
    <div className="demo-chips">
      <span>Try:</span>
      {DEMO_PLAYERS.map((name) => (
        <button
          key={name}
          className="chip"
          onClick={() => {
            setInput(name);
            onPick(name);
          }}
        >
          {name}
        </button>
      ))}
    </div>
  );

  return (
    <>
      <header className="header">
        <div className="header-inner">
          <a className="brand-link" href="#/" aria-label="Nova Analyzer home">
            <svg className="logo-mark" viewBox="0 0 64 64" aria-hidden="true">
              <rect width="64" height="64" rx="14" fill="#161d24" />
              <path
                d="M32 6 L38.5 25.5 L58 32 L38.5 38.5 L32 58 L25.5 38.5 L6 32 L25.5 25.5 Z"
                fill="#f5b544"
              />
              <circle cx="32" cy="32" r="6" fill="#0e1216" />
            </svg>
            <span className="brand">
              <span className="brand-name">
                <span className="nova">Nova</span> Analyzer
              </span>
              <span className="brand-by">By SazzudinAli</span>
            </span>
          </a>
          <div className="header-spacer" />
          <nav className="main-nav" aria-label="Main">
            <a
              href="#/"
              className={route === 'home' ? 'nav-link active' : 'nav-link'}
              aria-current={route === 'home' ? 'page' : undefined}
            >
              <House size={16} /> <span>Home</span>
            </a>
            <a
              href="#/analyze"
              className={route === 'analyze' ? 'nav-link active' : 'nav-link'}
              aria-current={route === 'analyze' ? 'page' : undefined}
            >
              <ChartColumn size={16} /> <span>Analyze</span>
            </a>
            <a
              href="#/about"
              className={route === 'about' ? 'nav-link active' : 'nav-link'}
              aria-current={route === 'about' ? 'page' : undefined}
            >
              <Info size={16} /> <span>About</span>
            </a>
            <a className="nav-link nav-github" href={GITHUB_URL} target="_blank" rel="noreferrer">
              <ExternalLink size={16} /> <span>GitHub</span>
            </a>
          </nav>
        </div>
      </header>

      <main className="page">
        {route === 'home' && (
          <>
            <section className="hero">
              <h1>
                Analyze and review any game with <span className="accent">Stockfish 19</span> — free,
                unlimited, zero subscription.
              </h1>
              <p>
                Enter a username to fetch the player’s profile, ratings and recent games, then get a full
                move-by-move review: accuracy, blunders, best moves and critical moments. Every game,
                every day — no account, no paywall, no limits.
              </p>
              {searchForm((name) => go('analyze', name.trim()))}
              {demoChips((name) => go('analyze', name))}
            </section>

            <section className="how-it-works" aria-label="How it works">
              <div className="how-card">
                <Search className="how-icon" size={26} />
                <h3>1. Fetch any player</h3>
                <p>
                  Profile, ratings, records, clubs, tournaments and recent games — straight from the public
                  Chess.com API. No login needed.
                </p>
              </div>
              <div className="how-card">
                <Brain className="how-icon" size={26} />
                <h3>2. Stockfish 19 review</h3>
                <p>
                  Every move graded Brilliant to Blunder with accuracy for both players, eval graph, best-move
                  arrows and critical moments.
                </p>
              </div>
              <div className="how-card">
                <ShieldCheck className="how-icon" size={26} />
                <h3>3. Private by design</h3>
                <p>
                  The engine runs in your browser. Your games are never uploaded, there is no account, and
                  there is no daily limit and no subscription, ever.
                </p>
              </div>
            </section>

            <div className="cta-row">
              <button className="btn btn-primary" onClick={() => go('analyze')}>
                <ChartColumn size={17} /> Start analyzing
              </button>
              <button className="btn" onClick={() => go('about')}>
                <Info size={17} /> How it works
              </button>
            </div>
          </>
        )}

        {route === 'analyze' && (
          <>
            <section className="hero hero-compact">
              <h1>
                <ChartColumn className="panel-icon" size={30} /> Analyze
              </h1>
              <p>Fetch a Chess.com player, pick a game, and Stockfish 19 reviews every move.</p>
              {searchForm((name) => {
                go('analyze', name.trim());
                void search(name);
              })}
              <div className="demo-chips">
                <span>Try:</span>
                {DEMO_PLAYERS.map((name) => (
                  <button
                    key={name}
                    className="chip"
                    onClick={() => {
                      setInput(name);
                      go('analyze', name);
                      void search(name);
                    }}
                  >
                    {name}
                  </button>
                ))}
                <button className="chip" onClick={() => setShowPgn((s) => !s)}>
                  Paste a PGN instead
                </button>
              </div>

              {showPgn && (
                <div className="pgn-box">
                  <textarea
                    value={pgnText}
                    onChange={(ev) => setPgnText(ev.target.value)}
                    placeholder={'[White "You"]\n[Black "Opponent"]\n\n1. e4 e5 2. Nf3 …'}
                    aria-label="Paste PGN"
                  />
                  <button
                    className="btn btn-primary"
                    style={{ marginTop: 10 }}
                    onClick={analyzePgn}
                    disabled={!pgnText.trim()}
                  >
                    <Brain size={17} /> Analyze this PGN
                  </button>
                </div>
              )}

              {error && (
                <div className="error-banner" role="alert">
                  <TriangleAlert size={18} /> {error}
                </div>
              )}
            </section>

            {!bundle && !loading && !selected && (
              <section className="panel empty-state" aria-label="Get started">
                <CircleUser size={34} className="how-icon" />
                <h2>No player loaded yet</h2>
                <p className="muted">
                  Search a Chess.com username above — yours, a friend’s, or a grandmaster’s — or paste any
                  game PGN. Profile, ratings and games appear here, ready to analyze.
                </p>
              </section>
            )}

            {bundle && (
              <>
                <ProfileCard bundle={bundle} />

                <section className="panel" aria-label="Recent games">
                  <h2>
                    <Swords className="panel-icon" size={21} /> Recent games
                    <span className="muted" style={{ fontSize: 14, fontWeight: 500 }}>
                      showing {Math.min(visibleGames, filteredGames.length)} of {filteredGames.length} loaded
                    </span>
                  </h2>

                  <div className="games-toolbar">
                    <select
                      className="select"
                      value={timeFilter}
                      onChange={(ev) => {
                        setTimeFilter(ev.target.value);
                        setVisibleGames(5);
                      }}
                      aria-label="Filter by time class"
                    >
                      <option value="all">All formats</option>
                      <option value="rapid">Rapid</option>
                      <option value="blitz">Blitz</option>
                      <option value="bullet">Bullet</option>
                      <option value="daily">Daily</option>
                    </select>
                    <select
                      className="select"
                      value={resultFilter}
                      onChange={(ev) => {
                        setResultFilter(ev.target.value);
                        setVisibleGames(5);
                      }}
                      aria-label="Filter by result"
                    >
                      <option value="all">All results</option>
                      <option value="win">Wins</option>
                      <option value="loss">Losses</option>
                      <option value="draw">Draws</option>
                    </select>
                    <input
                      className="filter-input"
                      value={textFilter}
                      onChange={(ev) => {
                        setTextFilter(ev.target.value);
                        setVisibleGames(5);
                      }}
                      placeholder="Filter opponent or opening…"
                      aria-label="Filter opponent or opening"
                    />
                  </div>

                  {filteredGames.length === 0 ? (
                    <p className="muted">
                      No games match these filters. Load older games or clear the filters.
                    </p>
                  ) : (
                    filteredGames
                      .slice(0, visibleGames)
                      .map((game) => (
                        <GameRow
                          key={game.url}
                          game={game}
                          username={username}
                          selected={selected?.url === game.url}
                          onSelect={openGame}
                        />
                      ))
                  )}

                  {(visibleGames < filteredGames.length || loadedArchives < archives.length) && (
                    <div className="games-load-row">
                      {visibleGames < filteredGames.length && (
                        <button className="btn" onClick={() => setVisibleGames((n) => n + 5)}>
                          Load 5 more games ({filteredGames.length - visibleGames} remaining)
                        </button>
                      )}
                      {loadedArchives < archives.length && (
                        <button className="btn" onClick={() => void loadOlder()} disabled={loadingMore}>
                          {loadingMore ? <LoaderCircle size={17} className="spin" /> : <History size={17} />}
                          Load older month ({archives.length - loadedArchives} more available)
                        </button>
                      )}
                    </div>
                  )}
                </section>

                <BatchView
                  games={filteredGames}
                  username={username}
                  getCached={(game, depth) => analysisCache.current.get(cacheKey(game, depth))}
                  onAnalyzed={(analysis) =>
                    analysisCache.current.set(cacheKey(analysis.game, analysis.depth), analysis)
                  }
                  onOpenGame={openGame}
                />
              </>
            )}

            {selected && (
              <div ref={analysisRef} style={{ scrollMarginTop: 76 }}>
                <AnalysisView
                  key={selected.url || selected.pgn.slice(0, 60)}
                  game={selected}
                  username={username}
                  depthMode={depthMode}
                  setDepthMode={setDepthMode}
                  cached={analysisCache.current.get(
                    cacheKey(selected, depthMode === 'fast' ? 16 : depthMode === 'deep' ? 24 : 20),
                  )}
                  onAnalyzed={(analysis) =>
                    analysisCache.current.set(cacheKey(analysis.game, analysis.depth), analysis)
                  }
                />
              </div>
            )}
          </>
        )}

        {route === 'about' && (
          <>
            <section className="hero hero-compact">
              <h1>
                About <span className="accent">Nova Analyzer</span>
              </h1>
              <p>
                A free, open-source game analyzer and review tool{' '}
                <b style={{ color: 'var(--text)' }}>by SazzudinAli</b>. Unlimited analysis with zero
                subscription cost — no account, no daily limit, no uploads. The engine runs entirely in
                your browser.
              </p>
            </section>

            <section className="panel" aria-label="About the engine">
              <h2>
                <Sparkles className="panel-icon" size={20} /> The engine
              </h2>
              <p className="muted about-text">
                Nova Analyzer runs <b style={{ color: 'var(--text)' }}>Stockfish 19</b> — the strongest
                open-source chess engine — compiled to WebAssembly and running on your own device. Fast mode
                (depth 16, multi-threaded) reviews a game in seconds, Standard (depth 20) is the everyday
                full review, and Deep (depth 24, full NNUE network, multi-threaded) is maximum strength.
                There is no cloud computing behind it — everything runs on your device, at roughly 90% of
                cloud-analysis accuracy. All three modes are free and unlimited, with no subscription. Stockfish is free software under the GPL-3.0 license,
                and so is this project.
              </p>
            </section>

            <section className="panel" aria-label="How accuracy is calculated">
              <h2>
                <ChartColumn className="panel-icon" size={20} /> How accuracy and labels work
              </h2>
              <p className="muted about-text">
                Each position is evaluated before and after your move. The evaluation is converted to a win
                percentage, and the drop decides the label — from Brilliant and Best down to Inaccuracy,
                Mistake and Blunder. Accuracy blends a volatility-weighted mean with the harmonic mean of per-move scores,
                so one blunder hurts more than several small slips, while moves in already-decided
                positions count less. Opening,
                middlegame and endgame accuracy are tracked separately, and the five biggest win-chance drops
                become your critical moments.
              </p>
              <div className="label-legend">
                {LABEL_ORDER.map((label) => (
                  <div className="legend-item" key={label}>
                    <LabelIcon label={label} size={20} />
                    <div>
                      <b>{label}</b>
                      <span>{LABEL_DESCRIPTIONS[label]}</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="panel" aria-label="Accessibility">
              <h2>
                <Eye className="panel-icon" size={20} /> Colorblind-friendly by design
              </h2>
              <p className="muted about-text">
                Move quality is never shown by color alone. Every label carries its own icon and name, the
                palette is chosen to stay distinguishable for common forms of color vision deficiency, the
                eval graph marks blunders with diamonds, mistakes with triangles and inaccuracies with
                circles, and result badges always show W, D or L as text. Keyboard arrows step through the
                game, and focus outlines are always visible.
              </p>
            </section>

            <section className="panel" aria-label="Data and privacy">
              <h2>
                <ShieldCheck className="panel-icon" size={20} /> Data and privacy
              </h2>
              <p className="muted about-text">
                Player data comes from the public Chess.com Published-Data API — the same public profile,
                ratings and games anyone can see. Analysis happens locally with Stockfish in a Web Worker;
                nothing you analyze is sent to a server. Nova Analyzer is not affiliated with Chess.com or the
                Stockfish project.
              </p>
              <div className="cta-row">
                <button className="btn btn-primary" onClick={() => go('analyze')}>
                  <ChartColumn size={17} /> Analyze a game
                </button>
                <a className="btn" href={GITHUB_URL} target="_blank" rel="noreferrer">
                  <ExternalLink size={17} /> Source on GitHub
                </a>
              </div>
            </section>
          </>
        )}
      </main>

      <footer className="footer">
        <div className="footer-inner">
          <span className="footer-brand">Nova Analyzer — By SazzudinAli</span>
          <span>Built with Stockfish 19 · Chess.com public API · React</span>
          <span>Not affiliated with Chess.com or the Stockfish project.</span>
          <a href={GITHUB_URL} target="_blank" rel="noreferrer">
            Source on GitHub
          </a>
        </div>
      </footer>
    </>
  );
}

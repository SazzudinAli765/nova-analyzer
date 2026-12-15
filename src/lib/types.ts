/** Shared types for the web app: players, games, engine lines, analysis. */
export interface PlayerProfile {
  username: string;
  playerId: number;
  url: string;
  name?: string;
  title?: string;
  avatar?: string;
  location?: string;
  countryCode?: string;
  followers: number;
  joined: number;
  lastOnline: number;
  status: string;
  isStreamer: boolean;
  twitchUrl?: string;
  verified?: boolean;
  league?: string;
  fide?: number;
}

export interface RatingStat {
  key: string;
  label: string;
  rating?: number;
  bestRating?: number;
  bestGameUrl?: string;
  win: number;
  loss: number;
  draw: number;
  lastPlayed?: number;
}

export interface PlayerStats {
  ratings: RatingStat[];
  tacticsBest?: number;
  puzzleRushBest?: number;
  lessonsBest?: number;
}

export interface ClubInfo {
  name: string;
  url: string;
  icon?: string;
  joined: number;
  lastActivity: number;
}

export interface TournamentInfo {
  url: string;
  status: string;
  placement?: number;
  points?: number;
  wins?: number;
  losses?: number;
  draws?: number;
  totalPlayers?: number;
}

export interface PlayerBundle {
  profile: PlayerProfile;
  stats: PlayerStats;
  clubs: ClubInfo[];
  tournaments: { finished: TournamentInfo[]; inProgress: TournamentInfo[]; registered: TournamentInfo[] };
}

export interface GamePlayer {
  username: string;
  rating: number;
  result: string;
}

export interface ChessGame {
  url: string;
  pgn: string;
  fen: string;
  white: GamePlayer;
  black: GamePlayer;
  timeClass: string;
  timeControl: string;
  rules: string;
  rated: boolean;
  endTime: number;
  startTime?: number;
  ecoUrl?: string;
  opening: string;
  accuracies?: { white: number; black: number };
  termination?: string;
}

export type MoveLabel =
  | 'Brilliant'
  | 'Great'
  | 'Best'
  | 'Excellent'
  | 'Good'
  | 'Book'
  | 'Forced'
  | 'Inaccuracy'
  | 'Mistake'
  | 'Blunder';

export interface EngineLine {
  multipv: number;
  /** Centipawns from White's perspective, null when mate. */
  cp: number | null;
  /** Mate in N from White's perspective (positive = White mates), null otherwise. */
  mate: number | null;
  depth: number;
  /** Expected score for White (0-100) from Stockfish's WDL model, if reported. */
  wdlWinWhite?: number;
  pvUci: string[];
  pvSan: string[];
}

export interface PositionEval {
  fen: string;
  bestMoveUci: string | null;
  bestMoveSan: string | null;
  lines: EngineLine[];
  /** White win percentage 0..100 */
  winWhite: number;
  cpWhite: number | null;
  mateWhite: number | null;
}

export interface AnalyzedMove {
  ply: number; // 0-based
  moveNumber: number;
  color: 'w' | 'b';
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;
  label: MoveLabel;
  /** Win-percentage points lost by the mover (0 = perfect). */
  winLoss: number;
  /** Centipawn loss, capped at 1000. */
  cpLoss: number;
  accuracy: number;
  evalBefore: PositionEval;
  evalAfter: PositionEval;
  bestMoveSan: string | null;
  bestMoveUci: string | null;
  phase: 'Opening' | 'Middlegame' | 'Endgame';
  isCapture: boolean;
  isCheck: boolean;
}

export interface PlayerGameSummary {
  accuracy: number;
  acpl: number;
  counts: Record<MoveLabel, number>;
  phaseAccuracy: Partial<Record<'Opening' | 'Middlegame' | 'Endgame', number>>;
}

export interface GameAnalysis {
  game: ChessGame;
  depth: number;
  moves: AnalyzedMove[];
  white: PlayerGameSummary;
  black: PlayerGameSummary;
  critical: AnalyzedMove[];
  analyzedAt: number;
}

export type DepthMode = 'fast' | 'standard' | 'deep';

export type EngineVariant = 'lite' | 'full';

export const DEPTH_MODES: Record<
  DepthMode,
  { label: string; depth: number; capMs: number; blurb: string; engine: EngineVariant }
> = {
  fast: {
    label: 'Fast',
    depth: 16,
    capMs: 700,
    blurb: 'Depth 16 · multi-threaded, seconds per game',
    engine: 'lite',
  },
  standard: {
    label: 'Standard',
    depth: 20,
    capMs: 2500,
    blurb: 'Depth 20 · multi-threaded, full game review',
    engine: 'lite',
  },
  deep: {
    label: 'Deep',
    depth: 24,
    capMs: 4000,
    blurb: 'Depth 24 · Full NNUE, multi-threaded · ~90% of cloud accuracy, no cloud computing (first run downloads ~94 MB)',
    engine: 'full',
  },
};

/**
 * Chess.com Published-Data API client (public, read-only, no key needed).
 * Requests are serialized and friendly errors are thrown for 404/429/network.
 */
import type {
  ChessGame,
  ClubInfo,
  PlayerBundle,
  PlayerProfile,
  PlayerStats,
  RatingStat,
  TournamentInfo,
} from './types';

const API = 'https://api.chess.com/pub';

export class ChessComError extends Error {}

async function fetchJson<T>(url: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: 'application/json' } });
  } catch {
    throw new ChessComError('Could not reach Chess.com. Check your connection and try again.');
  }
  if (res.status === 404) throw new ChessComError('Player not found. Check the username and try again.');
  if (res.status === 429)
    throw new ChessComError('Chess.com rate limit hit. Wait a few seconds and try again.');
  if (!res.ok) throw new ChessComError(`Chess.com API error (HTTP ${res.status}). Try again in a moment.`);
  return (await res.json()) as T;
}

interface RawProfile {
  username: string;
  player_id: number;
  url: string;
  name?: string;
  title?: string;
  avatar?: string;
  location?: string;
  country?: string;
  followers: number;
  joined: number;
  last_online: number;
  status: string;
  is_streamer?: boolean;
  twitch_url?: string;
  verified?: boolean;
  league?: string;
  fide?: number;
}

const RATING_KEYS: Array<[string, string]> = [
  ['chess_rapid', 'Rapid'],
  ['chess_blitz', 'Blitz'],
  ['chess_bullet', 'Bullet'],
  ['chess_daily', 'Daily'],
  ['chess960_daily', 'Chess960'],
];

interface RawStatBlock {
  last?: { rating: number; date: number };
  best?: { rating: number; game?: string };
  record?: { win: number; loss: number; draw: number };
}

/** Fetch profile + stats + clubs + tournaments for a username (serial requests, per Chess.com API guidance). */
export async function fetchPlayer(username: string): Promise<PlayerBundle> {
  const u = encodeURIComponent(username.trim().toLowerCase());
  const raw = await fetchJson<RawProfile>(`${API}/player/${u}`);
  const profile: PlayerProfile = {
    username: raw.username,
    playerId: raw.player_id,
    url: raw.url,
    name: raw.name,
    title: raw.title,
    avatar: raw.avatar,
    location: raw.location,
    countryCode: raw.country?.split('/').pop(),
    followers: raw.followers,
    joined: raw.joined,
    lastOnline: raw.last_online,
    status: raw.status,
    isStreamer: Boolean(raw.is_streamer),
    twitchUrl: raw.twitch_url,
    verified: raw.verified,
    league: raw.league,
    fide: raw.fide,
  };

  const rawStats = await fetchJson<
    Record<string, RawStatBlock & { highest?: { rating: number }; best?: { score: number } }>
  >(`${API}/player/${u}/stats`);
  const ratings: RatingStat[] = [];
  for (const [key, label] of RATING_KEYS) {
    const block = rawStats[key];
    if (!block?.last && !block?.record) continue;
    ratings.push({
      key,
      label,
      rating: block.last?.rating,
      bestRating: block.best?.rating,
      bestGameUrl: block.best?.game,
      win: block.record?.win ?? 0,
      loss: block.record?.loss ?? 0,
      draw: block.record?.draw ?? 0,
      lastPlayed: block.last?.date,
    });
  }
  const stats: PlayerStats = {
    ratings,
    tacticsBest: rawStats['tactics']?.highest?.rating,
    lessonsBest: rawStats['lessons']?.highest?.rating,
    puzzleRushBest: (rawStats['puzzle_rush'] as { best?: { score: number } } | undefined)?.best?.score,
  };

  let clubs: ClubInfo[] = [];
  try {
    const rawClubs = await fetchJson<{ clubs: Array<Record<string, unknown>> }>(`${API}/player/${u}/clubs`);
    clubs = (rawClubs.clubs ?? []).map((c) => ({
      name: String(c.name ?? 'Club'),
      url: String(c.url ?? ''),
      icon: c.icon ? String(c.icon) : undefined,
      joined: Number(c.joined ?? 0),
      lastActivity: Number(c.last_activity ?? 0),
    }));
  } catch {
    clubs = [];
  }

  const empty = {
    finished: [] as TournamentInfo[],
    inProgress: [] as TournamentInfo[],
    registered: [] as TournamentInfo[],
  };
  let tournaments = empty;
  try {
    const rawT = await fetchJson<Record<string, Array<Record<string, unknown>>>>(
      `${API}/player/${u}/tournaments`,
    );
    const map = (list: Array<Record<string, unknown>> | undefined): TournamentInfo[] =>
      (list ?? []).map((t) => ({
        url: String(t.url ?? t['@id'] ?? ''),
        status: String(t.status ?? ''),
        placement: t.placement != null ? Number(t.placement) : undefined,
        points: t.points_awarded != null ? Number(t.points_awarded) : undefined,
        wins: t.wins != null ? Number(t.wins) : undefined,
        losses: t.losses != null ? Number(t.losses) : undefined,
        draws: t.draws != null ? Number(t.draws) : undefined,
        totalPlayers: t.total_players != null ? Number(t.total_players) : undefined,
      }));
    tournaments = {
      finished: map(rawT.finished),
      inProgress: map(rawT.in_progress),
      registered: map(rawT.registered),
    };
  } catch {
    tournaments = empty;
  }

  return { profile, stats, clubs, tournaments };
}

export function openingNameFromEcoUrl(ecoUrl?: string): string {
  if (!ecoUrl) return 'Unknown opening';
  const slug = ecoUrl.split('/openings/').pop() ?? '';
  const words: string[] = [];
  for (const part of slug.split('-')) {
    // Stop at move notation baked into the slug, e.g. "...-Variation-5.d4-Bg4"
    if (
      /\d+\./.test(part) ||
      part.includes('...') ||
      (/^[A-Z]?[a-h][1-8][+#]?$/.test(part) && words.length > 2)
    )
      break;
    if (part) words.push(part);
  }
  const name = words.join(' ').trim();
  return name || 'Unknown opening';
}

interface RawGame {
  url: string;
  pgn: string;
  fen: string;
  white: { username: string; rating: number; result: string };
  black: { username: string; rating: number; result: string };
  time_class: string;
  time_control: string;
  rules: string;
  rated: boolean;
  end_time: number;
  start_time?: number;
  eco?: string;
  accuracies?: { white: number; black: number };
}

function toGame(g: RawGame): ChessGame {
  const termination = g.pgn.match(/\[Termination "([^"]+)"\]/)?.[1];
  return {
    url: g.url,
    pgn: g.pgn,
    fen: g.fen,
    white: g.white,
    black: g.black,
    timeClass: g.time_class,
    timeControl: g.time_control,
    rules: g.rules,
    rated: g.rated,
    endTime: g.end_time,
    startTime: g.start_time,
    ecoUrl: g.eco,
    opening: openingNameFromEcoUrl(g.eco),
    accuracies: g.accuracies,
    termination,
  };
}

export async function fetchArchives(username: string): Promise<string[]> {
  const u = encodeURIComponent(username.trim().toLowerCase());
  const data = await fetchJson<{ archives: string[] }>(`${API}/player/${u}/games/archives`);
  return data.archives ?? [];
}

export async function fetchGamesFromArchive(archiveUrl: string): Promise<ChessGame[]> {
  const data = await fetchJson<{ games: RawGame[] }>(archiveUrl);
  return (data.games ?? []).map(toGame).sort((a, b) => b.endTime - a.endTime);
}

/** Latest games: newest monthly archive, plus the previous month if the newest has few games. */
export async function fetchRecentGames(
  username: string,
): Promise<{ games: ChessGame[]; archives: string[]; loadedArchives: number }> {
  const archives = await fetchArchives(username);
  if (archives.length === 0) return { games: [], archives, loadedArchives: 0 };
  let loaded = 1;
  let games = await fetchGamesFromArchive(archives[archives.length - 1]);
  if (games.length < 20 && archives.length > 1) {
    const prev = await fetchGamesFromArchive(archives[archives.length - 2]);
    games = [...games, ...prev];
    loaded = 2;
  }
  return { games, archives, loadedArchives: loaded };
}

export function resultFor(game: ChessGame, username: string): 'win' | 'loss' | 'draw' {
  const isWhite = game.white.username.toLowerCase() === username.toLowerCase();
  const mine = isWhite ? game.white.result : game.black.result;
  if (mine === 'win') return 'win';
  if (['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'].includes(mine))
    return 'draw';
  return 'loss';
}

export function timeControlLabel(tc: string, timeClass: string): string {
  if (timeClass === 'daily' || tc.includes('/')) {
    const secs = Number(tc.split('/')[1]);
    if (secs >= 86400) return `${Math.round(secs / 86400)} day/move`;
    return 'Daily';
  }
  const [base, inc] = tc.split('+').map(Number);
  const mins = base >= 60 ? `${Math.round(base / 60)} min` : `${base} sec`;
  return inc ? `${mins} + ${inc}` : mins;
}

export function countryFlag(code?: string): string {
  if (!code || code.length !== 2) return '';
  return String.fromCodePoint(...[...code.toUpperCase()].map((c) => 0x1f1a5 + c.charCodeAt(0)));
}

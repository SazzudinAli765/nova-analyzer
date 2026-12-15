/** Player profile card and filterable game list (5 games at a time). */
import { useState } from 'react';
import { BadgeCheck, Calendar, Clock, Crown, MapPin, Play, Radio, Target, Trophy, Users } from 'lucide-react';
import type { ChessGame, PlayerBundle } from '../lib/types';
import { countryFlag, resultFor, timeControlLabel } from '../lib/chesscom';

function fmtDate(ts: number): string {
  return new Date(ts * 1000).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function timeAgo(ts: number): string {
  const diff = Date.now() / 1000 - ts;
  if (diff < 3600) return `${Math.max(1, Math.round(diff / 60))} min ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)} h ago`;
  if (diff < 86400 * 30) return `${Math.round(diff / 86400)} days ago`;
  return fmtDate(ts);
}

export function ProfileCard({ bundle }: { bundle: PlayerBundle }) {
  const [avatarFailed, setAvatarFailed] = useState(false);
  const { profile, stats, clubs, tournaments } = bundle;
  const finished = tournaments.finished;
  const bestPlacement = finished.reduce<number | undefined>(
    (best, t) => (t.placement != null && (best == null || t.placement < best) ? t.placement : best),
    undefined,
  );

  return (
    <section className="panel" aria-label="Player profile">
      <div className="profile-head">
        {profile.avatar && !avatarFailed ? (
          <img
            className="avatar"
            src={profile.avatar}
            alt={`${profile.username} avatar`}
            onError={() => setAvatarFailed(true)}
          />
        ) : (
          <div className="avatar avatar-fallback" aria-hidden="true">
            {profile.username.slice(0, 1).toUpperCase()}
          </div>
        )}
        <div style={{ flex: 1, minWidth: 240 }}>
          <div className="profile-name">
            {profile.title && <span className="title-badge">{profile.title}</span>}
            <span>{profile.username}</span>
            {profile.verified && <BadgeCheck size={20} color="#f5b544" aria-label="Verified" />}
            {profile.league && (
              <span className="stat-pill">
                <Crown size={14} /> {profile.league} league
              </span>
            )}
          </div>
          {profile.name && <div style={{ fontSize: 16, marginTop: 2 }}>{profile.name}</div>}
          <div className="profile-meta">
            {profile.countryCode && (
              <span>
                {countryFlag(profile.countryCode)} {profile.countryCode}
                {profile.location ? ` · ${profile.location}` : ''}
              </span>
            )}
            {!profile.countryCode && profile.location && (
              <span>
                <MapPin size={14} /> {profile.location}
              </span>
            )}
            <span>
              <Users size={14} /> {profile.followers.toLocaleString()} followers
            </span>
            <span>
              <Calendar size={14} /> Joined {fmtDate(profile.joined)}
            </span>
            <span>
              <Clock size={14} /> Last online {timeAgo(profile.lastOnline)}
            </span>
            <span style={{ textTransform: 'capitalize' }}>{profile.status} account</span>
            {profile.isStreamer && profile.twitchUrl && (
              <span>
                <Radio size={14} />{' '}
                <a href={profile.twitchUrl} target="_blank" rel="noreferrer">
                  Twitch streamer
                </a>
              </span>
            )}
            <span>
              <a href={profile.url} target="_blank" rel="noreferrer">
                Chess.com profile
              </a>
            </span>
          </div>
        </div>
      </div>

      {stats.ratings.length > 0 && (
        <div className="rating-grid">
          {stats.ratings.map((r) => {
            const total = r.win + r.loss + r.draw;
            return (
              <div className="rating-card" key={r.key}>
                <div className="rc-label">{r.label}</div>
                <div className="rc-value">{r.rating ?? '—'}</div>
                <div className="rc-sub">
                  {r.bestRating ? `Best ${r.bestRating}` : 'No best yet'}
                  {r.lastPlayed ? ` · played ${timeAgo(r.lastPlayed)}` : ''}
                </div>
                {total > 0 && (
                  <>
                    <div className="wdl-bar" aria-hidden="true">
                      <div className="w" style={{ width: `${(r.win / total) * 100}%` }} />
                      <div className="d" style={{ width: `${(r.draw / total) * 100}%` }} />
                      <div className="l" style={{ width: `${(r.loss / total) * 100}%` }} />
                    </div>
                    <div className="wdl-text">
                      <span>{r.win}W</span>
                      <span>{r.draw}D</span>
                      <span>{r.loss}L</span>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}

      {(stats.tacticsBest || stats.puzzleRushBest || profile.fide || finished.length > 0) && (
        <div className="extra-stats">
          {profile.fide ? (
            <span className="stat-pill">
              <Crown size={14} /> FIDE <b>{profile.fide}</b>
            </span>
          ) : null}
          {stats.tacticsBest ? (
            <span className="stat-pill">
              <Target size={14} /> Tactics best <b>{stats.tacticsBest}</b>
            </span>
          ) : null}
          {stats.puzzleRushBest ? (
            <span className="stat-pill">
              <Target size={14} /> Puzzle Rush best <b>{stats.puzzleRushBest}</b>
            </span>
          ) : null}
          {finished.length > 0 && (
            <span className="stat-pill">
              <Trophy size={14} /> {finished.length} tournaments
              {bestPlacement ? (
                <>
                  {' '}
                  · best finish <b>#{bestPlacement}</b>
                </>
              ) : null}
              {tournaments.inProgress.length > 0 ? <> · {tournaments.inProgress.length} in progress</> : null}
            </span>
          )}
        </div>
      )}

      {clubs.length > 0 && (
        <div className="clubs-row">
          <b>Clubs ({clubs.length}):</b>{' '}
          {clubs.slice(0, 8).map((c, i) => (
            <span key={c.url + i}>
              {i > 0 && ' · '}
              <a href={c.url} target="_blank" rel="noreferrer">
                {c.name}
              </a>
            </span>
          ))}
          {clubs.length > 8 && ` · +${clubs.length - 8} more`}
        </div>
      )}
    </section>
  );
}

export function GameRow({
  game,
  username,
  selected,
  onSelect,
}: {
  game: ChessGame;
  username: string;
  selected: boolean;
  onSelect: (game: ChessGame) => void;
}) {
  const result = resultFor(game, username);
  const isWhite = game.white.username.toLowerCase() === username.toLowerCase();
  const opponent = isWhite ? game.black : game.white;
  const myAccuracy = game.accuracies ? (isWhite ? game.accuracies.white : game.accuracies.black) : undefined;

  return (
    <div className={`game-row${selected ? ' selected' : ''}`}>
      <div className={`result-badge result-${result}`} aria-label={result}>
        {result === 'win' ? 'W' : result === 'loss' ? 'L' : 'D'}
      </div>
      <div className="game-main">
        <div className="game-players">
          {game.white.username} <span className="muted mono">({game.white.rating})</span>
          <span className="vs"> vs </span>
          {game.black.username} <span className="muted mono">({game.black.rating})</span>
        </div>
        <div className="game-sub">
          You played {isWhite ? 'White' : 'Black'} vs {opponent.username} · {game.opening}
          {game.termination ? ` · ${game.termination}` : ''}
          {myAccuracy != null ? ` · Chess.com accuracy ${myAccuracy.toFixed(1)}%` : ''}
        </div>
      </div>
      <div className="game-meta">
        <div className="tc">
          {game.timeClass} · {timeControlLabel(game.timeControl, game.timeClass)}
        </div>
        <div>
          {fmtDate(game.endTime)}
          {game.rated ? '' : ' · unrated'}
        </div>
      </div>
      <button className="btn btn-small btn-primary" onClick={() => onSelect(game)}>
        <Play size={15} /> Analyze
      </button>
    </div>
  );
}

import { describe, expect, it } from 'vitest';
import { classifyMove, formatEval, gameAccuracy, moveAccuracy, parseGame } from './analysis';
import { openingNameFromEcoUrl, resultFor, timeControlLabel } from './chesscom';
import { winPercent, winPercentFromCp } from './engine';
import type { ChessGame } from './types';

describe('win percentage', () => {
  it('is 50 at equality and rises with advantage', () => {
    expect(winPercentFromCp(0)).toBeCloseTo(50, 5);
    expect(winPercentFromCp(100)).toBeGreaterThan(58);
    expect(winPercentFromCp(100)).toBeLessThan(61);
    expect(winPercentFromCp(-300)).toBeLessThan(26);
  });
});

describe('accuracy caps (Chess.com parity)', () => {
  it('caps eval at +/-1000cp so decided positions stop inflating loss', () => {
    expect(winPercentFromCp(5000)).toBeCloseTo(winPercentFromCp(1000), 10);
    expect(winPercentFromCp(-5000)).toBeCloseTo(winPercentFromCp(-1000), 10);
    expect(winPercent(null, 3)).toBeCloseTo(winPercentFromCp(1000), 10);
    expect(winPercent(null, -3)).toBeCloseTo(winPercentFromCp(-1000), 10);
  });
  it('volatility-weighted + harmonic aggregation punishes blunders vs plain mean', () => {
    const accs = [100, 100, 100, 20];
    const plain = accs.reduce((a, b) => a + b, 0) / accs.length;
    expect(gameAccuracy(accs, [1, 1, 1, 8])).toBeLessThan(plain - 10);
    expect(gameAccuracy([100, 100], [1, 1])).toBe(100);
  });
});

describe('move accuracy', () => {
  it('is 100 for no loss and drops with loss', () => {
    expect(moveAccuracy(0)).toBe(100);
    expect(moveAccuracy(5)).toBeGreaterThan(75);
    expect(moveAccuracy(20)).toBeLessThan(50);
    expect(moveAccuracy(60)).toBeGreaterThanOrEqual(0);
    // Loss is capped at 40: a bigger blunder scores the same, not zero.
    expect(moveAccuracy(80)).toBeCloseTo(moveAccuracy(40), 10);
    expect(moveAccuracy(40)).toBeGreaterThan(10);
  });
});

describe('classification', () => {
  const base = { playedBest: false, isForced: false, ply: 30, gapToSecond: 0, isSacrifice: false };
  it('labels by win loss bands', () => {
    expect(classifyMove({ ...base, winLoss: 1 })).toBe('Excellent');
    expect(classifyMove({ ...base, winLoss: 4 })).toBe('Good');
    expect(classifyMove({ ...base, winLoss: 8 })).toBe('Inaccuracy');
    expect(classifyMove({ ...base, winLoss: 15 })).toBe('Mistake');
    expect(classifyMove({ ...base, winLoss: 35 })).toBe('Blunder');
  });
  it('labels best, great, brilliant, book and forced', () => {
    expect(classifyMove({ ...base, winLoss: 0, playedBest: true })).toBe('Best');
    expect(classifyMove({ ...base, winLoss: 0, playedBest: true, gapToSecond: 15 })).toBe('Great');
    expect(classifyMove({ ...base, winLoss: 0, playedBest: true, gapToSecond: 8, isSacrifice: true })).toBe(
      'Brilliant',
    );
    expect(classifyMove({ ...base, winLoss: 1, ply: 4 })).toBe('Book');
    expect(classifyMove({ ...base, winLoss: 40, isForced: true })).toBe('Forced');
  });
});

describe('parseGame', () => {
  it('parses a short mate game with fens for every ply', () => {
    const parsed = parseGame('1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0');
    expect(parsed.sans).toEqual(['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#']);
    expect(parsed.fens).toHaveLength(8);
    expect(parsed.ucis[6]).toBe('h5f7');
    expect(parsed.captures[6]).toBe(true);
  });
});

describe('chess.com helpers', () => {
  it('prettifies opening names and time controls', () => {
    expect(
      openingNameFromEcoUrl('https://www.chess.com/openings/Sicilian-Defense-Najdorf-Variation'),
    ).toContain('Sicilian Defense');
    expect(timeControlLabel('600', 'rapid')).toBe('10 min');
    expect(timeControlLabel('180+2', 'blitz')).toBe('3 min + 2');
    expect(timeControlLabel('1/86400', 'daily')).toBe('1 day/move');
  });

  it('computes result for the searched player', () => {
    const game = {
      white: { username: 'Alice', rating: 1500, result: 'win' },
      black: { username: 'Bob', rating: 1400, result: 'resigned' },
    } as ChessGame;
    expect(resultFor(game, 'alice')).toBe('win');
    expect(resultFor(game, 'Bob')).toBe('loss');
  });
});

describe('formatEval', () => {
  it('formats pawns and mate', () => {
    expect(formatEval(123, null)).toBe('+1.23');
    expect(formatEval(-45, null)).toBe('-0.45');
    expect(formatEval(null, 3)).toBe('M3');
    expect(formatEval(null, -2)).toBe('-M2');
  });
});

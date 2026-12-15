//! Nova's built-in Rust chess engine.
//!
//! Minimal resources: one small binary, no downloads, no external Stockfish
//! needed. Search: iterative deepening, principal-variation search, null-move
//! pruning, late-move reductions, check extensions, quiescence search with
//! delta pruning, a fixed-size transposition table, and MVV-LVA + killer +
//! history move ordering over piece-square evaluation. Written in Rust for
//! native speed. For maximum strength the CLI can still drive native
//! Stockfish with `--engine stockfish`.

use shakmaty::fen::Fen;
use shakmaty::uci::UciMove;
use shakmaty::zobrist::Zobrist64;
use shakmaty::{CastlingMode, Chess, Color, EnPassantMode, Move, Position, Role, Square};
use std::time::{Duration, Instant};

use crate::engine::{win_percent, Line, PositionEval};

const MATE: i32 = 100_000;
const INF: i32 = 1_000_000;

// Piece-square tables (from White's perspective, a1 first).
const PST_PAWN: [i32; 64] = [
    0, 0, 0, 0, 0, 0, 0, 0,
    5, 10, 10, -20, -20, 10, 10, 5,
    5, -5, -10, 0, 0, -10, -5, 5,
    0, 0, 0, 20, 20, 0, 0, 0,
    5, 5, 10, 25, 25, 10, 5, 5,
    10, 10, 20, 30, 30, 20, 10, 10,
    50, 50, 50, 50, 50, 50, 50, 50,
    0, 0, 0, 0, 0, 0, 0, 0,
];
const PST_KNIGHT: [i32; 64] = [
    -50, -40, -30, -30, -30, -30, -40, -50,
    -40, -20, 0, 5, 5, 0, -20, -40,
    -30, 5, 10, 15, 15, 10, 5, -30,
    -30, 0, 15, 20, 20, 15, 0, -30,
    -30, 5, 15, 20, 20, 15, 5, -30,
    -30, 0, 10, 15, 15, 10, 0, -30,
    -40, -20, 0, 0, 0, 0, -20, -40,
    -50, -40, -30, -30, -30, -30, -40, -50,
];
const PST_BISHOP: [i32; 64] = [
    -20, -10, -10, -10, -10, -10, -10, -20,
    -10, 5, 0, 0, 0, 0, 5, -10,
    -10, 10, 10, 10, 10, 10, 10, -10,
    -10, 0, 10, 10, 10, 10, 0, -10,
    -10, 5, 5, 10, 10, 5, 5, -10,
    -10, 0, 5, 10, 10, 5, 0, -10,
    -10, 0, 0, 0, 0, 0, 0, -10,
    -20, -10, -10, -10, -10, -10, -10, -20,
];
const PST_ROOK: [i32; 64] = [
    0, 0, 5, 10, 10, 5, 0, 0,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    5, 10, 10, 10, 10, 10, 10, 5,
    0, 0, 5, 10, 10, 5, 0, 0,
];
const PST_QUEEN: [i32; 64] = [
    -20, -10, -10, -5, -5, -10, -10, -20,
    -10, 0, 5, 0, 0, 5, 0, -10,
    -10, 5, 5, 5, 5, 5, 5, -10,
    -5, 0, 5, 5, 5, 5, 0, -5,
    0, 0, 5, 5, 5, 5, 0, -5,
    -10, 0, 5, 5, 5, 5, 0, -10,
    -10, 0, 0, 0, 0, 0, 0, -10,
    -20, -10, -10, -5, -5, -10, -10, -20,
];
const PST_KING_MG: [i32; 64] = [
    20, 30, 10, 0, 0, 10, 30, 20,
    20, 20, 0, 0, 0, 0, 20, 20,
    -10, -20, -20, -20, -20, -20, -20, -10,
    -20, -30, -30, -40, -40, -30, -30, -20,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
];

fn material(role: Role) -> i32 {
    match role {
        Role::Pawn => 100,
        Role::Knight => 320,
        Role::Bishop => 330,
        Role::Rook => 500,
        Role::Queen => 900,
        Role::King => 0,
    }
}

fn pst(role: Role, square: Square, color: Color) -> i32 {
    let idx = square as usize;
    // Tables are written a1..h8 for White; mirror vertically for Black.
    let idx = if color == Color::White {
        idx
    } else {
        (7 - idx / 8) * 8 + idx % 8
    };
    match role {
        Role::Pawn => PST_PAWN[idx],
        Role::Knight => PST_KNIGHT[idx],
        Role::Bishop => PST_BISHOP[idx],
        Role::Rook => PST_ROOK[idx],
        Role::Queen => PST_QUEEN[idx],
        Role::King => PST_KING_MG[idx],
    }
}

/// Static evaluation in centipawns, White perspective.
fn evaluate(pos: &Chess) -> i32 {
    let board = pos.board();
    let mut score = 0;
    for (square, piece) in board.iter() {
        let value = material(piece.role) + pst(piece.role, square, piece.color);
        if piece.color == Color::White {
            score += value;
        } else {
            score -= value;
        }
    }
    // Bishop pair bonus.
    for color in [Color::White, Color::Black] {
        let bishops = board
            .by_color(color)
            .intersect(board.by_role(Role::Bishop))
            .count();
        if bishops >= 2 {
            score += if color == Color::White { 30 } else { -30 };
        }
    }
    score
}

#[derive(Clone, Copy, PartialEq)]
enum Bound {
    Exact,
    Lower,
    Upper,
}

#[derive(Clone)]
struct TtEntry {
    key: u64,
    depth: u32,
    score: i32,
    bound: Bound,
    best: Option<Move>,
}

const TT_SIZE: usize = 1 << 20; // ~1M entries, fixed memory, no hashing cost

pub struct RustEngine {
    tt: Vec<Option<TtEntry>>,
    killers: [[Option<Move>; 2]; 128],
    history: [[i32; 64]; 64],
    nodes: u64,
    deadline: Instant,
    stopped: bool,
    pub name: String,
}

impl RustEngine {
    pub fn new() -> Self {
        RustEngine {
            tt: vec![None; TT_SIZE],
            killers: [[None, None]; 128],
            history: [[0; 64]; 64],
            nodes: 0,
            deadline: Instant::now(),
            stopped: false,
            name: "Nova Rust Engine (built-in)".to_string(),
        }
    }

    fn check_time(&mut self) {
        if self.nodes & 2047 == 0 && Instant::now() >= self.deadline {
            self.stopped = true;
        }
    }

    fn order_moves(&self, pos: &Chess, moves: &mut [Move], tt_move: &Option<Move>, ply: usize) {
        let score = |m: &Move| -> i32 {
            if Some(m) == tt_move.as_ref() {
                return 1_000_000;
            }
            if let Some(captured) = m.capture() {
                return 100_000 + material(captured) * 10 - material(m.role()) / 10;
            }
            if m.promotion().is_some() {
                return 90_000;
            }
            if ply < 128 {
                if self.killers[ply][0].as_ref() == Some(m) {
                    return 80_000;
                }
                if self.killers[ply][1].as_ref() == Some(m) {
                    return 79_000;
                }
            }
            let _ = pos;
            // Quiet moves that caused cutoffs before get searched earlier.
            m.from().map_or(0, |from| self.history[from as usize][m.to() as usize])
        };
        moves.sort_by_key(|m| -score(m));
    }

    fn quiescence(&mut self, pos: &Chess, mut alpha: i32, beta: i32, ply: usize) -> i32 {
        self.nodes += 1;
        self.check_time();
        if self.stopped {
            return 0;
        }
        let stand_pat = if pos.turn() == Color::White {
            evaluate(pos)
        } else {
            -evaluate(pos)
        };
        if stand_pat >= beta {
            return beta;
        }
        if stand_pat > alpha {
            alpha = stand_pat;
        }
        let mut moves: Vec<Move> = pos
            .legal_moves()
            .into_iter()
            .filter(|m| m.capture().is_some() || m.promotion().is_some())
            .collect();
        self.order_moves(pos, &mut moves, &None, ply);
        for mv in moves {
            // Delta pruning: even winning the captured piece cannot raise
            // alpha, so this capture cannot matter.
            let captured = mv.capture().map(material).unwrap_or(0);
            if stand_pat + captured + 200 < alpha && mv.promotion().is_none() {
                continue;
            }
            let next = pos.clone().play(mv).expect("legal move");
            let score = -self.quiescence(&next, -beta, -alpha, ply + 1);
            if self.stopped {
                return 0;
            }
            if score >= beta {
                return beta;
            }
            if score > alpha {
                alpha = score;
            }
        }
        alpha
    }

    fn search(&mut self, pos: &Chess, depth: u32, mut alpha: i32, beta: i32, ply: usize) -> i32 {
        if depth == 0 {
            return self.quiescence(pos, alpha, beta, ply);
        }
        self.nodes += 1;
        self.check_time();
        if self.stopped {
            return 0;
        }

        let key: u64 = pos.zobrist_hash::<Zobrist64>(EnPassantMode::Legal).0;
        let tt_entry = self.tt[(key as usize) & (TT_SIZE - 1)].clone().filter(|e| e.key == key);
        if let Some(entry) = &tt_entry {
            if entry.depth >= depth && ply > 0 {
                match entry.bound {
                    Bound::Exact => return entry.score,
                    Bound::Lower if entry.score >= beta => return entry.score,
                    Bound::Upper if entry.score <= alpha => return entry.score,
                    _ => {}
                }
            }
        }

        let in_check = pos.is_check();

        // Null-move pruning: if passing still beats beta, this position is
        // too good to need a full search. Skipped in check and near mate.
        if depth >= 3 && ply > 0 && !in_check && beta.abs() < MATE - 1000 {
            if let Ok(passed) = pos.clone().swap_turn() {
                let reduction = 2 + depth / 4;
                let score = -self.search(&passed, depth - 1 - reduction, -beta, -beta + 1, ply + 1);
                if self.stopped {
                    return 0;
                }
                if score >= beta {
                    return beta;
                }
            }
        }

        let mut moves: Vec<Move> = pos.legal_moves().into_iter().collect();
        if moves.is_empty() {
            // Checkmate or stalemate.
            return if pos.is_check() {
                -MATE + ply as i32
            } else {
                0
            };
        }
        if pos.is_insufficient_material() {
            return 0;
        }

        let tt_move = tt_entry.and_then(|e| e.best);
        self.order_moves(pos, &mut moves, &tt_move, ply);

        let alpha_orig = alpha;
        let mut best_score = -INF;
        let mut best_move: Option<Move> = None;
        // Searching in check is forcing: extend one ply so tactics resolve.
        let extension = u32::from(in_check);
        for (index, mv) in moves.into_iter().enumerate() {
            let next = pos.clone().play(mv.clone()).expect("legal move");
            let gives_check = next.is_check();
            let quiet = mv.capture().is_none() && mv.promotion().is_none();

            // Late-move reduction: quiet moves ordered late are unlikely to
            // be best, so prove it cheaply first; re-search if surprised.
            let reduction = if depth >= 3 && index >= 3 && quiet && !in_check && !gives_check {
                1 + u32::from(index >= 8)
            } else {
                0
            };
            let child_depth = (depth - 1 + extension).saturating_sub(reduction);

            // Principal-variation search: first move full window, the rest
            // null-window until one proves it can raise alpha.
            let mut score = if index == 0 {
                -self.search(&next, child_depth, -beta, -alpha, ply + 1)
            } else {
                let probe = -self.search(&next, child_depth, -alpha - 1, -alpha, ply + 1);
                if probe > alpha && probe < beta {
                    -self.search(&next, depth - 1 + extension, -beta, -alpha, ply + 1)
                } else {
                    probe
                }
            };
            if reduction > 0 && score > alpha {
                score = -self.search(&next, depth - 1 + extension, -beta, -alpha, ply + 1);
            }
            if self.stopped {
                return 0;
            }
            if score > best_score {
                best_score = score;
                best_move = Some(mv.clone());
            }
            if score > alpha {
                alpha = score;
            }
            if alpha >= beta {
                if quiet {
                    if ply < 128 && self.killers[ply][0].as_ref() != Some(&mv) {
                        self.killers[ply][1] = self.killers[ply][0].clone();
                        self.killers[ply][0] = Some(mv.clone());
                    }
                    let bonus = (depth * depth) as i32;
                    if let Some(from) = mv.from() {
                        let cell = &mut self.history[from as usize][mv.to() as usize];
                        *cell += bonus - *cell * bonus.abs() / 16_384;
                    }
                }
                break;
            }
        }

        let bound = if best_score <= alpha_orig {
            Bound::Upper
        } else if best_score >= beta {
            Bound::Lower
        } else {
            Bound::Exact
        };
        self.tt[(key as usize) & (TT_SIZE - 1)] = Some(TtEntry {
            key,
            depth,
            score: best_score,
            bound,
            best: best_move,
        });
        best_score
    }

    /// Evaluate a FEN with iterative deepening up to `depth`, capped by time.
    /// Scores are converted to White's perspective, same shape as Stockfish.
    pub fn evaluate(&mut self, fen: &str, depth: u32, multi_pv: u32) -> PositionEval {
        let pos: Chess = Fen::from_ascii(fen.as_bytes())
            .expect("valid fen")
            .into_position(CastlingMode::Standard)
            .expect("legal fen");
        let white_to_move = pos.turn() == Color::White;
        let cap_ms = if depth <= 14 {
            700
        } else if depth <= 18 {
            1600
        } else {
            4500
        };
        // The Rust engine searches fewer, wider plies than Stockfish NNUE:
        // map requested depth to a reachable search depth, time cap rules.
        let max_depth = (depth / 2).clamp(4, 10);
        self.deadline = Instant::now() + Duration::from_millis(cap_ms);
        self.stopped = false;
        self.nodes = 0;

        let mut root_moves: Vec<Move> = pos.legal_moves().into_iter().collect();
        if root_moves.is_empty() {
            let mate_white = if pos.is_check() {
                Some(0)
            } else {
                None
            };
            let win_white = if pos.is_check() {
                if white_to_move { 0.0 } else { 100.0 }
            } else {
                50.0
            };
            return PositionEval {
                cp_white: Some(0),
                mate_white,
                win_white,
                lines: vec![Line {
                    cp_white: Some(0),
                    mate_white,
                    best_uci: None,
                    pv: Vec::new(),
                }],
            };
        }

        let mut scored: Vec<(Move, i32)> = root_moves
            .iter()
            .map(|m| (m.clone(), -INF))
            .collect();
        for current_depth in 1..=max_depth {
            let mut iteration: Vec<(Move, i32)> = Vec::with_capacity(root_moves.len());
            let mut alpha = -INF;
            // Search in previous iteration's order for better pruning.
            let ordered: Vec<Move> = scored.iter().map(|(m, _)| m.clone()).collect();
            for mv in ordered {
                let next = pos.clone().play(mv.clone()).expect("legal move");
                let score = -self.search(&next, current_depth - 1, -INF, -alpha.max(-INF + 1), 1);
                if self.stopped {
                    break;
                }
                if score > alpha {
                    alpha = score;
                }
                iteration.push((mv, score));
            }
            if self.stopped && current_depth > 1 {
                break;
            }
            iteration.sort_by_key(|(_, s)| -s);
            scored = iteration;
            root_moves = scored.iter().map(|(m, _)| m.clone()).collect();
            if Instant::now() >= self.deadline {
                break;
            }
        }

        let to_line = |mv: &Move, score_mover: i32| -> Line {
            let sign = if white_to_move { 1 } else { -1 };
            let (cp_white, mate_white) = if score_mover.abs() > MATE - 1000 {
                let mate_in = (MATE - score_mover.abs() + 1) / 2;
                (None, Some(sign * if score_mover > 0 { mate_in } else { -mate_in }))
            } else {
                (Some(score_mover * sign), None)
            };
            Line {
                cp_white,
                mate_white,
                best_uci: Some(UciMove::from_move(mv.clone(), CastlingMode::Standard).to_string()),
                pv: vec![UciMove::from_move(mv.clone(), CastlingMode::Standard).to_string()],
            }
        };

        let lines: Vec<Line> = scored
            .iter()
            .take(multi_pv.max(1) as usize)
            .map(|(mv, score)| to_line(mv, *score))
            .collect();
        let top = &lines[0];
        let win_white = match top.mate_white {
            Some(mate) => {
                if mate >= 0 {
                    100.0
                } else {
                    0.0
                }
            }
            None => win_percent(top.cp_white.unwrap_or(0) as f64),
        };
        PositionEval {
            cp_white: top.cp_white,
            mate_white: top.mate_white,
            win_white,
            lines,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_mate_in_one() {
        // Scholar's mate position: Qxf7# available.
        let mut engine = RustEngine::new();
        let eval = engine.evaluate(
            "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4",
            14,
            2,
        );
        assert_eq!(eval.lines[0].best_uci.as_deref(), Some("h5f7"));
        assert!(eval.win_white > 99.0);
    }

    #[test]
    fn start_position_is_balanced() {
        let mut engine = RustEngine::new();
        let eval = engine.evaluate(
            "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
            14,
            2,
        );
        assert!(eval.cp_white.unwrap().abs() < 120);
        assert_eq!(eval.lines.len(), 2);
    }
}

//! Game parsing (shakmaty) + move classification.
//! Same labels, thresholds and accuracy model as the web analyzer.

use anyhow::{anyhow, Result};
use serde::Serialize;
use shakmaty::fen::Fen;
use shakmaty::san::SanPlus;
use shakmaty::uci::UciMove;
use shakmaty::{CastlingMode, Chess, Color, EnPassantMode, KnownOutcome, Move, Position, Role};

use crate::engine::{Evaluator, PositionEval};

#[derive(Debug, Clone, Serialize)]
pub struct AnalyzedMove {
    pub ply: usize,
    pub move_number: usize,
    pub color: String,
    pub san: String,
    pub uci: String,
    pub label: String,
    pub eval_cp_white: Option<i32>,
    pub mate_white: Option<i32>,
    pub win_loss: f64,
    pub accuracy: f64,
    pub best_move_uci: Option<String>,
    pub phase: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct PlayerSummary {
    pub accuracy: f64,
    pub acpl: f64,
    pub counts: std::collections::BTreeMap<String, usize>,
}

#[derive(Debug, Clone, Serialize)]
pub struct GameReport {
    pub white: String,
    pub black: String,
    pub depth: u32,
    pub engine: String,
    pub moves: Vec<AnalyzedMove>,
    pub white_summary: PlayerSummary,
    pub black_summary: PlayerSummary,
    pub critical: Vec<AnalyzedMove>,
}

pub struct ParsedGame {
    pub white: String,
    pub black: String,
    fens: Vec<String>,
    sans: Vec<String>,
    ucis: Vec<String>,
    colors: Vec<Color>,
    sacrifices: Vec<bool>,
    legal_counts: Vec<usize>,
    final_outcome: Option<KnownOutcome>,
}

fn role_value(role: Role) -> i32 {
    match role {
        Role::Pawn => 1,
        Role::Knight | Role::Bishop => 3,
        Role::Rook => 5,
        Role::Queen => 9,
        Role::King => 0,
    }
}

fn fen_of(pos: &Chess) -> String {
    Fen::from_position(pos, EnPassantMode::Legal).to_string()
}

/// Minimal PGN reader: headers + SAN movetext (comments/variations stripped).
pub fn parse_pgn(pgn: &str) -> Result<ParsedGame> {
    let mut white = "White".to_string();
    let mut black = "Black".to_string();
    let mut start_fen: Option<String> = None;
    let mut movetext = String::new();

    for line in pgn.lines() {
        let line = line.trim();
        if line.starts_with('[') {
            if let Some((key, rest)) = line.trim_start_matches('[').split_once(' ') {
                let value = rest.trim().trim_end_matches(']').trim_matches('"').to_string();
                match key {
                    "White" => white = value,
                    "Black" => black = value,
                    "FEN" => start_fen = Some(value),
                    _ => {}
                }
            }
        } else {
            movetext.push_str(line);
            movetext.push(' ');
        }
    }

    // Strip {comments}, ; line comments and (variations).
    let mut cleaned = String::new();
    let mut depth = 0i32;
    let mut in_comment = false;
    for ch in movetext.chars() {
        match ch {
            '{' => in_comment = true,
            '}' => in_comment = false,
            '(' if !in_comment => depth += 1,
            ')' if !in_comment => depth = (depth - 1).max(0),
            _ if !in_comment && depth == 0 => cleaned.push(ch),
            _ => {}
        }
    }

    let mut pos: Chess = match &start_fen {
        Some(fen) => Fen::from_ascii(fen.as_bytes())
            .map_err(|e| anyhow!("bad FEN header: {e}"))?
            .into_position(CastlingMode::Standard)
            .map_err(|e| anyhow!("bad FEN position: {e}"))?,
        None => Chess::default(),
    };

    let mut game = ParsedGame {
        white,
        black,
        fens: Vec::new(),
        sans: Vec::new(),
        ucis: Vec::new(),
        colors: Vec::new(),
        sacrifices: Vec::new(),
        legal_counts: Vec::new(),
        final_outcome: None,
    };

    for token in cleaned.split_whitespace() {
        // Skip move numbers ("1.", "1...", "1.e4" handled below), results, NAGs.
        let mut san = token;
        if let Some(idx) = san.find('.') {
            if san[..idx].chars().all(|c| c.is_ascii_digit()) {
                san = san[idx..].trim_start_matches('.');
                if san.is_empty() {
                    continue;
                }
            }
        }
        if matches!(san, "1-0" | "0-1" | "1/2-1/2" | "*") || san.starts_with('$') {
            continue;
        }
        let san_plus = SanPlus::from_ascii(san.as_bytes())
            .map_err(|_| anyhow!("could not parse move '{san}' in PGN"))?;
        let mv: Move = san_plus
            .san
            .to_move(&pos)
            .map_err(|_| anyhow!("illegal move '{san}' in PGN"))?;

        game.fens.push(fen_of(&pos));
        game.legal_counts.push(pos.legal_moves().len());
        game.colors.push(pos.turn());
        game.sans.push(SanPlus::from_move(pos.clone(), mv.clone()).to_string());
        game.ucis
            .push(UciMove::from_move(mv.clone(), CastlingMode::Standard).to_string());

        let moved_value = role_value(mv.role());
        let captured_value = mv.capture().map(role_value).unwrap_or(0);
        let to = mv.to();
        let moved_role = mv.role();
        pos = pos
            .play(mv)
            .map_err(|_| anyhow!("illegal move '{san}' in PGN"))?;

        let sacrifice = moved_value - captured_value >= 2
            && pos.outcome().is_unknown()
            && pos.legal_moves().iter().any(|reply| {
                reply.to() == to
                    && reply.capture() == Some(moved_role)
                    && role_value(reply.role()) <= moved_value
            });
        game.sacrifices.push(sacrifice);
    }
    if game.sans.is_empty() {
        return Err(anyhow!("no moves found in PGN"));
    }
    game.fens.push(fen_of(&pos));
    game.final_outcome = pos.outcome().known();
    Ok(game)
}

pub fn move_accuracy(win_loss: f64) -> f64 {
    if win_loss <= 0.0 {
        return 100.0;
    }
    // Loss capped at 40 points, same as the web analyzer: past that the
    // move is simply a blunder and is not scored further toward zero.
    let loss = win_loss.min(40.0);
    (103.1668 * (-0.04354 * loss).exp() - 3.1669).clamp(0.0, 100.0)
}

fn classify(
    win_loss: f64,
    played_best: bool,
    forced: bool,
    ply: usize,
    gap_to_second: f64,
    sacrifice: bool,
) -> &'static str {
    if forced {
        return "Forced";
    }
    if ply < 10 && win_loss < 5.0 {
        return "Book";
    }
    if played_best || win_loss < 0.5 {
        if sacrifice && gap_to_second >= 5.0 {
            return "Brilliant";
        }
        if gap_to_second >= 10.0 {
            return "Great";
        }
        return "Best";
    }
    if win_loss < 2.0 {
        "Excellent"
    } else if win_loss < 5.0 {
        "Good"
    } else if win_loss < 10.0 {
        "Inaccuracy"
    } else if win_loss < 20.0 {
        "Mistake"
    } else {
        "Blunder"
    }
}

fn phase_of(fen: &str, ply: usize) -> &'static str {
    let board = fen.split_whitespace().next().unwrap_or("");
    let material: i32 = board
        .chars()
        .map(|c| match c.to_ascii_lowercase() {
            'n' | 'b' => 3,
            'r' => 5,
            'q' => 9,
            _ => 0,
        })
        .sum();
    if material <= 26 {
        "Endgame"
    } else if ply < 24 {
        "Opening"
    } else {
        "Middlegame"
    }
}

fn cp_for_loss(eval: &PositionEval) -> i32 {
    if let Some(mate) = eval.mate_white {
        return if mate >= 0 { 1000 } else { -1000 };
    }
    eval.cp_white.unwrap_or(0).clamp(-1000, 1000)
}

fn summarize(moves: &[AnalyzedMove], color: &str, cp_losses: &[f64]) -> PlayerSummary {
    let mine: Vec<&AnalyzedMove> = moves.iter().filter(|m| m.color == color).collect();
    let mut counts = std::collections::BTreeMap::new();
    for m in &mine {
        *counts.entry(m.label.clone()).or_insert(0usize) += 1;
    }
    let scored: Vec<&&AnalyzedMove> = mine.iter().filter(|m| m.label != "Forced" && m.label != "Book").collect();
    let accs: Vec<f64> = scored.iter().map(|m| m.accuracy).collect();
    let accuracy = if accs.is_empty() {
        100.0
    } else {
        let arithmetic = accs.iter().sum::<f64>() / accs.len() as f64;
        let harmonic = accs.len() as f64
            / accs.iter().map(|a| 1.0 / a.max(10.0)).sum::<f64>();
        arithmetic * 0.65 + harmonic * 0.35
    };
    let losses: Vec<f64> = moves
        .iter()
        .zip(cp_losses)
        .filter(|(m, _)| m.color == color && m.label != "Forced")
        .map(|(_, l)| *l)
        .collect();
    let acpl = if losses.is_empty() {
        0.0
    } else {
        losses.iter().sum::<f64>() / losses.len() as f64
    };
    PlayerSummary {
        accuracy,
        acpl,
        counts,
    }
}

pub fn analyze_pgn(
    engine: &mut dyn Evaluator,
    pgn: &str,
    depth: u32,
    mut on_progress: impl FnMut(usize, usize),
) -> Result<GameReport> {
    let game = parse_pgn(pgn)?;
    let total = game.fens.len();
    let mut evals: Vec<PositionEval> = Vec::with_capacity(total);
    for (i, fen) in game.fens.iter().enumerate() {
        let multi_pv = if i + 1 < total { 2 } else { 1 };
        evals.push(engine.evaluate(fen, depth, multi_pv)?);
        on_progress(i + 1, total);
    }
    // Terminal position: mate/draw decided by the board, not the engine.
    if let Some(outcome) = game.final_outcome {
        let last = evals.last_mut().unwrap();
        match outcome {
            KnownOutcome::Decisive { winner: Color::White } => {
                last.mate_white = Some(0);
                last.win_white = 100.0;
            }
            KnownOutcome::Decisive { winner: Color::Black } => {
                last.mate_white = Some(0);
                last.win_white = 0.0;
            }
            KnownOutcome::Draw => {
                last.win_white = 50.0;
            }
        }
    }

    let mut moves = Vec::new();
    let mut cp_losses = Vec::new();
    for ply in 0..game.sans.len() {
        let color = game.colors[ply];
        let before = &evals[ply];
        let after = &evals[ply + 1];
        let (win_before, win_after) = if color == Color::White {
            (before.win_white, after.win_white)
        } else {
            (100.0 - before.win_white, 100.0 - after.win_white)
        };
        let win_loss = (win_before - win_after).max(0.0);
        let cp_before = if color == Color::White {
            cp_for_loss(before)
        } else {
            -cp_for_loss(before)
        };
        let cp_after = if color == Color::White {
            cp_for_loss(after)
        } else {
            -cp_for_loss(after)
        };
        cp_losses.push((cp_before - cp_after).max(0) as f64);

        let best_uci = before.lines.first().and_then(|l| l.best_uci.clone());
        let played_best = best_uci.as_deref() == Some(game.ucis[ply].as_str());
        let gap_to_second = if before.lines.len() > 1 {
            let second_win = crate::engine::win_percent(
                before.lines[1]
                    .cp_white
                    .unwrap_or(if before.lines[1].mate_white.unwrap_or(0) >= 0 {
                        1000
                    } else {
                        -1000
                    }) as f64,
            );
            let (best_mover, second_mover) = if color == Color::White {
                (before.win_white, second_win)
            } else {
                (100.0 - before.win_white, 100.0 - second_win)
            };
            (best_mover - second_mover).max(0.0)
        } else {
            0.0
        };

        moves.push(AnalyzedMove {
            ply,
            move_number: ply / 2 + 1,
            color: if color == Color::White { "w" } else { "b" }.to_string(),
            san: game.sans[ply].clone(),
            uci: game.ucis[ply].clone(),
            label: classify(
                win_loss,
                played_best,
                game.legal_counts[ply] <= 1,
                ply,
                gap_to_second,
                game.sacrifices[ply],
            )
            .to_string(),
            eval_cp_white: after.cp_white,
            mate_white: after.mate_white,
            win_loss,
            accuracy: move_accuracy(win_loss),
            best_move_uci: best_uci,
            phase: phase_of(&game.fens[ply], ply).to_string(),
        });
    }

    let mut critical: Vec<AnalyzedMove> = moves
        .iter()
        .filter(|m| m.win_loss >= 10.0)
        .cloned()
        .collect();
    critical.sort_by(|a, b| b.win_loss.partial_cmp(&a.win_loss).unwrap());
    critical.truncate(5);
    critical.sort_by_key(|m| m.ply);

    Ok(GameReport {
        white: game.white.clone(),
        black: game.black.clone(),
        depth,
        engine: engine.name().to_string(),
        white_summary: summarize(&moves, "w", &cp_losses),
        black_summary: summarize(&moves, "b", &cp_losses),
        moves,
        critical,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_scholars_mate() {
        let game = parse_pgn(
            "[White \"A\"]\n[Black \"B\"]\n\n1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0",
        )
        .unwrap();
        assert_eq!(game.sans.len(), 7);
        assert_eq!(game.white, "A");
        assert!(game.final_outcome.is_some());
    }

    #[test]
    fn accuracy_curve() {
        assert_eq!(move_accuracy(0.0), 100.0);
        assert!(move_accuracy(5.0) > 75.0);
        assert!(move_accuracy(50.0) < 20.0);
    }

    #[test]
    fn classification_thresholds() {
        assert_eq!(classify(25.0, false, false, 30, 0.0, false), "Blunder");
        assert_eq!(classify(0.0, true, false, 30, 12.0, false), "Great");
        assert_eq!(classify(0.0, true, false, 30, 6.0, true), "Brilliant");
        assert_eq!(classify(1.0, false, false, 4, 0.0, false), "Book");
    }
}

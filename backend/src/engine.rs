//! Native Stockfish over UCI. Multi-threaded, unlike the browser build.

use anyhow::{anyhow, Context, Result};
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};

#[derive(Debug, Clone)]
pub struct Line {
    // Principal variation; kept for API/JSON consumers of the analysis.
    pub cp_white: Option<i32>,
    pub mate_white: Option<i32>,
    pub best_uci: Option<String>,
    #[allow(dead_code)]
    pub pv: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct PositionEval {
    pub cp_white: Option<i32>,
    pub mate_white: Option<i32>,
    pub win_white: f64,
    pub lines: Vec<Line>,
}

pub fn win_percent(cp: f64) -> f64 {
    // Lichess win% curve, eval capped at +/-1000cp like the web engine:
    // decided positions must not keep inflating win% loss.
    let capped = cp.clamp(-1000.0, 1000.0);
    50.0 + 50.0 * (2.0 / (1.0 + (-0.00368208 * capped).exp()) - 1.0)
}

fn eval_win_white(cp_white: Option<i32>, mate_white: Option<i32>) -> f64 {
    if let Some(mate) = mate_white {
        return if mate >= 0 { 100.0 } else { 0.0 };
    }
    win_percent(cp_white.unwrap_or(0) as f64)
}

/// Find a Stockfish binary: --engine flag, $STOCKFISH_PATH, ./stockfish, PATH.
pub fn find_engine(explicit: Option<&str>) -> Result<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(path) = explicit {
        candidates.push(PathBuf::from(path));
    }
    if let Ok(path) = std::env::var("STOCKFISH_PATH") {
        candidates.push(PathBuf::from(path));
    }
    candidates.push(PathBuf::from("./stockfish"));
    candidates.push(PathBuf::from("./stockfish.exe"));
    candidates.push(PathBuf::from("stockfish"));
    for candidate in candidates {
        if candidate.components().count() > 1 {
            if candidate.exists() {
                return Ok(candidate);
            }
        } else if which(&candidate).is_some() {
            return Ok(candidate);
        }
    }
    Err(anyhow!(
        "Stockfish binary not found.\n\
         Install it, then re-run (or pass --engine <path> / set STOCKFISH_PATH):\n\
         \x20 Windows: winget install Stockfish.Stockfish\n\
         \x20 macOS:   brew install stockfish\n\
         \x20 Linux:   sudo apt install stockfish   (or download from stockfishchess.org)\n\
         The web version needs none of this — it runs Stockfish 19 in your browser."
    ))
}

fn which(name: &PathBuf) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let full = dir.join(name);
        if full.exists() {
            return Some(full);
        }
        let exe = dir.join(format!("{}.exe", name.display()));
        if exe.exists() {
            return Some(exe);
        }
    }
    None
}

pub struct Engine {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    pub name: String,
}

impl Engine {
    pub fn start(path: &PathBuf) -> Result<Engine> {
        let mut child = Command::new(path)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .with_context(|| format!("could not start Stockfish at {}", path.display()))?;
        let stdin = child.stdin.take().unwrap();
        let stdout = BufReader::new(child.stdout.take().unwrap());
        let mut engine = Engine {
            child,
            stdin,
            stdout,
            name: String::new(),
        };
        engine.send("uci")?;
        loop {
            let line = engine.read_line()?;
            if let Some(rest) = line.strip_prefix("id name ") {
                engine.name = rest.trim().to_string();
            }
            if line.trim() == "uciok" {
                break;
            }
        }
        let threads = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(1);
        engine.send(&format!("setoption name Threads value {threads}"))?;
        engine.send("setoption name Hash value 512")?;
        // Stockfish's own win/draw/loss model, same as the web engine.
        engine.send("setoption name UCI_ShowWDL value true")?;
        engine.send("isready")?;
        loop {
            if engine.read_line()?.trim() == "readyok" {
                break;
            }
        }
        Ok(engine)
    }

    fn send(&mut self, cmd: &str) -> Result<()> {
        writeln!(self.stdin, "{cmd}")?;
        self.stdin.flush()?;
        Ok(())
    }

    fn read_line(&mut self) -> Result<String> {
        let mut line = String::new();
        if self.stdout.read_line(&mut line)? == 0 {
            return Err(anyhow!("Stockfish exited unexpectedly"));
        }
        Ok(line)
    }

    /// Evaluate a FEN. Scores are converted to White's perspective.
    pub fn evaluate(&mut self, fen: &str, depth: u32, multi_pv: u32) -> Result<PositionEval> {
        let cap_ms = if depth <= 14 { 700 } else if depth <= 18 { 1600 } else { 4500 };
        let white_to_move = fen.split_whitespace().nth(1) != Some("b");
        self.send(&format!("setoption name MultiPV value {multi_pv}"))?;
        self.send(&format!("position fen {fen}"))?;
        self.send(&format!("go depth {depth} movetime {cap_ms}"))?;

        let mut lines: Vec<Option<Line>> = vec![None; multi_pv as usize];
        let mut best_move: Option<String>;
        loop {
            let line = self.read_line()?;
            let line = line.trim();
            if let Some(rest) = line.strip_prefix("bestmove ") {
                best_move = rest.split_whitespace().next().map(str::to_string);
                break;
            }
            if !line.starts_with("info ") || !line.contains(" pv ") {
                continue;
            }
            let tokens: Vec<&str> = line.split_whitespace().collect();
            let mut multipv = 1usize;
            let mut cp: Option<i32> = None;
            let mut mate: Option<i32> = None;
            let mut pv: Vec<String> = Vec::new();
            let mut i = 0;
            while i < tokens.len() {
                match tokens[i] {
                    "multipv" => {
                        multipv = tokens.get(i + 1).and_then(|v| v.parse().ok()).unwrap_or(1);
                        i += 2;
                    }
                    "score" => {
                        let kind = tokens.get(i + 1).copied().unwrap_or("");
                        let value: i32 = tokens.get(i + 2).and_then(|v| v.parse().ok()).unwrap_or(0);
                        if kind == "cp" {
                            cp = Some(value);
                        } else if kind == "mate" {
                            mate = Some(value);
                        }
                        i += 3;
                    }
                    "pv" => {
                        pv = tokens[i + 1..].iter().map(|s| s.to_string()).collect();
                        break;
                    }
                    _ => i += 1,
                }
            }
            if multipv >= 1 && multipv <= lines.len() {
                let sign = if white_to_move { 1 } else { -1 };
                lines[multipv - 1] = Some(Line {
                    cp_white: cp.map(|v| v * sign),
                    mate_white: mate.map(|v| v * sign),
                    best_uci: pv.first().cloned(),
                    pv,
                });
            }
        }

        let mut lines: Vec<Line> = lines.into_iter().flatten().collect();
        if lines.is_empty() {
            // Checkmate / stalemate: no moves to search.
            let mate_white = if best_move.as_deref() == Some("(none)") && !white_to_move {
                Some(0)
            } else if best_move.as_deref() == Some("(none)") {
                Some(-0)
            } else {
                None
            };
            lines.push(Line {
                cp_white: Some(0),
                mate_white,
                best_uci: best_move.clone(),
                pv: Vec::new(),
            });
        }
        let top = &lines[0];
        Ok(PositionEval {
            cp_white: top.cp_white,
            mate_white: top.mate_white,
            win_white: eval_win_white(top.cp_white, top.mate_white),
            lines,
        })
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        let _ = self.send("quit");
        let _ = self.child.wait();
    }
}

/// Common interface: built-in Rust engine (default, minimal resources)
/// or native Stockfish (maximum strength).
pub trait Evaluator {
    fn evaluate(&mut self, fen: &str, depth: u32, multi_pv: u32) -> Result<PositionEval>;
    fn name(&self) -> &str;
}

impl Evaluator for Engine {
    fn evaluate(&mut self, fen: &str, depth: u32, multi_pv: u32) -> Result<PositionEval> {
        Engine::evaluate(self, fen, depth, multi_pv)
    }
    fn name(&self) -> &str {
        &self.name
    }
}

impl Evaluator for crate::rust_engine::RustEngine {
    fn evaluate(&mut self, fen: &str, depth: u32, multi_pv: u32) -> Result<PositionEval> {
        Ok(crate::rust_engine::RustEngine::evaluate(self, fen, depth, multi_pv))
    }
    fn name(&self) -> &str {
        &self.name
    }
}

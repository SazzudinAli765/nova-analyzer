//! Nova Analyzer — By SazzudinAli
//!
//! Rust backend + terminal CLI. Native multi-thread Stockfish analysis,
//! Chess.com public data fetch, and an HTTP API the web app can use.
//!
//! Terminal examples:
//!   nova player Hikaru
//!   nova analyze --username Hikaru --depth 18
//!   nova analyze --pgn game.pgn --depth 22 --json
//!   nova serve --port 8787

mod analysis;
mod engine;
mod rust_engine;

use anyhow::{anyhow, Context, Result};
use clap::{Parser, Subcommand};
use serde::Deserialize;
use std::io::Write;

#[derive(Parser)]
#[command(
    name = "nova",
    version,
    about = "Nova Analyzer by SazzudinAli — Stockfish 19 analysis in your terminal and as a backend API"
)]
struct Cli {
    /// Engine: "rust" (built-in, default, minimal resources), "stockfish"
    /// (native binary, maximum strength), or a path to a Stockfish binary
    #[arg(long, global = true, default_value = "rust")]
    engine: String,
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Fetch a Chess.com player's profile and ratings
    Player {
        /// Chess.com username
        username: String,
    },
    /// Analyze a game move-by-move with native Stockfish
    Analyze {
        /// Analyze this player's most recent game (or --index-th latest)
        #[arg(long)]
        username: Option<String>,
        /// Which recent game: 0 = latest, 1 = second latest, …
        #[arg(long, default_value_t = 0)]
        index: usize,
        /// Path to a PGN file ("-" reads stdin)
        #[arg(long)]
        pgn: Option<String>,
        /// Engine depth (14 fast, 18 standard, 22 deep)
        #[arg(long, default_value_t = 18)]
        depth: u32,
        /// Print the full report as JSON
        #[arg(long)]
        json: bool,
    },
    /// Start the backend HTTP API (for the web app or your own tools)
    Serve {
        #[arg(long, default_value_t = 8787)]
        port: u16,
    },
}

const API: &str = "https://api.chess.com/pub";

fn make_engine(choice: &str) -> Result<Box<dyn engine::Evaluator + Send>> {
    match choice {
        "rust" => Ok(Box::new(rust_engine::RustEngine::new())),
        "stockfish" => {
            let path = engine::find_engine(None)?;
            Ok(Box::new(engine::Engine::start(&path)?))
        }
        path => {
            let path = engine::find_engine(Some(path))?;
            Ok(Box::new(engine::Engine::start(&path)?))
        }
    }
}

async fn fetch_json(client: &reqwest::Client, url: &str) -> Result<serde_json::Value> {
    let res = client
        .get(url)
        .header("User-Agent", "NovaAnalyzer/1.0 (by SazzudinAli)")
        .send()
        .await
        .with_context(|| format!("request failed: {url}"))?;
    if res.status() == reqwest::StatusCode::NOT_FOUND {
        return Err(anyhow!("not found: {url}"));
    }
    if !res.status().is_success() {
        return Err(anyhow!("Chess.com API returned {} for {url}", res.status()));
    }
    Ok(res.json().await?)
}

async fn player_bundle(
    client: &reqwest::Client,
    username: &str,
) -> Result<(serde_json::Value, serde_json::Value)> {
    let user = username.trim().to_lowercase();
    let profile = fetch_json(client, &format!("{API}/player/{user}")).await?;
    let stats = fetch_json(client, &format!("{API}/player/{user}/stats")).await?;
    Ok((profile, stats))
}

async fn recent_game_pgn(client: &reqwest::Client, username: &str, index: usize) -> Result<String> {
    let user = username.trim().to_lowercase();
    let archives = fetch_json(client, &format!("{API}/player/{user}/games/archives")).await?;
    let urls = archives["archives"]
        .as_array()
        .ok_or_else(|| anyhow!("no game archives for {username}"))?;
    let mut remaining = index;
    for url in urls.iter().rev() {
        let month = fetch_json(client, url.as_str().unwrap_or_default()).await?;
        let games = month["games"].as_array().cloned().unwrap_or_default();
        if remaining < games.len() {
            let game = &games[games.len() - 1 - remaining];
            return game["pgn"]
                .as_str()
                .map(str::to_string)
                .ok_or_else(|| anyhow!("that game has no PGN"));
        }
        remaining -= games.len();
    }
    Err(anyhow!("{username} does not have that many games"))
}

fn print_player(profile: &serde_json::Value, stats: &serde_json::Value) {
    let name = profile["username"].as_str().unwrap_or("?");
    let title = profile["title"].as_str().unwrap_or("");
    println!(
        "{}{}  ·  {} followers  ·  {}",
        if title.is_empty() {
            String::new()
        } else {
            format!("{title} ")
        },
        name,
        profile["followers"].as_u64().unwrap_or(0),
        profile["url"].as_str().unwrap_or("")
    );
    for (key, label) in [
        ("chess_rapid", "Rapid"),
        ("chess_blitz", "Blitz"),
        ("chess_bullet", "Bullet"),
        ("chess_daily", "Daily"),
        ("chess960_daily", "Chess960"),
    ] {
        let block = &stats[key];
        if block.is_null() {
            continue;
        }
        let rating = block["last"]["rating"].as_u64().unwrap_or(0);
        let best = block["best"]["rating"].as_u64().unwrap_or(0);
        let record = &block["record"];
        println!(
            "  {label:<9} {rating} (best {best})  {}W {}D {}L",
            record["win"].as_u64().unwrap_or(0),
            record["draw"].as_u64().unwrap_or(0),
            record["loss"].as_u64().unwrap_or(0),
        );
    }
}

fn label_tag(label: &str) -> &'static str {
    // Text tags, never color alone — readable in any terminal.
    match label {
        "Brilliant" => "[!!]",
        "Great" => "[! ]",
        "Best" => "[* ]",
        "Excellent" => "[++ ]",
        "Good" => "[+ ]",
        "Book" => "[bk]",
        "Forced" => "[= ]",
        "Inaccuracy" => "[?!]",
        "Mistake" => "[? ]",
        "Blunder" => "[??]",
        _ => "[  ]",
    }
}

fn print_report(report: &analysis::GameReport) {
    println!(
        "\n{} vs {}  ·  {}  ·  depth {}",
        report.white, report.black, report.engine, report.depth
    );
    println!(
        "Accuracy: {} {:.1}%  ·  {} {:.1}%",
        report.white, report.white_summary.accuracy, report.black, report.black_summary.accuracy
    );
    for pair in report.moves.chunks(2) {
        let mut line = format!("{:>3}.", pair[0].move_number);
        for m in pair {
            let eval = match m.mate_white {
                Some(mate) => format!("M{mate}"),
                None => format!("{:+.2}", m.eval_cp_white.unwrap_or(0) as f64 / 100.0),
            };
            line.push_str(&format!(" {} {:<8} {:>6}", label_tag(&m.label), m.san, eval));
        }
        println!("{line}");
    }
    if !report.critical.is_empty() {
        println!("\nCritical moments:");
        for m in &report.critical {
            println!(
                "  {}{} {} — {} (lost {:.1} win points)",
                m.move_number,
                if m.color == "b" { "..." } else { "." },
                m.san,
                m.label,
                m.win_loss
            );
        }
    }
}

#[derive(Deserialize)]
struct AnalyzeRequest {
    pgn: String,
    #[serde(default = "default_depth")]
    depth: u32,
}
fn default_depth() -> u32 {
    18
}

async fn serve(port: u16, engine_choice: String) -> Result<()> {
    use axum::extract::{Path, State};
    use axum::http::StatusCode;
    use axum::routing::{get, post};
    use axum::{Json, Router};
    use tower_http::cors::CorsLayer;

    #[derive(Clone)]
    struct AppState {
        engine_choice: String,
        client: reqwest::Client,
    }

    async fn health() -> Json<serde_json::Value> {
        Json(serde_json::json!({
            "ok": true,
            "service": "Nova Analyzer backend — By SazzudinAli",
            "endpoints": ["GET /health", "GET /api/player/:username", "POST /api/analyze {pgn, depth}"]
        }))
    }

    async fn player(
        State(state): State<AppState>,
        Path(username): Path<String>,
    ) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
        let (profile, stats) = player_bundle(&state.client, &username)
            .await
            .map_err(|e| (StatusCode::BAD_GATEWAY, e.to_string()))?;
        Ok(Json(serde_json::json!({ "profile": profile, "stats": stats })))
    }

    async fn analyze(
        State(state): State<AppState>,
        Json(req): Json<AnalyzeRequest>,
    ) -> Result<Json<analysis::GameReport>, (StatusCode, String)> {
        let engine_choice = state.engine_choice.clone();
        let report = tokio::task::spawn_blocking(move || -> Result<analysis::GameReport> {
            let mut engine = make_engine(&engine_choice)?;
            analysis::analyze_pgn(&mut *engine, &req.pgn, req.depth.clamp(6, 30), |_, _| {})
        })
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;
        Ok(Json(report))
    }

    let app = Router::new()
        .route("/health", get(health))
        .route("/api/player/{username}", get(player))
        .route("/api/analyze", post(analyze))
        .layer(CorsLayer::permissive())
        .with_state(AppState {
            engine_choice,
            client: reqwest::Client::new(),
        });
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
    println!("Nova Analyzer backend — By SazzudinAli");
    println!("Listening on http://127.0.0.1:{port}  (GET /health, GET /api/player/:username, POST /api/analyze)");
    axum::serve(listener, app).await?;
    Ok(())
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();
    let client = reqwest::Client::new();

    match cli.command {
        Command::Player { username } => {
            let (profile, stats) = player_bundle(&client, &username).await?;
            print_player(&profile, &stats);
        }
        Command::Analyze {
            username,
            index,
            pgn,
            depth,
            json,
        } => {
            let pgn_text = match (username, pgn) {
                (Some(user), _) => recent_game_pgn(&client, &user, index).await?,
                (None, Some(path)) if path == "-" => {
                    use std::io::Read;
                    let mut buf = String::new();
                    std::io::stdin().read_to_string(&mut buf)?;
                    buf
                }
                (None, Some(path)) => std::fs::read_to_string(&path)
                    .with_context(|| format!("could not read PGN file {path}"))?,
                (None, None) => {
                    return Err(anyhow!(
                        "give --username <chess.com name> or --pgn <file.pgn>"
                    ))
                }
            };
            let mut engine = make_engine(&cli.engine)?;
            eprintln!("{} · depth {depth}", engine.name());
            let report = analysis::analyze_pgn(&mut *engine, &pgn_text, depth, |done, total| {
                eprint!("\rAnalyzing position {done}/{total}");
                let _ = std::io::stderr().flush();
            })?;
            eprintln!();
            if json {
                println!("{}", serde_json::to_string_pretty(&report)?);
            } else {
                print_report(&report);
            }
        }
        Command::Serve { port } => {
            serve(port, cli.engine.clone()).await?;
        }
    }
    Ok(())
}

/**
 * Downloads the Stockfish 19 WebAssembly builds (lite single/multi-threaded
 * and the Full NNUE single-threaded build for Deep mode) into
 * public/engine/ so the site can run it as a Web Worker.
 *
 * The engine files are NOT committed to this repository: they are fetched
 * unmodified from the official `stockfish` npm package (by Nathan Rugg)
 * at install/build time. See public/engine/SOURCE.txt for license + source.
 */
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = '19.0.2';
const FILES = [
  'stockfish-19-lite-single.js',
  'stockfish-19-lite-single.wasm',
  // Multi-threaded lite (needs cross-origin isolation via coi-serviceworker):
  // several times the nodes/sec of single-threaded on multi-core machines.
  'stockfish-19-lite.js',
  'stockfish-19-lite.wasm',
  // Full NNUE network (~94 MB, Deep mode only, cached by the browser after
  // first download): multi-threaded when cross-origin isolated, with the
  // single-threaded build as fallback.
  'stockfish-19.js',
  'stockfish-19.wasm',
  'stockfish-19-single.js',
  'stockfish-19-single.wasm',
];
const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'engine');

mkdirSync(outDir, { recursive: true });

for (const file of FILES) {
  const dest = join(outDir, file);
  if (existsSync(dest) && statSync(dest).size > 10_000) {
    console.log(`[engine] ${file} already present, skipping`);
    continue;
  }
  const url = `https://unpkg.com/stockfish@${VERSION}/bin/${file}`;
  console.log(`[engine] downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to download ${url}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 10_000) throw new Error(`Downloaded ${file} looks too small (${buf.length} bytes)`);
  writeFileSync(dest, buf);
  console.log(`[engine] saved ${file} (${(buf.length / 1024).toFixed(0)} KB)`);
}

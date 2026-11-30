#!/usr/bin/env node
/*
 * Keys Store supervisor: runs the whole app as ONE service and keeps it up to date.
 *
 *   - Starts the backend (NestJS, port 3000) and restarts it if it crashes.
 *   - Serves the built frontend (Angular, port 4200) with a small built-in static server.
 *   - Every 30 s, checks whether a `git pull` brought a new commit into keys-store-backend
 *     or keys-store-frontend. If so: `npm ci` (only when package-lock.json changed),
 *     build into a temp folder, swap it in, restart the backend / serve the new front.
 *     A failed build changes nothing: the running version stays online.
 *
 * Installed once as a service by ops/install-windows.ps1 (NSSM) or ops/install-linux.sh
 * (systemd). Run by hand for a test: `node ops/keys-store.js`.
 * Zero dependencies (Node >= 18). Logs: ops/logs/keys-store.log.
 *
 * Env overrides: KEYS_FE_DIR (default ../keys-store-frontend), KEYS_FE_PORT (4200),
 * KEYS_POLL_SECONDS (30).
 */
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const IS_WIN = process.platform === 'win32';
const BE = path.resolve(__dirname, '..');
const FE = path.resolve(process.env.KEYS_FE_DIR || path.join(BE, '..', 'keys-store-frontend'));
const FE_PORT = Number(process.env.KEYS_FE_PORT || 4200);
const POLL_MS = Number(process.env.KEYS_POLL_SECONDS || 30) * 1000;
const LOG_DIR = path.join(__dirname, 'logs');
const LOG_FILE = path.join(LOG_DIR, 'keys-store.log');
const STATE_FILE = path.join(__dirname, '.state.json');
const FE_DIST = path.join(FE, 'dist', 'sakai-ng');
const FE_WEBROOT = path.join(FE_DIST, 'browser');

// ── logs (rotated at 5 MB, 3 files kept) ─────────────────────────────────────
fs.mkdirSync(LOG_DIR, { recursive: true });
function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 5 * 1024 * 1024) {
      for (let i = 2; i >= 1; i--) {
        if (fs.existsSync(`${LOG_FILE}.${i}`)) fs.renameSync(`${LOG_FILE}.${i}`, `${LOG_FILE}.${i + 1}`);
      }
      fs.renameSync(LOG_FILE, `${LOG_FILE}.1`);
    }
    fs.appendFileSync(LOG_FILE, line + '\n');
  } catch { /* logging is best effort */ }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readState = () => { try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return {}; } };
const writeState = (s) => fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2));

/** Synchronous command; output goes to the log. npm/npx need a shell on Windows (.cmd). */
function run(cmd, args, cwd, env) {
  log(`$ ${cmd} ${args.join(' ')}   (${path.basename(cwd)})`);
  const r = spawnSync(cmd, args, {
    cwd, env: { ...process.env, ...env }, shell: IS_WIN && /^(npm|npx)$/.test(cmd),
    encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 30 * 60 * 1000,
  });
  const out = `${r.stdout || ''}${r.stderr || ''}`.trim();
  if (out) log(out.split('\n').slice(-40).join('\n'));
  return r.status === 0;
}

/** Current commit of a repo. safe.directory=*: the service may run under another account. */
function head(repo) {
  const r = spawnSync('git', ['-c', 'safe.directory=*', 'rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}
const lockHash = (repo) => {
  try { return crypto.createHash('sha1').update(fs.readFileSync(path.join(repo, 'package-lock.json'))).digest('hex'); }
  catch { return null; }
};

function rmrf(p) { fs.rmSync(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); }
async function swapDir(next, live) {
  // Windows can refuse a rename while a file is open: retry a few times.
  const old = `${live}.old`;
  rmrf(old);
  for (let i = 0; i < 10; i++) {
    try {
      if (fs.existsSync(live)) fs.renameSync(live, old);
      fs.renameSync(next, live);
      rmrf(old);
      return;
    } catch (e) {
      if (i === 9) throw e;
      await sleep(1000);
    }
  }
}

/** npm ci only when package-lock.json changed since the last successful build (or no node_modules). */
function ensureDeps(app, repo, state) {
  const h = lockHash(repo);
  if (state[`${app}Lock`] === h && fs.existsSync(path.join(repo, 'node_modules'))) return true;
  log(`${app}: package-lock.json changed -> npm ci`);
  if (!run('npm', ['ci', '--no-audit', '--no-fund'], repo)) return false;
  state[`${app}Lock`] = h;
  return true;
}

// ── backend ──────────────────────────────────────────────────────────────────
let backend = null;
let backendWanted = true;
let backendFastCrashes = 0;

function startBackend() {
  const main = path.join(BE, 'dist', 'src', 'main.js');
  if (!fs.existsSync(main)) return log('backend: dist/src/main.js missing, waiting for a successful build');
  const started = Date.now();
  log('backend: starting (NODE_ENV=production)');
  const out = fs.openSync(path.join(LOG_DIR, 'backend.log'), 'a');
  backend = spawn(process.execPath, ['-r', 'tsconfig-paths/register', 'dist/src/main.js'], {
    cwd: BE, env: { ...process.env, NODE_ENV: 'production' }, stdio: ['ignore', out, out], windowsHide: true,
  });
  backend.on('exit', (code, sig) => {
    fs.closeSync(out);
    backend = null;
    if (!backendWanted) return;
    // Quick crash loop -> slow down (max 60 s between attempts) instead of filling the disk.
    backendFastCrashes = Date.now() - started < 30000 ? backendFastCrashes + 1 : 0;
    const delay = Math.min(60000, 3000 * 2 ** Math.min(backendFastCrashes, 5));
    log(`backend: exited (code ${code}, signal ${sig}) -> restart in ${delay / 1000} s`);
    setTimeout(() => { if (!backend && backendWanted) startBackend(); }, delay);
  });
}
function stopBackend() {
  return new Promise((resolve) => {
    if (!backend) return resolve();
    backendWanted = false;
    const p = backend;
    const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* gone */ } }, 10000);
    p.once('exit', () => { clearTimeout(t); resolve(); });
    try { p.kill(); } catch { resolve(); }
  });
}

async function buildBackend(state) {
  if (!ensureDeps('backend', BE, state)) return false;
  const next = path.join(BE, 'dist.next');
  rmrf(next);
  // `nest build` (it rewrites the 'src/...' imports), but into a temp folder through a
  // generated tsconfig: the running dist stays intact if the build fails.
  const tsconfig = path.join(BE, 'tsconfig.supervisor.json');
  fs.writeFileSync(tsconfig, JSON.stringify({
    extends: './tsconfig.build.json',
    compilerOptions: { outDir: './dist.next', incremental: false },
  }, null, 2));
  const ok = run('npx', ['nest', 'build', '--path', 'tsconfig.supervisor.json'], BE);
  rmrf(tsconfig);
  if (!ok || !fs.existsSync(path.join(next, 'src', 'main.js'))) {
    rmrf(next);
    return false;
  }
  await stopBackend();
  await swapDir(next, path.join(BE, 'dist'));
  backendWanted = true;
  backendFastCrashes = 0;
  startBackend();
  return true;
}

// ── frontend (static files + SPA fallback) ───────────────────────────────────
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.txt': 'text/plain', '.map': 'application/json',
};
function serveFrontend() {
  http.createServer((req, res) => {
    let rel;
    try { rel = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { rel = '/'; }
    let file = path.normalize(path.join(FE_WEBROOT, rel));
    if (!file.startsWith(FE_WEBROOT)) { res.writeHead(403); return res.end(); }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(FE_WEBROOT, 'index.html');
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(503, { 'Content-Type': 'text/plain' }); return res.end('Frontend not built yet, retry in a minute.'); }
      const isIndex = file.endsWith('index.html');
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        // index.html never cached -> the browser picks up a new version on refresh.
        'Cache-Control': isIndex ? 'no-cache' : 'public, max-age=31536000, immutable',
      });
      res.end(data);
    });
  }).on('error', (e) => log(`frontend: server error ${e.message}`))
    .listen(FE_PORT, '0.0.0.0', () => log(`frontend: serving http://0.0.0.0:${FE_PORT}`));
}

async function buildFrontend(state) {
  if (!fs.existsSync(path.join(FE, 'package.json'))) { log(`frontend: repo not found at ${FE}`); return false; }
  if (!ensureDeps('frontend', FE, state)) return false;
  const next = path.join(FE, 'dist', 'sakai-ng.next');
  rmrf(next);
  if (!run('npx', ['ng', 'build', '--configuration', 'production', '--output-path', 'dist/sakai-ng.next'], FE,
    { NG_CLI_ANALYTICS: 'false' })) {
    rmrf(next);
    return false;
  }
  await swapDir(next, FE_DIST);
  return true;
}

// ── loop: build what changed ─────────────────────────────────────────────────
let busy = false;
async function tick(first) {
  if (busy) return;
  busy = true;
  try {
    const state = readState();
    for (const [app, repo, build] of [['backend', BE, buildBackend], ['frontend', FE, buildFrontend]]) {
      const commit = head(repo);
      if (!commit) continue;
      const builtOk = app === 'backend' ? fs.existsSync(path.join(BE, 'dist', 'src', 'main.js'))
        : fs.existsSync(path.join(FE_WEBROOT, 'index.html'));
      if (state[app] === commit && builtOk) continue;
      if (state[`${app}Failed`] === commit && !first) continue; // don't rebuild a broken commit every 30 s
      log(`${app}: new version ${commit.slice(0, 7)} (was ${(state[app] || 'none').slice(0, 7)}) -> build`);
      if (await build(state)) {
        state[app] = commit;
        delete state[`${app}Failed`];
        log(`${app}: ✔ version ${commit.slice(0, 7)} online`);
      } else {
        state[`${app}Failed`] = commit;
        log(`${app}: ✖ build failed for ${commit.slice(0, 7)}, previous version stays online`);
      }
      writeState(state);
    }
  } catch (e) {
    log(`tick error: ${e.stack || e}`);
  } finally {
    busy = false;
  }
}

async function main() {
  log(`Keys Store supervisor started (backend ${BE}, frontend ${FE}, check every ${POLL_MS / 1000} s)`);
  serveFrontend();
  startBackend(); // previous build first: the app is up immediately, the build check follows
  await tick(true);
  setInterval(() => tick(false), POLL_MS);
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => { log(`${sig}: stopping`); await stopBackend(); process.exit(0); });
}
main();

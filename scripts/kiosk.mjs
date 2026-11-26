#!/usr/bin/env node
/**
 * Binary Constellations — installation launcher.
 *
 *   node scripts/kiosk.mjs               serve dist/ and open Chrome in kiosk mode
 *   node scripts/kiosk.mjs --windowed    same, but in a normal window (for setup)
 *   node scripts/kiosk.mjs --no-browser  only serve (open http://127.0.0.1:4173 yourself)
 *   node scripts/kiosk.mjs --port 4200
 *
 * Zero dependencies. Everything stays on this machine:
 *   • the server listens on 127.0.0.1 only
 *   • Chrome runs with its own profile (./.kiosk-profile) so the shared sky
 *     lives in one predictable place and never mixes with your own browsing
 *   • the sky is mirrored to ./data/sky.json (+ a daily copy) as a backup,
 *     and restored from there if the browser storage is ever wiped
 */
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const DATA = path.join(ROOT, 'data');
const PROFILE = path.join(ROOT, '.kiosk-profile');

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const portArg = args.indexOf('--port');
const PORT = portArg >= 0 ? Number(args[portArg + 1]) : 4173;
const URL = `http://127.0.0.1:${PORT}/`;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error('\n  dist/ is missing. Run "npm install" and "npm run build" first (or "npm run installation").\n');
  process.exit(1);
}

async function readBody(req, limit = 5_000_000) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new Error('too large');
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function writeAtomic(file, text) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  await fsp.writeFile(tmp, text);
  await fsp.rename(tmp, file);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new globalThis.URL(req.url ?? '/', URL);

    // ── sky backup API (same machine only)
    if (url.pathname === '/api/sky') {
      const file = path.join(DATA, 'sky.json');
      if (req.method === 'GET') {
        if (!fs.existsSync(file)) {
          res.writeHead(404).end();
          return;
        }
        res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
        fs.createReadStream(file).pipe(res);
        return;
      }
      if (req.method === 'PUT') {
        const body = await readBody(req);
        const parsed = JSON.parse(body); // validate
        if (!Array.isArray(parsed.entries)) throw new Error('bad payload');
        await writeAtomic(file, body);
        const day = new Date().toISOString().slice(0, 10);
        await writeAtomic(path.join(DATA, `sky-${day}.json`), body);
        res.writeHead(204).end();
        return;
      }
      res.writeHead(405).end();
      return;
    }

    // ── static files
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.normalize(path.join(DIST, rel));
    if (!file.startsWith(DIST)) {
      res.writeHead(403).end();
      return;
    }
    const target = fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(DIST, 'index.html');
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(target).toLowerCase()] ?? 'application/octet-stream',
      'Cache-Control': target.endsWith('index.html') ? 'no-cache' : 'public, max-age=31536000, immutable',
    });
    fs.createReadStream(target).pipe(res);
  } catch (err) {
    res.writeHead(400).end(String(err?.message ?? err));
  }
});

function findChrome() {
  const candidates = {
    darwin: [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      path.join(os.homedir(), 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    ],
    win32: [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      path.join(process.env.LOCALAPPDATA ?? '', 'Google\\Chrome\\Application\\chrome.exe'),
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    ],
    linux: ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium'],
  }[process.platform] ?? [];
  return candidates.find((c) => c && fs.existsSync(c));
}

function launchBrowser() {
  const chrome = findChrome();
  if (!chrome) {
    console.log(`  Chrome not found. Open ${URL} in a browser and press F11 / ⌃⌘F for fullscreen.`);
    return;
  }
  const kiosk = !flag('--windowed');
  const chromeArgs = [
    `--user-data-dir=${PROFILE}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--noerrdialogs',
    '--disable-infobars',
    '--disable-session-crashed-bubble',
    '--disable-features=Translate,TranslateUI',
    '--overscroll-history-navigation=0',
    '--disable-pinch',
    '--autoplay-policy=no-user-gesture-required',
    '--kiosk-printing', // print posters silently to the default printer
    '--disable-popup-blocking', // the terminal may open the sky view window itself
    ...(kiosk ? ['--kiosk', URL] : ['--new-window', '--start-maximized', URL]),
  ];
  const child = spawn(chrome, chromeArgs, { stdio: 'ignore', detached: false });
  child.on('exit', (code) => {
    console.log(`  Browser closed (${code ?? 0}).`);
    if (!flag('--keep-serving')) process.exit(0);
  });
  console.log(`  ${kiosk ? 'Kiosk' : 'Window'} opened with ${path.basename(chrome)}.`);
  console.log(kiosk ? '  Exit kiosk mode: ⌘Q (macOS) / Alt+F4 (Windows).' : '');
}

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.log(`  Port ${PORT} is already serving — opening the browser only.`);
    if (!flag('--no-browser')) launchBrowser();
  } else {
    console.error(e);
    process.exit(1);
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n  ✦ Binary Constellations — ${URL}`);
  console.log(`    sky backup → ${path.relative(process.cwd(), path.join(DATA, 'sky.json')) || 'data/sky.json'}`);
  console.log('    operator panel → Ctrl + Shift + O\n');
  if (!flag('--no-browser')) launchBrowser();
});

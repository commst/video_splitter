'use strict';
// Downloads the ffmpeg and ffprobe that ship with the app into vendor/.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const BASE = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1';
const vendor = path.join(__dirname, '..', 'vendor');

(async () => {
  fs.mkdirSync(vendor, { recursive: true });
  for (const [from, to] of [['ffmpeg-win32-x64.gz', 'ffmpeg.exe'], ['ffprobe-win32-x64.gz', 'ffprobe.exe'], ['win32-x64.LICENSE', 'ffmpeg-LICENSE.txt']]) {
    const file = path.join(vendor, to);
    if (fs.existsSync(file)) continue;
    const r = await fetch(`${BASE}/${from}`);
    if (!r.ok) throw new Error(`${from}: HTTP ${r.status}`);
    const body = Buffer.from(await r.arrayBuffer());
    fs.writeFileSync(file, from.endsWith('.gz') ? zlib.gunzipSync(body) : body);
    console.log(`${to} ${(fs.statSync(file).size / 1e6).toFixed(0)} MB`);
  }
})().catch((e) => { console.error(e.message); process.exit(1); });

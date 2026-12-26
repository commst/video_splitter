'use strict';
const { spawn } = require('node:child_process');

const fs = require('node:fs');
const path = require('node:path');

/** Bundled binary (packaged app, then a development download), or whatever is on PATH. */
function resolve(name) {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const places = [process.env[`VS_${name.toUpperCase()}`], process.resourcesPath && path.join(process.resourcesPath, 'bin', exe),
    path.join(__dirname, '..', '..', 'vendor', exe)];
  return places.find((p) => p && fs.existsSync(p)) ?? exe;
}

class CancelledError extends Error {
  constructor() { super('cancelled'); this.name = 'CancelledError'; }
}

/** Runs a tool to completion. `input` is a Buffer for stdin; `onTime` receives encoded seconds. */
function run(tool, args, { input, signal, onTime, binary = false } = {}) {
  return new Promise((ok, fail) => {
    if (signal?.aborted) return fail(new CancelledError());
    const child = spawn(resolve(tool), args, { windowsHide: true });
    const out = [];
    let err = '';
    const stop = () => child.kill('SIGKILL');
    signal?.addEventListener('abort', stop, { once: true });
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => {
      const text = d.toString();
      err = (err + text).slice(-8000);
      if (!onTime) return;
      const times = [...text.matchAll(/time=(\d+):(\d+):(\d+\.\d+)/g)];
      const last = times.at(-1);
      if (last) onTime(+last[1] * 3600 + +last[2] * 60 + +last[3]);
    });
    child.on('error', fail);
    child.on('close', (code) => {
      signal?.removeEventListener('abort', stop);
      if (signal?.aborted) return fail(new CancelledError());
      if (code !== 0) return fail(new Error(`${tool} exited with ${code}\n${err.trim()}`));
      const buf = Buffer.concat(out);
      ok(binary ? buf : buf.toString());
    });
    child.stdin.on('error', () => {}); // the tool may close stdin early
    child.stdin.end(input);
  });
}

const ffmpeg = (args, opt) => run('ffmpeg', ['-hide_banner', '-y', '-nostdin', ...args].filter((a) => !(opt?.input && a === '-nostdin')), opt);
const ffprobe = (args, opt) => run('ffprobe', ['-v', 'error', ...args], opt);

module.exports = { ffmpeg, ffprobe, CancelledError };

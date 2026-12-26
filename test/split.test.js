'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { ffmpeg, ffprobe } = require('../src/engine/ffmpeg');
const { probe } = require('../src/engine/probe');
const { splitClip, extension } = require('../src/engine/split');

const FPS = 30000 / 1001;
const X265 = 'log-level=error:keyint=30:open-gop=0:bframes=2';
const SOURCES = {
  camcorder: { name: 'camcorder.mp4', video: ['-c:v', 'libx264', '-preset', 'veryfast', '-g', '15', '-bf', '2', '-x264-params', 'open-gop=0'], audio: ['-c:a', 'aac', '-b:a', '192k'] },
  phone: { name: 'phone.mov', video: ['-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', X265, '-tag:v', 'hvc1', '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc'], pix: 'yuv420p10le', audio: ['-c:a', 'aac', '-b:a', '192k'], rotate: 90 },
  openGop: { name: 'opengop.mts', video: ['-c:v', 'libx264', '-preset', 'veryfast', '-g', '15', '-bf', '2', '-x264-params', 'open-gop=1'], audio: ['-c:a', 'ac3', '-b:a', '256k'] },
  pcm: { name: 'pcm.mov', video: ['-c:v', 'libx264', '-preset', 'veryfast', '-g', '15', '-bf', '2', '-x264-params', 'open-gop=0'], audio: ['-c:a', 'pcm_s16be'] },
};
let dir;

test.before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vs-test-'));
  await ffmpeg(['-f', 'lavfi', '-i', 'color=black:s=640x360,drawbox=200:150:240:60:white:fill', '-frames:v', '1', path.join(dir, 'title.png')]);
  await Promise.all(Object.values(SOURCES).map(async (s) => {
    const plain = path.join(dir, s.rotate ? `flat-${s.name}` : s.name);
    await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30000/1001:d=14', '-f', 'lavfi', '-i', 'sine=440:r=48000:d=14,volume=0.8,aformat=channel_layouts=stereo',
      ...s.video, '-pix_fmt', s.pix ?? 'yuv420p', ...s.audio, '-shortest', plain]);
    if (s.rotate) await ffmpeg(['-display_rotation:v', String(s.rotate), '-i', plain, '-c', 'copy', '-tag:v', 'hvc1', path.join(dir, s.name)]);
  }));
});
test.after(() => fs.rm(dir, { recursive: true, force: true }));

const hashes = async (file) => (await ffmpeg(['-v', 'error', '-noautorotate', '-i', file, '-map', '0:v:0', '-fps_mode', 'passthrough', '-f', 'framemd5', '-']))
  .split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').at(-1).trim());

async function sound(file, from, seconds) {
  const b = await ffmpeg(['-v', 'error', '-i', file, '-map', '0:a:0', '-af', `aresample=async=1:first_pts=0,atrim=${from}:${from + seconds}`, '-ac', '1', '-f', 'f32le', '-'], { binary: true });
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~3)));
}

/** Splits, then checks the frame count, the clock, and how many frames are the original's own. */
async function check(source, clip, { edges, listen = 3, slack = 0 }) {
  const file = path.join(dir, source.name), info = await probe(file), out = path.join(dir, `out-${Math.random().toString(36).slice(2)}${extension(info)}`);
  let progress = 0;
  const result = await splitClip(info, clip, out, { onProgress: (p) => { assert.ok(p >= progress - 1e-9); progress = p; } });
  assert.equal(progress, 1);
  const first = Math.ceil(clip.start * FPS - 0.5), last = Math.round(clip.end * FPS), title = Math.round((clip.title?.seconds ?? 0) * FPS);
  const [before, after, listing] = await Promise.all([hashes(file), hashes(out), ffprobe(['-show_entries', 'packet=pts,dts', '-select_streams', 'v:0', '-of', 'csv=p=0', out])]);
  const end = Math.min(last, before.length);
  assert.ok(Math.abs(after.length - (title + end - first)) <= slack, `frame count ${after.length}`);
  const rows = listing.trim().split('\n').map((l) => l.split(',').map(Number)), pts = rows.map((r) => r[0]).sort((a, b) => a - b);
  assert.ok(rows.every((r, i) => !i || r[1] > rows[i - 1][1]), 'dts keeps rising');
  assert.ok(pts.every((p, i) => !i || Math.abs(p - pts[i - 1] - 3003) <= 1), 'frames are evenly spaced');
  if (result.copied) {
    const changed = after.slice(title).map((h, i) => (h === before[first + i] ? -1 : i)).filter((i) => i >= 0);
    const [head, tail] = [edges[0] * FPS, end - first - edges[1] * FPS];
    assert.ok(changed.every((i) => i < head || i >= tail), `untouched frames are bit-identical (${changed})`);
  }
  const [was, is] = await Promise.all([sound(file, first / FPS + listen, 0.45), sound(out, (clip.title?.seconds ?? 0) + listen, 0.45)]);
  // A pure tone repeats every 109 samples, so this finds the residual shift and compares there.
  const n = 21000, best = Math.min(...Array.from({ length: 110 }, (_, k) => { let e = 0; for (let i = 0; i < n; i += 7) e = Math.max(e, Math.abs(is[i] - was[i + k])); return e; }));
  assert.ok(best < 0.02, `sound is preserved (${best})`);
  await fs.rm(out);
  return { result, info };
}

const title = () => ({ png: path.join(dir, 'title.png'), seconds: 2 });
const EDIT = { start: 2.3, end: 11.6, fadeIn: 1, fadeOut: 1 };

test('camcorder MP4: title and fades', async () => {
  const { result } = await check(SOURCES.camcorder, { ...EDIT, title: title() }, { edges: [1.6, 1.6] });
  assert.ok(result.copied && result.audioCopied);
});
test('camcorder MP4: plain cut', async () => { assert.ok((await check(SOURCES.camcorder, { start: 2.3, end: 11.6 }, { edges: [0.6, 0.6] })).result.copied); });
test('camcorder MP4: from the first frame to the last', async () => { assert.ok((await check(SOURCES.camcorder, { start: 0, end: 14 }, { edges: [0, 0.6] })).result.copied); });
test('phone HEVC HDR, portrait: title and fades', async () => {
  const { result, info } = await check(SOURCES.phone, { ...EDIT, title: title() }, { edges: [2.1, 2.1] });
  assert.ok(result.copied);
  assert.equal(info.video.displayHeight, 640);
});
test('PCM sound stays PCM', async () => { assert.ok((await check(SOURCES.pcm, { ...EDIT, title: title() }, { edges: [1.6, 1.6] })).result.audioCopied); });
// In a transport stream the picture starts slightly after the sound, so the frame count may differ by one.
test('open-GOP video falls back to encoding the clip', async () => { assert.equal((await check(SOURCES.openGop, EDIT, { edges: [0, 0], slack: 1 })).result.copied, false); });
test('a clip shorter than a GOP', async () => { assert.equal((await check(SOURCES.camcorder, { start: 3.1, end: 6.9, fadeIn: 1.6, fadeOut: 1.6 }, { edges: [2, 2], listen: 1.7 })).result.copied, false); });
test('cancelling leaves nothing behind', async () => {
  const info = await probe(path.join(dir, SOURCES.camcorder.name)), stop = new AbortController(), before = (await fs.readdir(dir)).sort();
  setTimeout(() => stop.abort(), 300);
  await assert.rejects(splitClip(info, EDIT, path.join(dir, 'never.mp4'), { signal: stop.signal }), { name: 'CancelledError' });
  assert.deepEqual((await fs.readdir(dir)).sort(), before);
});

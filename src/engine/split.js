'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { ffmpeg } = require('./ffmpeg');
const { packets, cleanStarts } = require('./probe');

/*
 * One clip = [title card] + [fade-in part] + [untouched middle] + [fade-out part].
 *
 * Only the title and the seconds around the fades are encoded; the middle is copied packet by packet.
 * Every part is written as MPEG-TS on one shared 90 kHz clock, so the parts can be joined as plain
 * bytes. Encoded parts have no B-frames, and their DTS trails PTS by the same delay as the copied
 * middle, which keeps DTS rising across each join.
 */
const HZ = 90000;
const OFFSET = 10 * HZ; // keeps every timestamp positive until the final mux
const AAC = 1024;
const WINDOW = 20; // seconds searched for a clean start before the whole clip is searched

const sec = (tick, tb) => (tick * tb.num) / tb.den;
const tick = (s, tb) => (s * tb.den) / tb.num;
const num = (x) => String(+x.toFixed(6));
const min = (list) => list.reduce((m, p) => Math.min(m, p.pts), Infinity);
const ts = (file) => ['-muxdelay', '0', '-muxpreload', '0', '-mpegts_copyts', '1', '-avoid_negative_ts', 'disabled', '-f', 'mpegts', file];

/** Decides which frames are encoded and which are copied. All times are in the video stream's ticks. */
async function planVideo(info, clip, opt) {
  const v = info.video, half = 0.5 / v.fps;
  const from = info.start + clip.start, to = info.start + clip.end;
  const near = await packets(info, v, from - 1, from + 2, opt);
  const S = min(near.filter((p) => sec(p.pts, v.tb) >= from - half));
  if (!Number.isFinite(S)) throw new Error('no video frames at the start of the clip');
  const E = Math.round(tick(to - half, v.tb)); // frames with pts < E belong to the clip
  const whole = { S, E, copy: null };
  if (!['h264', 'hevc'].includes(v.codec)) return whole;

  const body = Math.max(S, Math.ceil(S + tick(clip.fadeIn, v.tb))), tail = E - tick(clip.fadeOut, v.tb);
  const scan = async (a, b) => {
    const list = await packets(info, v, a - 2, b + 2, opt), clean = await cleanStarts(info, a - 2, b + 2, opt);
    let lowest = Infinity;
    // `first` is the earliest frame shown from this packet on: later leading frames may precede it.
    for (let i = list.length - 1; i >= 0; i--) { lowest = Math.min(lowest, list[i].pts); list[i].first = lowest; }
    return list.filter((p) => clean.has(p.pts));
  };
  const a = sec(S, v.tb) + clip.fadeIn, b = to - clip.fadeOut;
  let begin, end;
  if (b - a > WINDOW * 2) {
    begin = (await scan(a, a + WINDOW)).find((p) => p.first >= body);
    end = (await scan(b - WINDOW, b)).filter((p) => p.first <= tail).at(-1);
  }
  if (!begin || !end) {
    const all = (await scan(a, b)).filter((p) => p.first >= body && p.first <= tail);
    begin = all[0]; end = all.at(-1);
  }
  if (!begin || !end || end.first <= begin.first) return whole;
  return { S, E, copy: { from: begin.first, fromDts: begin.dts, to: end.first, toDts: end.dts, delay: begin.first - begin.dts } };
}

function encoder(info, opt = {}) {
  const v = info.video, tenBit = /10/.test(v.pixFmt), c = v.color, out = [];
  const same = ['h264', 'hevc'].includes(v.codec), codec = same ? v.codec : tenBit ? 'hevc' : 'h264';
  const pix = same ? v.pixFmt : tenBit ? 'yuv420p10le' : 'yuv420p';
  const interlaced = ['tt', 'bb', 'tb', 'bt'].includes(v.fieldOrder) && codec === 'h264';
  if (codec === 'h264') {
    // Own parameter-set ids, so these never replace the ones the copied frames refer to.
    const x = ['sps-id=7', 'keyint=infinite', 'scenecut=0', 'open-gop=0'];
    if (interlaced) x.push(['tt', 'tb'].includes(v.fieldOrder) ? 'tff=1' : 'bff=1');
    out.push('-c:v', 'libx264', '-preset', 'medium', '-crf', '14', '-x264-params', x.join(':'));
    if (same && v.level > 0) out.push('-level', num(v.level / 10));
  } else {
    out.push('-c:v', 'libx265', '-preset', 'fast', '-crf', '14', '-x265-params', 'log-level=error:keyint=-1:scenecut=0:open-gop=0:bframes=0');
  }
  out.push('-bf', '0', '-pix_fmt', pix);
  if (c.range) out.push('-color_range', c.range);
  if (c.space) out.push('-colorspace', c.space);
  if (c.transfer) out.push('-color_trc', c.transfer);
  if (c.primaries) out.push('-color_primaries', c.primaries);
  return { args: out, codec, pix };
}

const turn = { 90: 'transpose=clock,', 180: 'hflip,vflip,', 270: 'transpose=cclock,' };

/** The title card: a still picture in the video's own size, colours and frame rate. */
async function writeTitle(info, title, frames, delay, file, opt) {
  const v = info.video, enc = encoder(info), t = v.color.transfer;
  // White text at full HDR signal would be far brighter than white in the film around it.
  const level = t === 'arib-std-b67' ? 0.75 : t === 'smpte2084' ? 0.58 : 1;
  const dim = level < 1 ? `lutrgb=r=val*${level}:g=val*${level}:b=val*${level},` : '';
  const matrix = /2020/.test(v.color.space ?? '') ? 'bt2020' : /170|470/.test(v.color.space ?? '') ? 'smpte170m' : 'bt709';
  const { num: a, den: b } = v.avgRate.num ? v.avgRate : v.rate;
  await ffmpeg(['-framerate', `${a}/${b}`, '-i', title.png, '-vf',
    `format=gbrp,${dim}${turn[v.rotation] ?? ''}scale=${v.width}:${v.height}:out_color_matrix=${matrix}:out_range=${v.color.range === 'pc' ? 'pc' : 'tv'},format=${enc.pix},setsar=${v.sar.replace(':', '/')},loop=-1:1:0`,
    '-frames:v', String(frames), '-an', ...enc.args,
    '-bsf:v', `setts=time_base=1/${HZ}:pts=round(PTS*TB*${HZ})+${OFFSET}:dts=round(PTS*TB*${HZ})+${OFFSET - delay}`, ...ts(file)], opt);
}

/** Re-encodes the frames with from <= pts < to. */
async function writeEncoded(info, from, to, { S, E, clip, shift, delay }, file, opt) {
  const v = info.video, enc = encoder(info), start = sec(S, v.tb), end = sec(E, v.tb), at = sec(from, v.tb);
  const filters = [`trim=start_pts=${from}:end_pts=${to}`];
  if (clip.fadeIn) filters.push(`fade=t=in:st=${num(start)}:d=${num(clip.fadeIn)}`);
  if (clip.fadeOut) filters.push(`fade=t=out:st=${num(end - clip.fadeOut)}:d=${num(clip.fadeOut)}`);
  const clock = `round((PTS-${S})*${v.tb.num * HZ}/${v.tb.den})+${shift}`;
  await ffmpeg(['-copyts', '-noautorotate', '-ss', num(Math.max(0, at - info.start - 0.5)), '-to', num(sec(to, v.tb) + 1), '-i', info.file,
    '-map', `0:${v.index}`, '-vf', `${filters.join(',')},format=${enc.pix}`, '-fps_mode', 'passthrough', '-enc_time_base', `${v.tb.num}:${v.tb.den}`, '-an', ...enc.args,
    '-bsf:v', `setts=time_base=1/${HZ}:pts=${clock}:dts=${clock}-${delay}`, ...ts(file)], opt);
}

/** Copies the untouched middle, dropping packets outside it by their timestamps. */
async function writeCopied(info, copy, { S, shift }, file, opt) {
  const v = info.video, at = sec(copy.from, v.tb), scale = `*${v.tb.num * HZ}/${v.tb.den}`;
  const annexb = v.codec === 'h264' ? 'h264_mp4toannexb' : 'hevc_mp4toannexb';
  await ffmpeg(['-copyts', '-ss', num(Math.max(0, at - info.start)), '-to', num(sec(copy.to, v.tb) + 2), '-i', info.file, '-map', `0:${v.index}`, '-c', 'copy',
    '-bsf:v', `noise=amount=0:drop='lt(dts,${copy.fromDts})+gte(dts,${copy.toDts})',${annexb},dump_extra=freq=keyframe,`
      + `setts=time_base=1/${HZ}:pts=round((PTS-${S})${scale})+${shift}:dts=round((DTS-${S})${scale})+${shift}`, ...ts(file)], opt);
}

/** Decodes audio samples [from, to) (on the stream's own clock) to interleaved float32. */
async function decodeAudio(info, from, to, opt) {
  const a = info.audio, buf = await ffmpeg(['-loglevel', 'error', '-copyts', '-ss', num(Math.max(0, from / a.rate - info.start - 1)), '-i', info.file, '-map', `0:${a.index}`,
    '-af', `aresample=async=1:first_pts=${from},atrim=start_pts=${from}:end_pts=${to}`, '-f', 'f32le', '-'], { ...opt, binary: true });
  const out = new Float32Array((to - from) * a.channels);
  out.set(new Float32Array(buf.buffer, buf.byteOffset, Math.min(out.length, buf.length >> 2)));
  return out;
}

/**
 * AAC sound: the same idea as the picture. Encoded frames are aligned to the original frame grid, so
 * at each join both sides describe the same samples and their overlapping halves still cancel.
 */
async function writeAac(info, plan, dir, opt) {
  const { S, E, clip, shift, titleSec } = plan, a = info.audio, v = info.video;
  const start = sec(S, v.tb), end = sec(E, v.tb);
  const read = async (x, y) => (await packets(info, a, x, y, opt)).map((p) => Math.round(sec(p.pts, a.tb) * a.rate));
  const probe = [await read(start - 0.5, start + 1), await read(end - 1, end)];
  const grid = probe[0][0];
  // Transport streams round audio times to 90 kHz, so allow a sample or two of wobble.
  const regular = probe.flat().every((p) => { const r = (((p - grid) % AAC) + AAC) % AAC; return Math.min(r, AAC - r) <= 2; });
  if (grid == null || !regular) return null;
  const up = (x) => grid + Math.ceil((x - grid) / AAC) * AAC, down = (x) => grid + Math.floor((x - grid) / AAC) * AAC;
  const s0 = start * a.rate, e0 = end * a.rate, inLen = clip.fadeIn * a.rate, outLen = clip.fadeOut * a.rate;
  const first = up(s0 - titleSec * a.rate), last = clip.fadeOut ? up(e0) : down(e0);
  const head = up(s0 + inLen), tail = down(e0 - outLen);
  const parts = head < tail
    ? [[first, titleSec || clip.fadeIn ? head : first, true], [titleSec || clip.fadeIn ? head : first, clip.fadeOut ? tail : last, false], [clip.fadeOut ? tail : last, last, true]]
    : [[first, last, true]];
  const files = [];
  for (const [from, to, encode] of parts) {
    if (to <= from) continue;
    const file = path.join(dir, `a${files.length}.ts`);
    files.push(file);
    if (!encode) {
      const p = `PTS*${a.tb.num * HZ}/${a.tb.den}`, slack = tick(4 / a.rate, a.tb);
      await ffmpeg(['-copyts', '-ss', num(Math.max(0, from / a.rate - info.start - 0.1)), '-to', num(to / a.rate + 1), '-i', info.file, '-map', `0:${a.index}`, '-c', 'copy',
        '-bsf:a', `noise=amount=0:drop='lt(pts,${num(tick(from / a.rate, a.tb) - slack)})+gte(pts,${num(tick(to / a.rate, a.tb) - slack)})',`
          + `setts=time_base=1/${HZ}:ts=round(${p}-${num(start * HZ)})+${shift}`, ...ts(file)], opt);
      continue;
    }
    const base = from - AAC * 2, stop = to + AAC * 2, pcm = new Float32Array((stop - base) * a.channels);
    const lo = Math.max(base, Math.floor(Math.min(s0, from) - AAC * 2)), src = await decodeAudio(info, lo, stop, opt);
    pcm.set(src.subarray(0, pcm.length - (lo - base) * a.channels), (lo - base) * a.channels);
    const edited = titleSec || clip.fadeIn;
    for (let i = 0; i < stop - base; i++) {
      const at = base + i;
      let gain = 1;
      if (edited && at < s0) gain = 0;
      else if (inLen && at < s0 + inLen) gain = (at - s0) / inLen;
      if (outLen && at > e0 - outLen) gain *= Math.max(0, (e0 - at) / outLen);
      if (gain !== 1) for (let c = 0; c < a.channels; c++) pcm[i * a.channels + c] *= gain;
    }
    await ffmpeg(['-f', 'f32le', '-ar', String(a.rate), '-ac', String(a.channels), ...(a.layout ? ['-channel_layout', a.layout] : []), '-i', '-',
      '-c:a', 'aac', '-profile:a', 'aac_low', '-b:a', String(Math.max(a.bitRate, 128000 * a.channels)),
      '-bsf:a', `noise=amount=0:drop='lt(pts,${from - base})+gte(pts,${to - base})',setts=time_base=1/${HZ}:ts=round((PTS*TB+${num(base / a.rate - start)})*${HZ})+${shift}`, ...ts(file)],
    { ...opt, input: Buffer.from(pcm.buffer) });
  }
  return { input: `concat:${files.join('|')}`, copied: true };
}

/** Any other sound: PCM stays PCM (no loss), the rest becomes high-quality AAC. */
async function writeOtherAudio(info, plan, dir, opt) {
  const { S, E, clip, titleSec } = plan, a = info.audio, v = info.video, pcm = a.codec.startsWith('pcm_');
  const start = sec(S, v.tb), length = sec(E - S, v.tb), file = path.join(dir, 'a.mka');
  const filters = [`atrim=start=${num(start)}:end=${num(start + length)}`, `asetpts=PTS-${num(start)}/TB`, 'aresample=async=1:first_pts=0'];
  if (clip.fadeIn) filters.push(`afade=t=in:d=${num(clip.fadeIn)}:curve=tri`);
  if (clip.fadeOut) filters.push(`afade=t=out:st=${num(length - clip.fadeOut)}:d=${num(clip.fadeOut)}:curve=tri`);
  if (titleSec) filters.push(`adelay=${Math.round(titleSec * a.rate)}S:all=1`);
  const codec = pcm ? (a.bits > 16 ? 'pcm_s24le' : 'pcm_s16le') : 'aac';
  await ffmpeg(['-copyts', '-ss', num(Math.max(0, start - info.start - 1)), '-i', info.file, '-map', `0:${a.index}`, '-af', filters.join(','), '-vn', '-c:a', codec,
    ...(pcm ? [] : ['-b:a', String(Math.min(160000 * a.channels, 640000))]), '-output_ts_offset', String(OFFSET / HZ), '-avoid_negative_ts', 'disabled', file], opt);
  return { input: file, copied: pcm };
}

/** The file type a clip from this source is saved as. PCM sound needs MOV to play widely. */
const extension = (info) => (info.audio?.codec.startsWith('pcm_') ? '.mov' : '.mp4');

/**
 * Saves one clip. `clip`: { start, end, fadeIn, fadeOut, title?: { png, seconds } }, in seconds from the
 * start of the video. Resolves to { copied, encodedSeconds }: `copied` is false if every frame had to be encoded.
 */
async function splitClip(info, clip, out, { signal, onProgress = () => {} } = {}) {
  const length = clip.end - clip.start;
  if (!(length > 0)) throw new Error('empty clip');
  clip = { ...clip, fadeIn: Math.min(clip.fadeIn || 0, length / 2), fadeOut: Math.min(clip.fadeOut || 0, length / 2) };
  const dir = await fs.mkdtemp(path.join(path.dirname(out), '.video-splitter-'));
  const part = path.join(dir, `out${path.extname(out)}`), opt = { signal };
  try {
    const v = info.video, { S, E, copy } = await planVideo(info, clip, opt);
    const frames = clip.title ? Math.max(1, Math.round(clip.title.seconds * v.fps)) : 0;
    const titleSec = frames / v.fps, shift = OFFSET + Math.round(titleSec * HZ);
    const delay = copy ? Math.round((copy.delay * v.tb.num * HZ) / v.tb.den) : 0;
    const plan = { S, E, clip, shift, delay, titleSec }, files = [], next = () => { const f = path.join(dir, `v${files.length}.ts`); files.push(f); return f; };
    const timed = (from, share, seconds) => ({ signal, onTime: (t) => onProgress(from + share * Math.min(1, Math.max(0, (t - OFFSET / HZ - titleSec) / seconds))) });
    onProgress(0.02);
    if (frames) await writeTitle(info, clip.title, frames, delay, next(), opt);
    onProgress(0.05);
    if (copy) {
      if (copy.from > S) await writeEncoded(info, S, copy.from, plan, next(), opt);
      onProgress(0.15);
      await writeCopied(info, copy, plan, next(), timed(0.15, 0.4, length));
      if (E > copy.to) await writeEncoded(info, copy.to, E, plan, next(), opt);
    } else await writeEncoded(info, S, E, plan, next(), timed(0.05, 0.6, length));
    onProgress(0.65);
    const audio = info.audio && ((info.audio.codec === 'aac' && info.audio.profile === 'LC' && await writeAac(info, plan, dir, opt)) || await writeOtherAudio(info, plan, dir, opt));
    onProgress(0.75);
    const hevc = encoder(info).codec === 'hevc';
    await ffmpeg(['-copyts', ...(v.rotation ? ['-display_rotation:v', String(v.rotation)] : []), '-i', `concat:${files.join('|')}`, ...(audio ? ['-i', audio.input] : []), '-i', info.file,
      '-map', '0:v:0', ...(audio ? ['-map', '1:a:0'] : []), '-map_metadata', audio ? '2' : '1', '-map_chapters', '-1', '-c', 'copy', ...(hevc ? ['-tag:v', 'hvc1'] : []),
      '-video_track_timescale', String(HZ), '-output_ts_offset', String(-OFFSET / HZ), part], timed(0.75, 0.25, length));
    await fs.rename(part, out);
    onProgress(1);
    const encoded = copy ? sec(copy.from - S + (E - copy.to), v.tb) : sec(E - S, v.tb);
    return { copied: !!copy, encodedSeconds: encoded + titleSec, audioCopied: !audio || audio.copied };
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

module.exports = { splitClip, planVideo, extension };

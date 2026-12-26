'use strict';
const { ffmpeg } = require('./ffmpeg');

const COUNT = 16, PEAKS = 500;

/** One small picture per timeline slot, a few at a time. Slots that cannot be read stay empty. */
async function thumbnails(info, onThumb, opt) {
  const { displayWidth: w, displayHeight: h } = info.video, queue = Array.from({ length: COUNT }, (_, i) => i);
  // Middle slots first would look odd; simply left to right.
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let i = queue.shift(); i != null; i = queue.shift()) {
      try {
        const jpg = await ffmpeg(['-loglevel', 'error', '-ss', (((i + 0.5) / COUNT) * info.duration).toFixed(3), '-i', info.file, '-map', `0:${info.video.index}`, '-frames:v', '1',
          '-vf', `scale=${w >= h ? '240:-2' : '-2:240'}`, '-f', 'mjpeg', '-q:v', '5', '-pix_fmt', 'yuvj420p', '-'], { ...opt, binary: true });
        if (jpg.length) onThumb(i, `data:image/jpeg;base64,${jpg.toString('base64')}`);
      } catch (e) { if (e.name === 'CancelledError') throw e; }
    }
  }));
}

/** Loudness over the whole video as PEAKS values from 0 to 1. */
async function waveform(info, opt) {
  if (!info.audio) return Array(PEAKS).fill(0);
  const rate = 1000, buf = await ffmpeg(['-loglevel', 'error', '-vn', '-i', info.file, '-map', `0:${info.audio.index}`, '-ac', '1', '-af', `aresample=${rate}`, '-f', 's16le', '-'], { ...opt, binary: true });
  const total = Math.max(1, Math.round(info.duration * rate)), peaks = Array(PEAKS).fill(0);
  for (let i = 0; i < buf.length >> 1; i++) { const k = Math.min(PEAKS - 1, Math.floor((i / total) * PEAKS)); peaks[k] = Math.max(peaks[k], Math.abs(buf.readInt16LE(i * 2))); }
  const top = Math.max(1, ...peaks);
  return peaks.map((p) => +(p / top).toFixed(3));
}

/** A small copy for playback when the app cannot play the original format. */
async function previewCopy(info, out, onProgress, opt) {
  const { displayWidth: w, displayHeight: h } = info.video;
  await ffmpeg(['-i', info.file, '-map', `0:${info.video.index}`, ...(info.audio ? ['-map', `0:${info.audio.index}`] : []),
    '-vf', `scale=${w >= h ? "-2:'min(540,ih)'" : "'min(540,iw)':-2"},format=yuv420p`, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '26', '-g', '30',
    '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-movflags', '+faststart', out], { ...opt, onTime: (t) => onProgress(Math.min(1, t / info.duration)) });
}

module.exports = { thumbnails, waveform, previewCopy };

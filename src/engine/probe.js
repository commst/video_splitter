'use strict';
const fs = require('node:fs/promises');
const { ffmpeg, ffprobe } = require('./ffmpeg');

const ratio = (s) => { const [a, b] = String(s ?? '0/1').split('/').map(Number); return b ? a / b : 0; };
const fraction = (s) => { const [a, b] = String(s ?? '0/1').split('/').map(Number); return { num: a, den: b || 1 }; };

/** Reads the facts about a file that the player and the splitter need. */
async function probe(file, opt) {
  const [text, stat] = await Promise.all([
    ffprobe(['-show_streams', '-show_format', '-of', 'json', file], opt),
    fs.stat(file),
  ]);
  const info = JSON.parse(text);
  const v = info.streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  if (!v) throw new Error('no video stream');
  const a = info.streams.find((s) => s.codec_type === 'audio' && s.codec_name && s.codec_name !== 'unknown' && +s.channels > 0);
  const side = v.side_data_list ?? [];
  const rotation = ((Math.round(+(side.find((s) => s.rotation != null)?.rotation ?? 0)) % 360) + 360) % 360;
  const turned = rotation === 90 || rotation === 270;
  const start = +(info.format.start_time ?? 0) || 0;
  return {
    file, size: stat.size, start,
    duration: +(info.format.duration ?? v.duration ?? 0),
    format: info.format.format_name,
    video: {
      index: v.index, codec: v.codec_name, tag: v.codec_tag_string, profile: v.profile, level: v.level,
      width: v.width, height: v.height,
      displayWidth: turned ? v.height : v.width, displayHeight: turned ? v.width : v.height,
      rotation, pixFmt: v.pix_fmt, sar: v.sample_aspect_ratio && v.sample_aspect_ratio !== '0:1' ? v.sample_aspect_ratio : '1:1',
      fieldOrder: v.field_order ?? 'progressive', bitRate: +v.bit_rate || 0,
      fps: ratio(v.avg_frame_rate) || ratio(v.r_frame_rate) || 30, rate: fraction(v.r_frame_rate), avgRate: fraction(v.avg_frame_rate),
      tb: fraction(v.time_base),
      color: { range: v.color_range, space: v.color_space, transfer: v.color_transfer, primaries: v.color_primaries },
    },
    audio: a && {
      index: a.index, codec: a.codec_name, profile: a.profile, rate: +a.sample_rate, channels: +a.channels,
      layout: a.channel_layout, bitRate: +a.bit_rate || 0, tb: fraction(a.time_base), sampleFmt: a.sample_fmt, bits: +a.bits_per_raw_sample || +a.bits_per_sample || 16,
    },
  };
}

/** Packets of one stream between two times (seconds on the file's own clock), in decode order. */
async function packets(info, stream, from, to, opt) {
  const text = await ffprobe(['-select_streams', String(stream.index), '-show_entries', 'packet=pts,dts,flags', '-of', 'csv=p=0',
    '-read_intervals', `${Math.max(info.start, from).toFixed(6)}%${to.toFixed(6)}`, info.file], opt);
  const list = [];
  for (const line of text.split('\n')) {
    const [pts, dts, flags] = line.trim().split(',');
    if (!flags || pts === 'N/A') continue;
    list.push({ pts: +pts, dts: dts === 'N/A' ? +pts : +dts, key: flags.startsWith('K') });
  }
  return list;
}

const IDR_UNITS = { h264: '5', hevc: '19|20' };

/**
 * Timestamps of the frames where decoding can start with no memory of what came before (IDR).
 * The container's keyframe flag is not enough: many camcorders also flag open-GOP frames.
 */
async function cleanStarts(info, from, to, opt) {
  const { codec, index, tb } = info.video;
  const annexb = codec === 'h264' ? 'h264_mp4toannexb' : 'hevc_mp4toannexb';
  const text = await ffmpeg(['-loglevel', 'error', '-copyts', '-ss', Math.max(0, from - info.start).toFixed(6), '-i', info.file,
    '-to', to.toFixed(6), '-map', `0:${index}`, '-c', 'copy', '-bsf:v', `${annexb},filter_units=pass_types=${IDR_UNITS[codec]}`,
    '-copytb', '1', '-enc_time_base', '-1', '-f', 'framecrc', '-'], opt);
  const m = /#tb 0: (\d+)\/(\d+)/.exec(text);
  const scale = m ? (+m[1] / +m[2]) / (tb.num / tb.den) : 1;
  return new Set(text.split('\n').filter((l) => /^\d/.test(l)).map((l) => Math.round(+l.split(',')[2] * scale)));
}

module.exports = { probe, packets, cleanStarts };

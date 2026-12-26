import { Logic, mount } from './runtime.js';

const { api } = window;
let D = 1; // length of the open video in seconds
const two = (n) => String(n).padStart(2, '0');
const fmt = (s) => { const x = Math.round(s * 10); return two(Math.floor(x / 600)) + ':' + two(Math.floor(x / 10) % 60) + '.' + (x % 10); };
const mmss = (s) => { s = Math.round(s); return Math.floor(s / 60) + ':' + two(s % 60); };
const dur = (s) => { s = Math.round(s); return (s >= 60 ? Math.floor(s / 60) + '분 ' : '') + (s % 60) + '초'; };
const pc = (s) => (s / D * 100) + '%';
const mix = (list, p) => { const i = Math.min(list.length - 2, Math.floor(p * (list.length - 1))), f = p * (list.length - 1) - i; return 'rgb(' + list[i].map((a, k) => Math.round(a + (list[i + 1][k] - a) * f)).join(',') + ')'; };
const look = (p) => { return { cur: mix([[128, 34, 44], [38, 70, 112], [128, 66, 34]], p), cur2: mix([[70, 16, 26], [18, 34, 62], [70, 32, 18]], p), beam: mix([[255, 226, 178], [204, 226, 255], [255, 206, 132]], p), floor: mix([[150, 92, 54], [92, 84, 92], [160, 88, 42]], p) }; };
const fontCss = (id) => FONTS[id] ?? `'${id.replace(/['\\]/g, '')}', 'Malgun Gothic', sans-serif`;
const BUNDLED = [['myeongjo', '나눔명조'], ['batang', '고운바탕'], ['gothic', '고딕 A1'], ['black', '검은고딕'], ['pen', '나눔손글씨 펜']].map(([id, name]) => ({ id, name }));
const baseName = (p) => p.split(/[\\/]/).pop();
const gigabytes = (b) => b >= 1e9 ? (b / 1e9).toFixed(1) + 'GB' : Math.max(1, Math.round(b / 1e6)) + 'MB';
const FONTS = { myeongjo: "'Nanum Myeongjo', Batang, serif", batang: "'Gowun Batang', Batang, serif", gothic: "'Gothic A1', 'Malgun Gothic', sans-serif", black: "'Black Han Sans', 'Malgun Gothic', sans-serif", pen: "'Nanum Pen Script', cursive" };
const HUES = [['#ffb48c', '#5c3a2b'], ['#93cbff', '#2c4a66'], ['#ff9fc4', '#5e3049'], ['#93dcc8', '#2a5247'], ['#f2d98a', '#574a24']];
const hueOf = (id) => HUES[(id - 1) % HUES.length];
const COLORS = [['흰색', '#ffffff'], ['연한 회색', '#b9bcc2'], ['금색', '#e8c77a'], ['하늘색', '#9cc7f0']];
const line = (text, size, y, color, font) => ({ text, size, y, x: 50, align: 'center', color: color ?? '#ffffff', font: font ?? 'myeongjo' });
const titleOf = (a, b, c) => [line(a, 84, 40), line(b, 42, 55, '#e8c77a'), line(c, 28, 65, '#b9bcc2')];
const drawn = Array.from({ length: 16 }, (_, i) => look((i + 0.5) / 16));
const wavePath = (peaks) => { let a = 'M0 20', b = ''; peaks.forEach((h, i) => { const x = (i / (peaks.length - 1) * 1000).toFixed(1), y = 1 + 18 * h; a += 'L' + x + ' ' + (20 - y).toFixed(1); b = 'L' + x + ' ' + (20 + y).toFixed(1) + b; }); return a + b + 'Z'; };
/** Title sizes are given for a 1280-wide landscape picture, or a 720-wide portrait one. */
const titleUnit = (w, h) => (w >= h ? 1280 : 720);

/** Draws the title card at the video's own size, laid out exactly like the preview. Returns PNG bytes. */
async function drawTitle(lines, w, h) {
  const canvas = document.createElement('canvas'), g = canvas.getContext('2d'), scale = w / titleUnit(w, h);
  canvas.width = w; canvas.height = h;
  g.fillStyle = '#000000'; g.fillRect(0, 0, w, h);
  for (const x of lines) {
    const px = x.size * scale, font = `400 ${px}px ${fontCss(x.font)}`, rows = x.text.split('\n'), row = px * 1.3;
    await document.fonts.load(font, x.text || ' ').catch(() => {});
    g.font = font; g.fillStyle = x.color; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    const sizes = rows.map((r) => g.measureText(r)), box = Math.max(...sizes.map((m) => m.width)), pad = w * 0.008;
    const left = w * x.x / 100 + { left: pad, center: -box / 2, right: -box - pad }[x.align], top = h * x.y / 100 - row * rows.length / 2;
    rows.forEach((r, i) => {
      const m = sizes[i], up = m.fontBoundingBoxAscent, down = m.fontBoundingBoxDescent;
      g.fillText(r, left + { left: 0, center: (box - m.width) / 2, right: box - m.width }[x.align], top + row * i + (row - up - down) / 2 + up);
    });
  }
  return new Uint8Array(await (await new Promise((ok) => canvas.toBlob(ok, 'image/png'))).arrayBuffer());
}

class App extends Logic {
  constructor(props) {
    super(props);
    this.state = { screen: 'start', dlg: false, t: 0, playing: false, until: null, zoom: 1, sel: null, pending: null, past: [], toast: '', prog: null, folder: '', next: 1,
      ed: null, item: 0, tp: null, guideX: false, clips: [], info: null, src: '', preparing: '', thumbs: [], wave: '', fonts: BUNDLED, problem: '', note: '' };
    this.video = null; this.videoRef = (el) => { this.video = el; this.watch(el); };
    this.stage = null; this.drag = null; this.stageRef = (el) => { this.stage = el; };
    this.lane = null; this.scroller = null; this.grab = null;
    this.laneRef = (el) => { this.lane = el; }; this.scrollRef = (el) => { this.scroller = el; };
  }
  componentDidMount() {
    const frame = (now) => { this.tick(Math.min(0.25, (now - (this.last ?? now)) / 1000)); this.last = now; requestAnimationFrame(frame); };
    requestAnimationFrame(frame);
    addEventListener('keydown', (e) => this.shortcut(e));
    addEventListener('dragover', (e) => e.preventDefault());
    addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f && this.state.prog == null) this.open(api.pathOf(f)); });
    api.onEvent((name, data) => this.receive(name, data));
    api.initialFile().then((f) => f && this.open(f));
  }
  /** State decides; this makes the video element, the zoomed timeline and the saved work follow it. */
  componentDidUpdate(_, old) {
    const s = this.state, v = this.video;
    if (old.zoom !== s.zoom && this.scroller && this.lane) this.scroller.scrollLeft = s.t / D * this.lane.offsetWidth - this.scroller.clientWidth / 2;
    if (v && s.info && !s.preparing) {
      const run = s.playing && s.tp == null;
      const steady = this.following || (run && !v.paused && Math.abs(v.currentTime - s.t) < 0.3);
      if (!steady) this.seekTo(s.t);
      if (run && v.paused) v.play().catch(() => {}); else if (!run && !v.paused) v.pause();
      v.volume = 1 - this.blackAt(s.t);
    }
    if (s.info && (old.clips !== s.clips || old.next !== s.next) && old.info === s.info) {
      clearTimeout(this.keep);
      this.keep = setTimeout(() => localStorage.setItem('work:' + s.info.file, JSON.stringify({ size: s.info.size, clips: this.state.clips, next: this.state.next })), 400);
    }
  }
  /** One seek at a time: while the decoder is busy only the newest target is kept. */
  seekTo(t) {
    const v = this.video;
    if (Math.abs((this.target ?? v.currentTime) - t) < 0.004) return;
    if (v.seeking) { this.target = t; return; }
    this.target = undefined; v.currentTime = t;
  }
  watch(v) {
    if (!v) return;
    v.addEventListener('seeked', () => { if (this.target != null) { const t = this.target; this.target = undefined; v.currentTime = t; } });
    v.addEventListener('error', () => this.needPreview());
    v.addEventListener('loadedmetadata', () => { if (!v.videoWidth) this.needPreview(); });
  }
  needPreview() {
    const s = this.state;
    if (!s.info || s.preparing) return;
    if (s.src !== s.info.url) return this.say('이 동영상은 재생할 수 없습니다.');
    this.setState({ preparing: '0%', playing: false });
    api.preview(s.info.file).then((url) => { if (this.state.info === s.info) this.setState({ src: url, preparing: '' }); }, () => { if (this.state.info === s.info) { this.setState({ preparing: '' }); this.say('미리보기를 만들지 못했습니다.'); } });
  }
  receive(name, data) {
    const s = this.state;
    if (name === 'save') this.setState({ prog: Math.min(data.index + data.progress, data.index + 0.999) });
    else if (!s.info || data.file !== s.info.file) return;
    else if (name === 'thumb') this.setState({ thumbs: s.thumbs.map((x, i) => (i === data.index ? data.url : x)) });
    else if (name === 'wave') this.setState({ wave: wavePath(data.peaks) });
    else if (name === 'preview' && s.preparing) this.setState({ preparing: Math.round(data.progress * 100) + '%' });
  }
  async open(file) {
    if (this.opening) return;
    this.opening = true;
    try {
      const info = await api.open(file);
      let work = null;
      try { work = JSON.parse(localStorage.getItem('work:' + info.file)); } catch { /* unreadable: start afresh */ }
      if (work?.size !== info.size) work = null;
      D = info.duration; this.target = undefined;
      this.setState({ screen: 'edit', info, src: info.url, folder: info.folder, preparing: '', thumbs: Array(16).fill(''), wave: '', t: 0, playing: false, until: null, tp: null, ed: null, pending: null, past: [], zoom: 1, dlg: false, prog: null,
        clips: work?.clips ?? [], next: work?.next ?? 1, sel: work?.clips[0]?.id ?? null });
      if (work?.clips.length) this.say('지난번에 나눈 구간을 불러왔습니다.');
    } catch { this.say('이 파일은 열 수 없습니다. 동영상 파일인지 확인해 주세요.'); } finally { this.opening = false; }
  }
  async choose() { const f = await api.chooseFile(); if (f) this.open(f); }
  async loadFonts() {
    if (this.asked) return;
    this.asked = true;
    try { const names = [...new Set((await queryLocalFonts()).map((f) => f.family))].sort((a, b) => a.localeCompare(b, 'ko')); this.setState({ fonts: [...BUNDLED, ...names.map((n) => ({ id: n, name: n }))] }); } catch { /* bundled fonts remain */ }
  }
  shortcut(e) {
    const s = this.state, box = e.target.closest?.('input:not([type=checkbox]):not([type=range]), textarea, select');
    if (e.ctrlKey && e.key.toLowerCase() === 'o' && s.prog == null) { e.preventDefault(); return this.choose(); }
    if (box || s.screen !== 'edit' || s.dlg || s.preparing) return;
    const v = this.vals, k = e.key.toLowerCase();
    if (e.ctrlKey) { if (k === 'z' && !v.noUndo) { e.preventDefault(); v.undo(); } return; }
    const act = { ' ': v.toggle, i: v.markIn, o: () => !v.noPending && v.markOut(), arrowleft: v.b5, arrowright: v.f5, ',': v.bf, '.': v.ff }[k] ?? { KeyI: v.markIn, KeyO: () => !v.noPending && v.markOut() }[e.code];
    if (!act || (k.startsWith('arrow') && e.target.closest?.('[aria-label$="옮기기"]'))) return;
    e.preventDefault(); act();
  }
  tick(dt) {
    const s = this.state, v = this.video;
    if (!s.playing) return;
    if (s.tp != null) { const c = s.clips.find((x) => x.s === s.t), n = s.tp + dt; return this.setState({ tp: c && n < c.sec ? n : null }); }
    if (!v || v.seeking || v.paused || this.target != null) return;
    const end = s.until ?? D, t = Math.min(end, v.currentTime), more = t < end - 0.001 && !v.ended;
    this.following = more; // the video leads while it runs
    this.setState({ t, playing: more, until: more ? s.until : null });
    this.following = false;
  }
  blackAt(t) {
    for (const c of this.state.clips) if (t >= c.s && t <= c.e) {
      if (c.fi && t - c.s < c.len) return 1 - (t - c.s) / c.len;
      if (c.fo && c.e - t < c.len) return 1 - (c.e - t) / c.len;
    }
    return 0;
  }
  async save() {
    const s = this.state, on = s.clips.filter((c) => c.on), files = on.map((c) => ({ folder: (c.dir ?? s.folder).trim(), name: c.name.trim() }));
    const issue = await api.checkTargets(s.info.file, files);
    if (issue) return this.setState({ problem: issue });
    this.setState({ prog: 0, problem: '', note: '' });
    const { displayWidth: w, displayHeight: h } = s.info.video;
    try {
      const jobs = await Promise.all(on.map(async (c, i) => ({ ...files[i], start: c.s, end: c.e, fadeIn: c.fi ? c.len : 0, fadeOut: c.fo ? c.len : 0, title: c.ti ? { png: await drawTitle(c.lines, w, h), seconds: c.sec } : null })));
      const result = await api.save(s.info.file, jobs);
      const whole = result.filter((r) => !r.copied).length;
      this.setState({ prog: on.length, note: whole ? whole + '개 구간은 원본을 그대로 이어 붙일 수 없는 형식이라 전체를 고화질로 새로 인코딩했습니다.' : '제목 화면과 페이드를 뺀 나머지는 원본 화질 그대로입니다.' });
    } catch (e) {
      if (/cancelled/.test(e.message)) { this.setState({ prog: null, problem: '' }); this.say('저장을 취소했습니다. 이미 끝난 파일은 남아 있습니다.'); }
      else this.setState({ prog: null, problem: /ENOSPC|No space/i.test(e.message) ? '디스크 공간이 부족해 저장하지 못했습니다. 다른 위치를 골라 주세요.' : '저장하지 못했습니다. 저장 위치를 바꿔 다시 시도해 주세요. (' + e.message.split('\n').pop().slice(0, 160) + ')' });
    }
  }
  say(toast) { this.setState({ toast }); clearTimeout(this.tt); this.tt = setTimeout(() => this.setState({ toast: '' }), 3500); }
  go(t) { this.setState({ t: Math.max(0, Math.min(D, t)), until: null, tp: null, ed: null }); }
  commit(clips, more) { this.setState((s) => ({ past: [...s.past.slice(-29), s.clips], clips, ...more })); }
  patch(id, o, quiet) { const f = (cs) => cs.map((c) => (c.id === id ? { ...c, ...o } : c)); quiet ? this.setState((s) => ({ clips: f(s.clips) })) : this.commit(f(this.state.clips)); }
  bound(id, side, t) {
    const cs = this.state.clips, c = cs.find((x) => x.id === id);
    if (side === 's') return { s: Math.max(0, ...cs.filter((x) => x.e <= c.s).map((x) => x.e), Math.min(c.e - 1, t)) };
    return { e: Math.min(D, ...cs.filter((x) => x.s >= c.e).map((x) => x.s), Math.max(c.s + 1, t)) };
  }
  markOut() {
    const s = this.state, a = s.pending, b = s.t;
    if (b - a < 1) return this.say('종료 지점은 시작 지점보다 1초 이상 뒤에 표시해 주세요.');
    if (s.clips.some((c) => a < c.e && b > c.s)) return this.say('다른 구간과 겹칩니다. 겹치지 않는 곳에 표시해 주세요.');
    this.commit([...s.clips, { id: s.next, name: '구간 ' + s.next, s: a, e: b, fi: true, fo: true, len: 1, on: true, dir: null, ti: false, sec: 5, lines: titleOf('제목', '작곡자', '곡 정보') }].sort((x, y) => x.s - y.s), { pending: null, ed: null, sel: s.next, next: s.next + 1 });
  }
  playClip(c) { this.setState({ t: c.s, playing: true, until: c.e, tp: c.ti ? 0 : null, sel: c.id }); }
  setLine(id, i, o, quiet) { const c = this.state.clips.find((x) => x.id === id); this.patch(id, { lines: c.lines.map((x, k) => (k === i ? { ...x, ...o } : x)) }, quiet); }
  place(c, col, row) {
    const { displayWidth: w, displayHeight: h } = this.state.info.video, half = (x) => x.size * 1.3 * x.text.split('\n').length / 2 / (titleUnit(w, h) * h / w) * 100, a = Math.min(...c.lines.map((x) => x.y - half(x))), b = Math.max(...c.lines.map((x) => x.y + half(x)));
    const d = row === 0 ? 8 - a : row === 2 ? 92 - b : 50 - (a + b) / 2;
    this.patch(c.id, { lines: c.lines.map((x) => ({ ...x, y: x.y + d, x: [7, 50, 93][col], align: ['left', 'center', 'right'][col] })) });
  }
  renderVals() {
    const s = this.state, cur = s.screen, dlg = s.dlg, t = s.t, V = s.info?.video, W = V?.displayWidth ?? 16, H = V?.displayHeight ?? 9, unit = titleUnit(W, H), fps = V?.fps ?? 30;
    const v = { black: this.blackAt(t) }, inside = s.clips.find((c) => t >= c.s && t <= c.e);
    const fadeNow = !v.black || !inside || s.preparing || s.tp != null || (s.ed != null && !s.playing) ? '' : inside.fi && t - inside.s < inside.len ? '페이드 인' : '페이드 아웃';
    const ec = s.ed != null ? s.clips.find((c) => c.id === s.ed) : null, tc = s.tp != null ? s.clips.find((c) => c.s === t) : ec && !s.playing ? ec : null;
    const item = Math.min(s.item, ec ? ec.lines.length - 1 : 0), live = ec && !s.playing && tc === ec;
    const title = tc ? tc.lines.map((x, i) => ({ ...x, font: fontCss(x.font), left: x.x + '%', top: x.y + '%', fs: x.size / unit * 100 + 'cqw', shift: { left: '0%', center: '-50%', right: '-100%' }[x.align], ring: live && i === item ? '#c9b8ff' : 'transparent', aria: x.text + ' 위치 옮기기',
      grab: (e) => { if (!live) return; e.currentTarget.setPointerCapture(e.pointerId); this.drag = { i, px: e.clientX, py: e.clientY, x: x.x, y: x.y }; this.setState((o) => ({ item: i, past: [...o.past.slice(-29), o.clips] })); },
      move: (e) => { const g = this.drag; if (!g || !this.stage) return; const r = this.stage.getBoundingClientRect(); let nx = Math.max(2, Math.min(98, g.x + (e.clientX - g.px) / r.width * 100)); const ny = Math.max(4, Math.min(96, g.y + (e.clientY - g.py) / r.height * 100)), snap = x.align === 'center' && Math.abs(nx - 50) < 1.5; if (snap) nx = 50; this.setLine(tc.id, g.i, { x: nx, y: ny }, true); this.setState({ guideX: snap }); },
      release: () => { this.drag = null; this.setState({ guideX: false }); },
      key: (e) => { const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (live && d) { e.preventDefault(); this.setState({ item: i }); this.setLine(tc.id, i, { x: Math.max(2, Math.min(98, x.x + d[0])), y: Math.max(4, Math.min(96, x.y + d[1])) }); } } })) : null;
    const cl = ec && ec.lines[item], set = (o, q) => this.setLine(ec.id, item, o, q);
    const ed = ec ? { clip: ec.name, sec: String(ec.sec), setSec: (e) => this.patch(ec.id, { sec: +e.target.value }), back: () => this.setState({ ed: null, tp: null, playing: false }), play: () => this.playClip(ec),
      items: ec.lines.map((x, i) => ({ sel: i === item, label: x.text.replace(/\n/g, ' ') || '(빈 글자)', text: x.text, other: i !== item, setText: (e) => this.setLine(ec.id, i, { text: e.target.value }, true), pick: () => this.setState({ item: i }) })),
      add: () => { this.patch(ec.id, { lines: [...ec.lines, { ...line('새 글자', 36, Math.min(92, Math.max(40, ...ec.lines.map((x) => x.y)) + 11)), ...(cl ? { x: cl.x, align: cl.align, font: cl.font } : {}) }] }); this.setState({ item: ec.lines.length }); },
      all: () => { this.commit(s.clips.map((c) => (c.ti && c.id !== ec.id ? { ...c, sec: ec.sec, lines: c.lines.map((x, i) => (ec.lines[i] ? { ...ec.lines[i], text: x.text } : x)) } : c))); this.say('제목 화면을 켠 다른 구간에 같은 모양을 적용했습니다. 글자 내용은 그대로입니다.'); },
      spots: ['위', '가운데', '아래'].flatMap((a, row) => ['왼쪽', '가운데', '오른쪽'].map((b, col) => { const on = ec.lines.length && ec.lines.every((x) => x.align === ['left', 'center', 'right'][col]) && Math.min(2, Math.floor(ec.lines.reduce((q, x) => q + x.y, 0) / ec.lines.length / 33.4)) === row; return { name: a + ' ' + b, bg: on ? '#c9b8ff' : '#453d4e', pick: () => ec.lines.length && this.place(ec, col, row) }; })) } : null;
    const it = cl ? { ...cl, setFont: (e) => set({ font: e.target.value }), setSize: (e) => set({ size: +e.target.value }, true), setColor: (e) => set({ color: e.target.value }, true),
      colors: COLORS.map(([name, hex]) => ({ name, hex, on: cl.color === hex, ring: cl.color === hex ? '#c9b8ff' : 'transparent', pick: () => set({ color: hex }) })), del: () => { this.patch(ec.id, { lines: ec.lines.filter((_, k) => k !== item) }); this.setState({ item: 0 }); } } : null;
    const pending = s.pending != null, on = s.clips.filter((c) => c.on), names = on.map((c) => (c.dir ?? s.folder) + '\\' + c.name.trim().toLowerCase());
    const bad = (c) => c.on && (!c.name.trim() || /[\\/:*?"<>|]/.test(c.name) || names.filter((n) => n === (c.dir ?? s.folder) + '\\' + c.name.trim().toLowerCase()).length > 1);
    const anyBad = s.clips.some(bad), done = s.prog != null && s.prog >= on.length, busy = s.prog != null;
    const step = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600].find((x) => D / s.zoom / x <= 8) ?? 7200;
    const key = (id, side) => (e) => { const d = e.key === 'ArrowLeft' ? -0.1 : e.key === 'ArrowRight' ? 0.1 : 0; if (d) { e.preventDefault(); const c = s.clips.find((x) => x.id === id); this.patch(id, this.bound(id, side, c[side] + d)); } };
    const grab = (id, side) => (e) => { e.currentTarget.setPointerCapture(e.pointerId); this.grab = { id, side }; this.setState((o) => ({ past: [...o.past.slice(-29), o.clips], sel: id, playing: false, ed: null, tp: null })); };
    const move = (e) => { if (!this.grab || !this.lane) return; const r = this.lane.getBoundingClientRect(), p = this.bound(this.grab.id, this.grab.side, Math.max(0, Math.min(D, (e.clientX - r.left) / r.width * D))); this.patch(this.grab.id, p, true); this.setState({ t: p.s ?? p.e }); };
    const clips = s.clips.map((c, i) => { const sel = c.id === s.sel; return { ...c, n: i + 1, sel, len: String(c.len), x: pc(c.s), w: pc(c.e - c.s), fw: c.len / (c.e - c.s) * 100 + '%', range: fmt(c.s) + ' ~ ' + fmt(c.e), dur: dur(c.e - c.s + (c.ti ? c.sec : 0)), tnote: c.ti ? ', 제목 ' + c.sec + '초' : '',
      tti: () => { this.loadFonts(); this.patch(c.id, { ti: !c.ti }); if (!c.ti) this.setState({ ed: c.id, item: 0, playing: false, tp: null }); }, edit: () => { this.loadFonts(); this.setState({ ed: c.id, item: 0, playing: false, tp: null }); },
      bg: sel ? '#322c39' : 'transparent', hue: hueOf(c.id)[0], laneBg: hueOf(c.id)[sel ? 0 : 1], laneInk: sel ? '#1f1636' : '#f5f1f7', edge: sel ? '#f5f1f7' : 'transparent', grip: sel ? '#1f1636' : hueOf(c.id)[0],
      pick: () => this.setState({ sel: c.id, item: 0, ed: s.ed != null && c.ti ? c.id : null }), rename: (e) => this.patch(c.id, { name: e.target.value }, true),
      setS: () => (t < c.e - 1 ? this.patch(c.id, this.bound(c.id, 's', t)) : this.say('시작 지점은 종료 지점보다 앞에 있어야 합니다.')),
      setE: () => (t > c.s + 1 ? this.patch(c.id, this.bound(c.id, 'e', t)) : this.say('종료 지점은 시작 지점보다 뒤에 있어야 합니다.')),
      tfi: () => this.patch(c.id, { fi: !c.fi }), tfo: () => this.patch(c.id, { fo: !c.fo }), setLen: (e) => this.patch(c.id, { len: +e.target.value }),
      play: () => this.playClip(c), del: () => this.commit(s.clips.filter((x) => x.id !== c.id)),
      fadeAll: () => { this.commit(s.clips.map((x) => ({ ...x, fi: c.fi, fo: c.fo, len: c.len }))); this.say('모든 구간에 같은 페이드를 적용했습니다.'); },
      grabS: grab(c.id, 's'), grabE: grab(c.id, 'e'), move, drop: () => { this.grab = null; }, keyS: key(c.id, 's'), keyE: key(c.id, 'e') }; });
    const rows = s.clips.map((c) => { const k = on.indexOf(c), p = busy && k >= 0 ? Math.max(0, Math.min(1, s.prog - k)) : 0, size = (c.e - c.s) / D * (s.info?.size ?? 0); return { name: c.name, on: c.on, thumb: s.thumbs[Math.min(15, Math.floor((c.s + c.e) / 2 / D * 16))] ?? '', dur: dur(c.e - c.s + (c.ti ? c.sec : 0)), size: '약 ' + gigabytes(size), hue: hueOf(c.id)[0], border: bad(c) ? '#ff7a6b' : '#766c80', checkLabel: c.name + ' 저장하기',
      toggle: () => this.patch(c.id, { on: !c.on }, true), rename: (e) => this.patch(c.id, { name: e.target.value }, true), hasDir: c.dir != null, dir: c.dir ?? '', setDir: (e) => this.patch(c.id, { dir: e.target.value }, true),
      own: () => this.patch(c.id, { dir: c.dir == null ? s.folder : null }, true), ownLabel: c.dir == null ? '다른 위치에 저장' : '공통 위치로', pct: p * 100 + '%', status: !c.on ? '저장 안 함' : p >= 1 ? '저장됨' : p > 0 ? '저장 중 ' + Math.round(p * 100) + '%' : '대기 중' }; });
    return this.vals = { v, title, src: s.src, videoRef: this.videoRef, preparing: s.preparing, aspect: W / H, fonts: s.fonts, ext: s.info?.ext ?? '.mp4', total1: D, fileName: s.info ? baseName(s.info.file) : '', fileInfo: s.info ? dur(D) + ' · ' + gigabytes(s.info.size) + ' · ' + W + '×' + H : '', ed, it, listing: !ec, guideX: s.guideX, stageRef: this.stageRef, total: tc ? '/ 제목 ' + tc.sec + '초' : '/ ' + fmt(D), clips, rows, thumbs: s.thumbs, wave: s.wave, dlg, fadeNow, done, busy, t, pend: pending ? { x: pc(Math.min(s.pending, t)), w: pc(Math.abs(t - s.pending)) } : null,
      isStart: cur === 'start', isEdit: cur === 'edit', count: s.clips.length, noClips: !s.clips.length, noUndo: !s.past.length, noPending: !pending, onCount: on.length,
      pieces: [[0, 3], [5, 4], [12, 4]].map(([a, n], k) => ({ grow: n, shots: drawn.slice(a, a + n), hue: HUES[k][0], rot: [-5, 2, -3][k] + 'deg', dy: [10, -8, 12][k] + 'px' })),
      goStart: () => this.choose(), loadFile: () => this.choose(),
      undo: () => this.setState((o) => ({ tp: null, clips: o.past[o.past.length - 1], past: o.past.slice(0, -1) })),
      now: tc ? fmt(s.tp ?? 0) : fmt(t), b5: () => this.go(t - 5), f5: () => this.go(t + 5), bf: () => this.go(t - 1 / fps), ff: () => this.go(t + 1 / fps), toggle: () => (live && s.tp == null ? this.playClip(ec) : this.setState({ playing: !s.playing, until: s.tp != null || ec ? s.until : null, t: t >= D ? 0 : t })), playLabel: s.playing ? '일시정지' : '재생', playIcon: s.playing ? 'M4 3h4v14H4zM12 3h4v14h-4z' : 'M5 2.5v15L17.5 10z',
      markIn: () => this.setState({ pending: t, ed: null, tp: null }), markOut: () => this.markOut(), inBg: pending ? '#38323f' : '#ff7a6b', inInk: pending ? '#f5f1f7' : '#2b0d09', outBg: pending ? '#ff7a6b' : '#38323f', outInk: pending ? '#2b0d09' : '#f5f1f7',
      hint: live ? '화면의 글자를 끌어서 위치를 옮길 수 있습니다. 재생을 누르면 제목 화면부터 이어서 보여줍니다.' : pending ? fmt(s.pending) + '부터 구간을 만드는 중입니다. 끝나는 곳에서 종료 표시를 누르세요.' : '구간의 양 끝을 끌면 시작과 종료 지점을 옮길 수 있습니다.',
      zoom: s.zoom, zoomW: s.zoom * 100 + '%', setZoom: (e) => this.setState({ zoom: +e.target.value }), seek: (e) => this.go(+e.target.value), headX: pc(t), laneRef: this.laneRef, scrollRef: this.scrollRef,
      ticks: Array.from({ length: Math.ceil(D / step) }, (_, i) => ({ x: pc(i * step), t: mmss(i * step) })).filter((k, i) => D - i * step > step / 5),
      openSave: () => this.setState({ dlg: true, problem: '', note: '', ed: null, tp: null, prog: null, playing: false }), closeSave: () => (busy && !done ? api.cancel() : this.setState({ dlg: false, prog: null })), closeLabel: done ? '닫기' : '취소', editing: !busy,
      dlgTitle: done ? on.length + '개 파일을 저장했습니다' : busy ? '저장하고 있습니다' : '파일 이름과 위치를 확인하세요',
      saveNote: anyBad ? '이름이 비었거나, 겹치거나, 쓸 수 없는 문자(\\ / : * ? " < > |)가 있습니다. 빨간 테두리 칸을 고쳐 주세요.' : s.problem || s.note || '원본 화질 그대로 저장합니다. 제목 화면과 페이드가 들어간 몇 초만 새로 인코딩합니다. 원본 파일은 바뀌지 않습니다.',
      cantSave: anyBad || !on.length, save: () => this.save(), folder: s.folder, setFolder: (e) => this.setState({ folder: e.target.value }), pickFolder: async () => { const f = await api.chooseFolder(s.folder); if (f) this.setState({ folder: f, problem: '' }); }, openFolder: () => api.openFolder(on[0]?.dir ?? s.folder), toast: s.toast };
  }
}

mount(document.querySelector('#screen'), App, document.querySelector('#app'));

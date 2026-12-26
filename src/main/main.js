'use strict';
const { app, BrowserWindow, dialog, ipcMain, Menu, session, shell } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { probe } = require('../engine/probe');
const { splitClip, extension } = require('../engine/split');
const { thumbnails, waveform, previewCopy } = require('../engine/preview');

const VIDEO_TYPES = ['mp4', 'mov', 'm4v', 'mts', 'm2ts', 'ts', 'mkv', 'avi', 'wmv', 'webm', 'mpg', 'mpeg', 'vob', 'flv', '3gp', 'mxf', 'dv'];
let window, current = null, saving = null, scratch = null;

const send = (name, data) => { if (window && !window.isDestroyed()) window.webContents.send('event', name, data); };
const handle = (name, work) => ipcMain.handle(name, async (event, ...args) => {
  try { return { ok: true, value: await work(...args) }; } catch (e) { return { ok: false, error: e.message }; }
});
const exists = (p) => fs.access(p).then(() => true, () => false);
const videoArgument = (argv) => argv.slice(1).find((a) => VIDEO_TYPES.includes(path.extname(a).slice(1).toLowerCase()));

handle('initialFile', () => { const f = videoArgument(process.argv); return f ? path.resolve(f) : null; });
handle('chooseFile', async () => {
  const r = await dialog.showOpenDialog(window, { title: '동영상 열기', properties: ['openFile'], filters: [{ name: '동영상', extensions: VIDEO_TYPES }, { name: '모든 파일', extensions: ['*'] }] });
  return r.filePaths[0] ?? null;
});
handle('chooseFolder', async (from) => {
  const r = await dialog.showOpenDialog(window, { title: '저장 위치', defaultPath: from, properties: ['openDirectory', 'createDirectory'] });
  return r.filePaths[0] ?? null;
});
handle('openFolder', (folder) => shell.openPath(folder));

handle('open', async (file) => {
  if (saving) throw new Error('busy');
  const info = await probe(file);
  if (!(info.duration > 0)) throw new Error('no duration');
  current?.stop.abort();
  const stop = new AbortController(), opt = { signal: stop.signal };
  current = { info, stop };
  // Pictures and sound shape arrive while the user is already working.
  thumbnails(info, (index, url) => send('thumb', { file, index, url }), opt)
    .then(() => waveform(info, opt)).then((peaks) => send('wave', { file, peaks })).catch(() => {});
  return { file, size: info.size, duration: info.duration, folder: path.dirname(file), url: pathToFileURL(file).href, ext: extension(info), video: info.video };
});

handle('preview', async (file) => {
  if (current?.info.file !== file) throw new Error('not open');
  const { info, stop } = current;
  scratch ??= await fs.mkdtemp(path.join(app.getPath('temp'), 'video-splitter-'));
  const out = path.join(scratch, `${Date.now()}.mp4`);
  await previewCopy(info, out, (progress) => send('preview', { file, progress }), { signal: stop.signal });
  return pathToFileURL(out).href;
});

const target = (job) => path.join(job.folder, job.name + extension(current.info));

/** Returns a message to show if the clips cannot be saved there, or null. */
handle('checkTargets', async (source, jobs) => {
  for (const job of jobs) {
    if (!path.isAbsolute(job.folder)) return '저장 위치를 전체 경로로 적어 주세요. 예: D:\\영상';
    if (!(await exists(job.folder))) return `"${job.folder}" 폴더가 없습니다. 찾아보기로 폴더를 골라 주세요.`;
    if (await exists(target(job))) return `"${path.basename(target(job))}" 파일이 이미 있습니다. 이름을 바꿔 주세요.`;
  }
  return null;
});

handle('save', async (source, jobs) => {
  if (saving || current?.info.file !== source) throw new Error('busy');
  saving = new AbortController();
  const { info } = current, results = [];
  const work = await fs.mkdtemp(path.join(app.getPath('temp'), 'video-splitter-'));
  try {
    for (const [index, job] of jobs.entries()) {
      let title = null;
      if (job.title) { title = { png: path.join(work, `${index}.png`), seconds: job.title.seconds }; await fs.writeFile(title.png, job.title.png); }
      let last = 0;
      const onProgress = (progress) => { if (Date.now() - last > 100 || progress === 1) { last = Date.now(); send('save', { index, progress }); } };
      results.push(await splitClip(info, { ...job, title }, target(job), { signal: saving.signal, onProgress }));
    }
    return results;
  } finally {
    saving = null;
    await fs.rm(work, { recursive: true, force: true });
  }
});
handle('cancel', () => saving?.abort());

function createWindow() {
  window = new BrowserWindow({
    width: 1440, height: 940, minWidth: 980, minHeight: 700, backgroundColor: '#17141a', show: false, title: 'Video Splitter',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  window.once('ready-to-show', () => window.show());
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (e) => e.preventDefault());
  window.on('close', (e) => {
    if (!saving) return;
    const answer = dialog.showMessageBoxSync(window, { type: 'warning', message: '아직 저장하고 있습니다.', detail: '지금 닫으면 저장이 끝나지 않은 파일은 만들어지지 않습니다.', buttons: ['계속 저장', '저장 취소하고 닫기'], defaultId: 0, cancelId: 0, noLink: true });
    if (answer === 0) e.preventDefault(); else saving.abort();
  });
  window.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  // Only the list of installed fonts is ever needed, for the title editor.
  session.defaultSession.setPermissionRequestHandler((_, permission, done) => done(permission === 'local-fonts'));
  session.defaultSession.setPermissionCheckHandler((_, permission) => permission === 'local-fonts');
  createWindow();
});
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => {
  current?.stop.abort();
  if (scratch) require('node:fs').rmSync(scratch, { recursive: true, force: true });
});

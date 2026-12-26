'use strict';
// Drives the real window. Set VS_APP to a packaged executable to test that instead of the source.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');
const { ffmpeg } = require('../../src/engine/ffmpeg');
const { probe } = require('../../src/engine/probe');

const root = path.join(__dirname, '..', '..');
let dir;

test.before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vs-app-'));
  const source = ['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30000/1001:d=20', '-f', 'lavfi', '-i', 'sine=440:r=48000:d=20', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-g', '15', '-shortest'];
  await ffmpeg([...source, '-c:a', 'aac', path.join(dir, 'concert.mp4')]);
  await ffmpeg([...source, '-c:a', 'ac3', path.join(dir, 'tape.mts')]);
});
test.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

async function start(t, file) {
  const args = [`--user-data-dir=${path.join(dir, 'profile')}`, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])];
  const app = await _electron.launch(process.env.VS_APP ? { executablePath: process.env.VS_APP, args: [...args, file] } : { executablePath: require('electron'), args: [...args, root, file] });
  t.after(() => app.close());
  const page = await app.firstWindow(), errors = [];
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => errors.push(e.message));
  const video = () => page.locator('video').evaluate((v) => ({ time: v.currentTime, paused: v.paused, width: v.videoWidth, error: v.error?.message ?? null }));
  const until = async (ok, what) => { for (let i = 0; i < 100; i++) { const v = await video(); if (ok(v)) return v; await page.waitForTimeout(100); } assert.fail(`${what}: ${JSON.stringify(await video())}`); };
  const seek = async (x) => {
    await page.getByLabel('재생 위치').evaluate((e, value) => { e.value = value; e.dispatchEvent(new Event('input', { bubbles: true })); }, x);
    await until((v) => Math.abs(v.time - x) < 0.05, `seek to ${x}`);
  };
  await page.locator('video').waitFor();
  return { page, errors, video, until, seek };
}

test('mark two clips, add a title, save both, and play the result', async (t) => {
  const { page, errors, until, seek } = await start(t, path.join(dir, 'concert.mp4'));
  await until((v) => v.width === 640, 'video loads');
  await seek(2.2); await page.keyboard.press('i');
  await seek(8); await page.keyboard.press('o');
  await seek(11); await page.getByRole('button', { name: '시작 표시' }).click();
  await seek(18); await page.getByRole('button', { name: '종료 표시' }).click();
  await page.getByText('앞에 제목 화면').click();
  await page.getByLabel('글자 내용').fill('월광 소나타');
  await page.getByLabel('제목 화면 길이').selectOption('3');
  await page.getByRole('button', { name: '미리보기' }).click();
  await until((v) => !v.paused && v.time > 11, 'the clip plays after its title');
  await page.keyboard.press('Space');
  await until((v) => v.paused, 'space pauses');

  await page.getByRole('button', { name: '2개 구간 저장' }).click();
  const box = page.getByRole('dialog');
  await box.getByLabel('파일 이름').nth(0).fill('첫 곡');
  await box.getByLabel('파일 이름').nth(1).fill('첫 곡');
  assert.ok(await box.getByRole('button', { name: '2개 저장' }).isDisabled(), 'duplicate names are refused');
  await box.getByLabel('파일 이름').nth(1).fill('둘째 곡');
  await box.getByRole('button', { name: '2개 저장' }).click();
  await box.getByText('2개 파일을 저장했습니다').waitFor({ timeout: 60000 });
  const [one, two] = await Promise.all(['첫 곡.mp4', '둘째 곡.mp4'].map((f) => probe(path.join(dir, f))));
  assert.ok(Math.abs(one.duration - 5.8) < 0.1, `first clip ${one.duration}`);
  assert.ok(Math.abs(two.duration - 10) < 0.1, `second clip with its title ${two.duration}`);
  await box.getByRole('button', { name: '닫기' }).click();
  await page.getByRole('button', { name: '1개 구간 저장' }).count();
  assert.deepEqual(errors, []);
});

test('a saved clip plays across its joins', async (t) => {
  const { until, page, errors, seek } = await start(t, path.join(dir, '둘째 곡.mp4'));
  await until((v) => v.width === 640, 'video loads');
  for (const at of [9.5, 3.5, 6]) await seek(at);
  await seek(2.5);
  await page.keyboard.press('Space');
  await until((v) => v.time > 5.5 || v.error, 'plays from the title into the copied part');
  await seek(8);
  await until((v) => v.paused && v.time > 9.9, 'plays from the copied part to the end');
  assert.deepEqual(errors, []);
});

test('a format the player cannot open gets a preview copy', async (t) => {
  const { until } = await start(t, path.join(dir, 'tape.mts'));
  const v = await until((x) => x.width > 0 && !x.error, 'preview plays');
  assert.equal(v.width, 640);
});

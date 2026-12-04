// A/B de una optimización que se decide al cargar (como los sombreadores):
// carga la página con y sin el interruptor (?perfoff=...), alternando, y
// compara las medianas en los mismos rellanos.
//
//   node tools/perf-ab-load.mjs <interruptor> [rellanos=1,14] [cargas=3] [url]

import { chromium } from 'playwright-core';

const flag = process.argv[2];
const spots = (process.argv[3] ?? '1,14').split(',').map((n) => Number(n) - 1);
const loads = Number(process.argv[4] ?? 3);
const url = process.argv[5] ?? 'http://localhost:5173/';
if (!flag) throw new Error('falta el interruptor');

const KEYS = ['cpu:frame', 'cpu:render', 'gpu:total', 'gpu:scene', 'gpu:shadows', 'gpu:post', 'calls', 'triangles'];
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const runs = spots.map(() => ({ on: {}, off: {} }));
const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--use-angle=gl', '--enable-gpu', '--ignore-gpu-blocklist'],
});
for (let r = 0; r < loads * 2; r++) {
  const on = r % 2 === 0;
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  page.on('console', (m) => { if (m.type() === 'warning' && m.text().includes('darkLights')) console.log(m.text()); });
  const q = on ? '?nuevo' : `?nuevo&perfoff=${flag}`;
  await page.goto(`${url}${q}`);
  await page.evaluate(() => localStorage.clear());
  await page.goto(`${url}${q}`);
  await page.waitForFunction(() => !!window.__happy, null, { timeout: 180000 });
  await page.waitForTimeout(6000);
  await page.evaluate(() => (window.__happy.params.fpsCap = 1000));
  for (const [j, i] of spots.entries()) {
    await page.evaluate((i) => window.__happy.teleport(i), i);
    await page.waitForTimeout(4000);
    await page.evaluate(() => { window.__happy.perf.on(true); window.__happy.perf.reset(); });
    await page.waitForTimeout(3500);
    const st = await page.evaluate(() => window.__happy.perf.stats());
    for (const k of KEYS) if (st[k]) (runs[j][on ? 'on' : 'off'][k] ??= []).push(st[k].avg);
  }
  await page.close();
}
for (const [j, i] of spots.entries()) {
  console.log(`rellano ${i + 1} · ${flag}: apagado → prendido (mediana de ${loads} cargas)`);
  for (const k of KEYS) {
    const a = runs[j].off[k], b = runs[j].on[k];
    if (!a || !b) continue;
    const ma = median(a), mb = median(b), d = ma ? ((mb - ma) / ma) * 100 : 0;
    const fmt = (v) => (k === 'triangles' ? `${(v / 1000).toFixed(0)}k` : v.toFixed(2));
    console.log(`  ${k.padEnd(12)} ${fmt(ma).padStart(8)} → ${fmt(mb).padStart(8)}  (${d >= 0 ? '+' : ''}${d.toFixed(0)}%)`);
  }
}
await browser.close();

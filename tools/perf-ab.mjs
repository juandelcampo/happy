// A/B de una optimización en la misma corrida (con la GPU real): en un
// rellano, alterna el interruptor varias veces y compara las medianas.
// Así el ruido de la máquina (otros programas) le toca igual a los dos.
//
//   node tools/perf-ab.mjs <interruptor> [rellanos=1,14] [vueltas=4] [url]
//
// Los interruptores están en src/debug/perfFlags.ts.

import { chromium } from 'playwright-core';

const flag = process.argv[2];
const spots = (process.argv[3] ?? '1,14').split(',').map((n) => Number(n) - 1);
const rounds = Number(process.argv[4] ?? 4);
const url = process.argv[5] ?? 'http://localhost:5173/';
if (!flag) throw new Error('falta el interruptor');

const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--use-angle=gl', '--enable-gpu', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(`${url}?nuevo`);
await page.evaluate(() => localStorage.clear());
await page.goto(`${url}?nuevo`);
await page.waitForFunction(() => !!window.__happy, null, { timeout: 180000 });
await page.waitForTimeout(6000);
await page.evaluate(() => (window.__happy.params.fpsCap = 1000));

const KEYS = ['cpu:frame', 'cpu:update', 'cpu:scene', 'cpu:render', 'gpu:total', 'gpu:scene', 'gpu:shadows', 'gpu:post', 'calls', 'triangles'];
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
for (const i of spots) {
  await page.evaluate((i) => window.__happy.teleport(i), i);
  await page.waitForTimeout(4000);
  const runs = { on: {}, off: {} };
  for (let r = 0; r < rounds * 2; r++) {
    const on = r % 2 === 0;
    await page.evaluate(([f, v]) => (window.__happy.perf.flags[f] = v), [flag, on]);
    await page.waitForTimeout(800);
    await page.evaluate(() => { window.__happy.perf.on(true); window.__happy.perf.reset(); });
    await page.waitForTimeout(3000);
    const st = await page.evaluate(() => window.__happy.perf.stats());
    for (const k of KEYS) if (st[k]) ((runs[on ? 'on' : 'off'][k] ??= []).push(st[k].avg));
  }
  await page.evaluate((f) => (window.__happy.perf.flags[f] = true), flag);
  console.log(`rellano ${i + 1} · ${flag}: apagado → prendido (mediana de ${rounds})`);
  for (const k of KEYS) {
    if (!runs.on[k] || !runs.off[k]) continue;
    const a = median(runs.off[k]), b = median(runs.on[k]);
    const d = a ? ((b - a) / a) * 100 : 0;
    const fmt = (v) => (k === 'triangles' ? `${(v / 1000).toFixed(0)}k` : v.toFixed(2));
    console.log(`  ${k.padEnd(12)} ${fmt(a).padStart(8)} → ${fmt(b).padStart(8)}  (${d >= 0 ? '+' : ''}${d.toFixed(0)}%)`);
  }
}
await browser.close();

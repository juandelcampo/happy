// Banco de rendimiento con la GPU real: recorre los sectores de la montaña,
// mide (CPU por tramo, GPU por pase, llamadas y triángulos) y saca capturas
// con el tiempo congelado, para comparar antes y después de un cambio.
// Con ?perfoff=... en la url, mide con esas optimizaciones apagadas
// (src/debug/perfFlags.ts).
//
//   node tools/perf-bench.mjs <carpeta> [url] [ancho] [alto]
//
// Necesita el servidor de desarrollo andando (npm run dev).

import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const out = process.argv[2] ?? 'perf-out';
const url = process.argv[3] ?? 'http://localhost:5173/';
const W = Number(process.argv[4] ?? 1920), H = Number(process.argv[5] ?? 1080);
const MEASURE_MS = 5000;
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--use-angle=gl', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: W, height: H } });
const logs = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));

// De cero, con los ajustes por defecto, en la base.
await page.goto(url.includes('?') ? `${url}&nuevo` : `${url}?nuevo`);
await page.evaluate(() => localStorage.clear());
await page.goto(url.includes('?') ? `${url}&nuevo` : `${url}?nuevo`);
await page.waitForFunction(() => !!window.__happy, null, { timeout: 180000 });
await page.waitForTimeout(6000);
const gpu = await page.evaluate(() => window.__happy.perf.gpu());
// Sin tope de cuadros: medir lo que cuesta cada uno.
await page.evaluate(() => (window.__happy.params.fpsCap = 1000));

const wait = (ms) => page.waitForTimeout(ms);
async function measure() {
  await page.evaluate(() => { window.__happy.perf.on(true); window.__happy.perf.reset(); });
  await wait(MEASURE_MS);
  const st = await page.evaluate(() => window.__happy.perf.stats());
  await page.evaluate(() => window.__happy.perf.on(false));
  return st;
}
async function shot(name) {
  await page.evaluate(() => window.__happy.timeScale(0));
  await wait(400);
  await page.screenshot({ path: `${out}/${name}.png` });
  await page.evaluate(() => window.__happy.timeScale(1));
}

const landings = await page.evaluate(() => window.__happy.landings());
// Un rellano por sector (el del medio) y la cima.
const spots = [];
const bySector = new Map();
landings.forEach((l, i) => {
  const sector = l.name.split(' · ').slice(1).join(' · ') || l.name;
  if (!bySector.has(sector)) bySector.set(sector, []);
  bySector.get(sector).push(i);
});
for (const [sector, list] of bySector) spots.push({ name: sector, landing: list[Math.floor(list.length / 2)] });
spots.push({ name: 'La cima', landing: -1 });

const results = { gpu, size: [W, H], spots: [] };
for (const sp of spots) {
  const slug = sp.name.toLowerCase().normalize('NFD').replace(/[^\w]+/g, '-');
  await page.evaluate((i) => (i >= 0 ? window.__happy.teleport(i) : window.__happy.toSummit()), sp.landing);
  await wait(3000);
  await page.evaluate(() => window.__happy.settleWeather());
  await wait(1500);
  const eyes = await measure();
  await shot(`${slug}-ojos`);
  // Vista amplia: desde arriba del rellano, mirando hacia afuera de la montaña.
  await page.evaluate(() => {
    const h = window.__happy, s = h.state();
    const r = Math.hypot(s.pos.x, s.pos.z) || 1;
    const ux = s.pos.x / r, uz = s.pos.z / r;
    const y = h.height(s.pos.x, s.pos.z) + 7;
    h.look(s.pos.x - ux * 4, y, s.pos.z - uz * 4, s.pos.x + ux * 100, y - 25, s.pos.z + uz * 100);
  });
  await wait(1500);
  const vista = await measure();
  await shot(`${slug}-vista`);
  await page.evaluate(() => window.__happy.freeCamOff());
  results.spots.push({ name: sp.name, slug, eyes, vista });
  const f = (st, k) => (st[k] ? st[k].avg.toFixed(2) : '—');
  console.log(
    `${sp.name.padEnd(16)} ojos: gpu ${f(eyes, 'gpu:total')} ms (sombras ${f(eyes, 'gpu:shadows')}, escena ${f(eyes, 'gpu:scene')}, post ${f(eyes, 'gpu:post')}) · cpu ${f(eyes, 'cpu:frame')} ms · ${f(eyes, 'calls')} llamadas · ` +
      `vista: gpu ${f(vista, 'gpu:total')} ms · cpu ${f(vista, 'cpu:frame')} ms · ${f(vista, 'calls')} llamadas`,
  );
}
writeFileSync(`${out}/results.json`, JSON.stringify(results, null, 2));
console.log(`GPU: ${gpu}`);
console.log(logs.join('\n') || '(sin errores en la consola)');
await browser.close();

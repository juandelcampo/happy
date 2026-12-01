// La presentación (la piedra que cae del cielo) en un navegador real: capturas
// a lo largo de la toma. Uso: node tools/arrival-shots.mjs [url-base] [carpeta] [tiempos...]
// (tiempos en s desde que empieza la toma; el golpe es a los ~10 s)
import { chromium } from 'playwright-core';
const base = process.argv[2] ?? 'http://localhost:5173/';
const out = process.argv[3] ?? '.';
const times = process.argv.slice(4).map(Number);
const want = times.length ? times : [0.5, 3, 6, 8.5, 9.6, 10.1, 10.6, 11.3, 12.2, 14, 17];
const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
const logs = [];
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));

/** Carga y arranca la toma; si vite recarga la página, de nuevo. */
async function begin() {
  await page.waitForFunction(() => !!window.__happy, null, { timeout: 120000 });
  // Sin GPU: render chico, y cada cuadro (que tarda) avanza más tiempo.
  await page.evaluate(() => {
    window.__happy.params.renderScale = 0.25;
    window.dispatchEvent(new Event('resize'));
    window.__happy.arrival();
    window.__happy.timeScale(3);
  });
}
await page.goto(base + '?llegada');
await page.waitForTimeout(5000);
await begin();
for (const [i, w] of want.entries()) {
  for (;;) {
    let s;
    try {
      s = await page.evaluate(() => window.__happy?.arrivalInfo?.() ?? 'none');
    } catch {
      s = 'reload';
    }
    if (s === 'reload' || s === undefined) {
      console.log('(recargó: de nuevo)');
      await page.waitForTimeout(3000);
      await begin();
      continue;
    }
    if (s === 'none' || s === null || s.t >= w) {
      console.log(JSON.stringify(s));
      break;
    }
    await page.waitForTimeout(60);
  }
  await page.screenshot({ path: `${out}/arrival-${String(i).padStart(2, '0')}.png`, timeout: 120000 });
}
console.log(logs.filter((l) => !l.includes('[vite]')).slice(0, 30).join('\n'));
await browser.close();

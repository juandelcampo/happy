// La cinemática del final en un navegador real: capturas a lo largo de la toma.
// Uso: node tools/finale-shots.mjs [url-base] [carpeta] [tiempos...]
// (tiempos en s desde que empieza; la piedra aparece a los 4, cae a los 17,
// y a los 22 se corta a la base)
import { chromium } from 'playwright-core';
const base = process.argv[2] ?? 'http://localhost:5173/';
const out = process.argv[3] ?? '.';
const times = process.argv.slice(4).map(Number);
const want = times.length ? times : [1, 4, 6, 9, 12, 14.5, 16.5, 17.6, 19, 21.5, 24, 30, 40, 50];
const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
const logs = [];
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));

async function begin() {
  await page.waitForFunction(() => !!window.__happy, null, { timeout: 120000 });
  await page.evaluate(() => {
    window.__happy.params.renderScale = 0.25;
    window.dispatchEvent(new Event('resize'));
    window.__happy.toSummit();
    window.__happy.credits();
    window.__happy.timeScale(3);
  });
}
await page.goto(base + '?cima');
await page.waitForTimeout(5000);
await begin();
const info = () => page.evaluate(() => {
  const a = window.__happy.ascent(); const f = a.finale;
  return { phase: a.phase, t: f ? +f.t.toFixed(1) : null, tod: +a.timeOfDay().toFixed(2), black: +a.black.toFixed(2) };
});
for (const [i, w] of want.entries()) {
  for (;;) {
    let s;
    try {
      s = await info();
    } catch {
      console.log('(recargó: de nuevo)');
      await page.waitForTimeout(3000);
      await begin();
      continue;
    }
    if (s.t !== null && s.t >= w) { console.log(JSON.stringify(s)); break; }
    if (s.phase === 'end' && s.black >= 1) break;
    await page.waitForTimeout(60);
  }
  await page.screenshot({ path: `${out}/finale-${String(i).padStart(2, '0')}.png`, timeout: 120000 });
}
console.log(logs.filter((l) => !l.includes('[vite]') && !l.includes('[debug]')).slice(0, 30).join('\n'));
await browser.close();

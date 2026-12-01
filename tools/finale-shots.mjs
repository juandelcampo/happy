// La cinemática del final en un navegador real: capturas a lo largo de la caída.
// Uso: node tools/finale-shots.mjs [url-base] [carpeta] [capturas]
import { chromium } from 'playwright-core';
const base = process.argv[2] ?? 'http://localhost:5173/';
const out = process.argv[3] ?? '.';
const n = Number(process.argv[4] ?? 10);
const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
const logs = [];
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
page.on('response', (r) => { if (r.status() >= 400) logs.push(`[http ${r.status()}] ${r.url()}`); });
await page.goto(base + '?creditos');
await page.waitForFunction(() => !!window.__happy, null, { timeout: 60000 });
// Sin GPU: render chico para que alcance.
await page.evaluate(() => { window.__happy.params.renderScale = 0.3; window.dispatchEvent(new Event('resize')); });
await page.waitForTimeout(3000);
await page.mouse.click(320, 180);
// Tiempo ×4 (F4): cada cuadro, que tarda mucho sin GPU, avanza más.
await page.waitForTimeout(1500);
await page.keyboard.press('F4');
const info = () => page.evaluate(() => {
  const a = window.__happy.ascent(); const f = a.finale; const r = window.__happy.rock();
  return { phase: a.phase, t: f ? +f.t.toFixed(1) : null, stretch: f ? +f.plan.stretch.toFixed(2) : null,
    hops: f?.plan.hops, y: +r.y.toFixed(1), tod: +a.timeOfDay().toFixed(2), black: +a.black.toFixed(2) };
});
// Tiempo de juego: el navegador sin GPU va lento; se espera al tiempo de la cinemática.
for (let i = 0; i <= n; i++) {
  const want = (i / n) * 50;
  for (;;) {
    const s = await info();
    if (s.t === null || s.t < want) { await page.waitForTimeout(150); if (s.phase === 'end' && s.black >= 1) break; continue; }
    console.log(JSON.stringify(s));
    break;
  }
  await page.screenshot({ path: `${out}/finale-${String(i).padStart(2, '0')}.png`, timeout: 120000 });
}
console.log(logs.filter((l) => !l.includes('[debug]')).slice(0, 30).join('\n'));
await browser.close();

// Prueba en navegador real: node tools/browser-check.mjs [url] [carpeta-capturas] [segundos]
import { chromium } from 'playwright-core';
const url = process.argv[2] ?? 'http://localhost:5179/';
const out = process.argv[3] ?? '.';
const seconds = Number(process.argv[4] ?? 20);
const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const logs = [];
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
page.on('response', (r) => { if (r.status() >= 400) logs.push(`[http ${r.status()}] ${r.url()}`); });
await page.goto(url);
await page.waitForTimeout(2000);
await page.screenshot({ path: `${out}/0-titulo.png` });
await page.mouse.click(480, 270);
await page.waitForTimeout(4500);
await page.screenshot({ path: `${out}/1-inicio.png` });
const st = () => page.evaluate(() => {
  const s = window.__happy.state(); const r = window.__happy.rock();
  return { phase: s.phase, pushing: s.pushing, lean: +s.lean.toFixed(2), fat: +s.fatigue.toFixed(2),
    v: +s.rockSpeedAlong.toFixed(2), target: +s.targetSpeed.toFixed(2), slope: +s.slopeDeg.toFixed(1),
    rockZ: +r.z.toFixed(1), steady: +s.steadiness.toFixed(2) };
});
await page.keyboard.down('KeyW');
const t0 = Date.now();
let lastLog = 0;
while (Date.now() - t0 < seconds * 1000) {
  const s = await st();
  // Equilibrar a mano (el mouse con puntero bloqueado no llega en headless).
  await page.evaluate(() => { const s = window.__happy.state(); if (s.pushing) s.hands = Math.max(-1, Math.min(1, (4 * s.lean + 1.5 * s.leanVel) / 4.5)); });
  if (Date.now() - lastLog > 3000) { lastLog = Date.now(); console.log(JSON.stringify(s)); }
  await page.waitForTimeout(80);
}
await page.screenshot({ path: `${out}/2-empujando.png` });
await page.keyboard.up('KeyW');
await page.waitForTimeout(2500);
console.log('soltar:', JSON.stringify(await st()));
await page.screenshot({ path: `${out}/3-soltar.png` });
const fps = await page.evaluate(() => new Promise((res) => { let n = 0; const t = performance.now(); const f = () => { n++; if (performance.now() - t < 2000) requestAnimationFrame(f); else res(n / 2); }; requestAnimationFrame(f); }));
console.log('rAF/s en swiftshader:', fps);
console.log(logs.filter((l) => !/deprecated|\[vite\]/.test(l)).join('\n') || '(consola limpia)');
await browser.close();

// Captura de lejos de la piedra, con el mundo apagado: node tools/leash-shot.mjs <url> <salida.png>
import { chromium } from 'playwright-core';
const [url = 'http://localhost:5179/', out = 'correa.png'] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
await page.goto(url);
await page.waitForTimeout(2000);
await page.mouse.click(480, 270);
await page.waitForTimeout(4500);
await page.evaluate(() => {
  const h = window.__happy; const s = h.state(); const l = h.leash();
  s.phase = 'walking'; s.pos.z = 30; s.pos.y = 3.2; s.lookYaw = 0; s.pitch = -0.15; // mirando cuesta abajo, hacia la piedra
  l.intensity = 1; l.distance = 1000; h.params.leashFree = 0; h.params.leashFull = 1; // que no vuelva
});
await page.waitForTimeout(400);
await page.screenshot({ path: out });
console.log(errs.join('\n') || '(sin errores)');
await browser.close();

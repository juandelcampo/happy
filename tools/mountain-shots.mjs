// Capturas de la montaña en varios puntos: node tools/mountain-shots.mjs <url> <carpeta>
import { chromium } from 'playwright-core';
const [url = 'http://localhost:5179/', out = '.'] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const logs = [];
page.on('pageerror', (e) => logs.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${m.type()}] ${m.text()}`); });
const t0 = Date.now();
await page.goto(url);
await page.waitForFunction(() => window.__happy, null, { timeout: 60000 });
console.log('cargó en', Date.now() - t0, 'ms');
await page.mouse.click(480, 270);
await page.waitForTimeout(5000);
await page.screenshot({ path: `${out}/m0-base.png` });
const n = await page.evaluate(() => window.__happy.state && document.querySelectorAll('.lil-gui .controller').length);
const shots = JSON.parse(process.argv[4] ?? '[2, 6, 9, 12, 15]');
for (const i of shots) {
  await page.evaluate((i) => window.__happy.teleport(i), i);
  await page.waitForTimeout(4000);
  await page.screenshot({ path: `${out}/m-rellano${i + 1}.png` });
  const info = await page.evaluate(() => { const a = window.__happy.ascent(); const r = window.__happy.rock(); return `altura ${a.maxHeight.toFixed(0)} hora ${a.timeOfDay().toFixed(2)} piedra y=${r.y.toFixed(1)}`; });
  console.log(`rellano ${i + 1}: ${info}`);
}
console.log(logs.join('\n') || '(consola limpia)');
await browser.close();

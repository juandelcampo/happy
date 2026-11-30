// Sigue el estado tras saltar a un rellano: node tools/probe.mjs <url> <rellano(0-based)> [segundos]
import { chromium } from 'playwright-core';
const [url = 'http://localhost:5179/', idx = '15', secs = '6'] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
await page.goto(url);
await page.waitForFunction(() => window.__happy, null, { timeout: 60000 });
await page.mouse.click(320, 180);
await page.waitForTimeout(1500);
await page.evaluate((i) => window.__happy.teleport(i), Number(idx));
for (let k = 0; k < Number(secs) * 2; k++) {
  const st = await page.evaluate(() => {
    const s = window.__happy.state(); const r = window.__happy.rock(); const l = window.__happy.leash();
    return `fase=${s.phase} escape=${s.lastEscape} vel=${s.rockSpeed.toFixed(2)} pend=${s.slopeDeg.toFixed(1)} rellano=${s.onLanding} piedra=(${r.x.toFixed(1)},${r.y.toFixed(1)},${r.z.toFixed(1)}) jugador=(${s.pos.x.toFixed(1)},${s.pos.y.toFixed(1)},${s.pos.z.toFixed(1)}) correa=${l.phase}`;
  });
  console.log(st);
  await page.waitForTimeout(500);
}
await browser.close();

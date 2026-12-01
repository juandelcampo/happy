// Capturas de escalar y rodar en Chrome sin pantalla (lento: varios minutos).
// Uso: node tools/climb-shots.mjs <carpeta>  (servidor de desarrollo en :5199; cambiar la URL si es otro)
import { chromium } from 'playwright-core';
const out = process.argv[2] ?? '.';
const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const logs = [];
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') logs.push(`[error] ${m.text()}`); });
await page.goto('http://localhost:5199/?nuevo&sincorrea&sincansancio&hora=0.45');
await page.waitForTimeout(3000);
await page.mouse.click(480, 270);
await page.waitForTimeout(6000);
const ev = (f, a) => page.evaluate(f, a);
const shot = async (n) => { try { await page.screenshot({ path: `${out}/${n}.png`, timeout: 90000 }); } catch (e) { console.log('sin captura', n); } };
const st = () => ev(() => { const s = window.__happy.state(); return { y: +s.pos.y.toFixed(2), climbT: +s.climbT.toFixed(2), hands: s.climb.map((h) => `${h.planted ? 'P' : h.shown ? 'm' : '-'}${h.move.toFixed(1)}`), elbows: window.__happy.elbows().map(Math.round), tumble: s.tumble, lying: +s.lying.toFixed(2), strain: +s.strain.toFixed(2) }; });
const until = async (f, a, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(f, a)) return true; await page.waitForTimeout(100); } return false; };
const place = (pitch) => ev((pitch) => {
  const s = window.__happy.state();
  const x = -259, z = 98, e = 0.6, H = window.__happy.height;
  s.phase = 'walking'; s.pos.x = x; s.pos.z = z; s.pos.y = H(x, z);
  s.slide.x = s.slide.z = 0; s.tumble = 0; s.lying = 0;
  const gx = (H(x + e, z) - H(x - e, z)) / (2 * e), gz = (H(x, z + e) - H(x, z - e)) / (2 * e);
  s.lookYaw = Math.atan2(-gx, -gz); s.pitch = pitch;
}, pitch);
const fps = await ev(() => new Promise((res) => { let n = 0; const t = performance.now(); const f = () => { n++; if (performance.now() - t < 2000) requestAnimationFrame(f); else res(n / 2); }; requestAnimationFrame(f); }));
console.log('fps', fps);
await shot(`0-inicio`);
await ev(() => { window.__happy.params.slideDeg = 89; });
await place(0.2);
await page.waitForTimeout(500);
await place(0.2);
await ev(() => window.__happy.climbClick(0));
await until(() => window.__happy.state().climb[0].planted);
await ev(() => window.__happy.climbClick(1));
await until(() => window.__happy.state().climb[1].planted);
await ev(() => { window.__happy.params.slideDeg = 35; });
await page.waitForTimeout(1500);
console.log('agarrado', JSON.stringify(await st()));
await shot(`1-agarrado`);
await page.keyboard.down('KeyW');
await page.waitForTimeout(1500);
console.log('tirando', JSON.stringify(await st()));
await shot(`2-tirando`);
await until(() => Math.abs(window.__happy.state().climbMove) < 0.01 && window.__happy.state().climbHeave > 0.5, null, 40000);
await page.keyboard.up('KeyW');
console.log('arriba', JSON.stringify(await st()));
await shot(`3-arriba`);
await ev(() => { window.__happy.state().pitch = 0.7; window.__happy.climbClick(0); });
await until(() => window.__happy.state().climb[0].move > 0.4);
await shot(`4-mano-yendo`);
await until(() => window.__happy.state().climb[0].planted);
await ev(() => { window.__happy.state().pitch = -0.7; });
await page.waitForTimeout(1200);
await shot(`5-mirando-abajo`);
console.log('abajo', JSON.stringify(await st()));
// Rodar.
await ev(() => { const s = window.__happy.state(); for (const h of s.climb) { h.planted = false; h.shown = false; } s.pitch = 0; });
await until(() => window.__happy.state().tumble > 0);
for (let i = 0; i < 6; i++) {
  await page.waitForTimeout(1200);
  console.log('cayendo', JSON.stringify(await st()));
  await shot(`6-rodando-${i}`);
}
await until(() => window.__happy.state().tumble === 0, null, 60000);
await page.waitForTimeout(1000);
await shot(`7-tirado`);
await until(() => window.__happy.state().lying < 0.25, null, 60000);
await shot(`8-levantandose`);
console.log('fin', JSON.stringify(await st()));
console.log(logs.join('\n'));
await browser.close();

const P = require('../src/proc.js');
// Syntetický trh: rýchlosť po častiach, integrovaná na výšku
function snatch(fps, noisePx) {
  const pts = [], r = 50, cx = 300, cy = 800, scale = 0.45 / (2 * r);
  let t = 0, y = 0, x = 0;
  const vyOf = t => {
    if (t < 0.2) return 0;
    if (t < 0.65) return 1.15 * Math.sin(Math.min(1, (t - 0.2) / 0.3) * Math.PI / 2);   // 1. ťah
    if (t < 0.72) return 1.15 - (t - 0.65) / 0.07 * 0.12;                                // prechod: strata 0,12
    if (t < 0.84) return 1.03 + (t - 0.72) / 0.12 * 0.82;                                // 2. ťah do 1,85
    if (t < 1.12) return 1.85 - (t - 0.84) / 0.28 * 1.85 * 1.0;                          // stúpa a spomaľuje
    if (t < 1.30) return -0.9 * Math.sin((t - 1.12) / 0.18 * Math.PI);                   // pokles
    if (t < 2.2) return 0.35 * Math.sin((t - 1.30) / 0.9 * Math.PI);                     // vstávanie
    return 0;
  };
  const vxOf = t => {
    if (t < 0.2) return 0;
    if (t < 0.72) return -0.05 / 0.52;
    if (t < 0.9) return 0.07 / 0.18;
    if (t < 1.30) return -0.13 / 0.40;
    return 0;
  };
  const dt0 = 1 / fps;
  for (t = 0; t < 2.4; t += dt0 * (1 + (Math.random() - 0.5) * 0.1)) {
    const h = dt0 / 20;
    // jemná integrácia
    pts.push({ t, x: cx + x / scale + (Math.random() - 0.5) * noisePx, y: cy - y / scale + (Math.random() - 0.5) * noisePx });
    for (let k = 0; k < 20; k++) { y += vyOf(t + k * h) * h; x += vxOf(t + k * h) * h; }
  }
  return { pts, o: { r, cx, cy, dir: 1, plateMm: 450, fromFloor: true, cutoff: 12, kind: 'A' } };
}
for (const fps of [30, 60, 240]) {
  const { pts, o } = snatch(fps, +process.argv[2]);
  const R = P.analyze(pts, o);
  const m = R.m;
  console.log(`fps ${fps}: n=${m.n} fc=${m.fc.toFixed(1)} Vmax=${m.vmax.toFixed(2)} Ymax=${m.ymax.toFixed(3)} drop=${m.drop?.toFixed(3)} catchRel=${m.catchRel?.toFixed(0)} tUnder=${m.tUnder?.toFixed(3)} vloss=${m.vloss.toFixed(3)} v1rel=${m.v1rel?.toFixed(0)} x1=${m.x1.toFixed(3)} x2=${m.x2.toFixed(3)} xloop=${m.xloop?.toFixed(3)} xnet=${m.xnet?.toFixed(3)} vmean=${m.vmean.toFixed(2)}`);
  console.log('  warn:', R.warn.map(w => w.text).join(' | '));
}
// drep: dole, potom hore
{
  const pts = []; const r = 50, scale = 0.45 / 100;
  for (let t = 0; t < 3; t += 1 / 60) { const y = t < 0.3 ? 0 : t < 1.5 ? -0.6 * (1 - Math.cos((t - 0.3) / 1.2 * Math.PI)) / 2 : t < 2.5 ? -0.6 + 0.6 * (1 - Math.cos((t - 1.5) / 1.0 * Math.PI)) / 2 : 0; pts.push({ t, x: 300, y: 800 - y / scale }); }
  const R = P.analyze(pts, { r, cx: 300, cy: 800, dir: 1, plateMm: 450, fromFloor: false, cutoff: 12, kind: 'D' });
  console.log(`drep: vup=${R.m.vup.toFixed(2)} (teória ${(0.6 * Math.PI / 2 / 1.0).toFixed(2)}) vmean=${R.m.vmean.toFixed(2)} rom=${R.m.rom.toFixed(3)}`);
}

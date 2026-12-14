// Weightlifting Analyzer – výpočtové jadro (čisté funkcie, bez DOM)
const P = (() => {
  const median = a => { const s = [...a].sort((p, q) => p - q); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

  function resample(t, arrs, dt) {
    const n = Math.max(2, Math.floor((t[t.length - 1] - t[0]) / dt + 1e-9) + 1);
    const T = new Float64Array(n), out = arrs.map(() => new Float64Array(n));
    let j = 0;
    for (let i = 0; i < n; i++) {
      const ti = t[0] + i * dt; T[i] = ti;
      while (j < t.length - 2 && t[j + 1] < ti) j++;
      const a = t[j], b = t[j + 1];
      const f = b > a ? Math.min(1, Math.max(0, (ti - a) / (b - a))) : 0;
      arrs.forEach((v, k) => { out[k][i] = v[j] + (v[j + 1] - v[j]) * f; });
    }
    return { T, out };
  }

  function biquad(fc, fs, Q) {
    const w = 2 * Math.PI * fc / fs, cw = Math.cos(w), al = Math.sin(w) / (2 * Q), a0 = 1 + al;
    return { b0: (1 - cw) / 2 / a0, b1: (1 - cw) / a0, b2: (1 - cw) / 2 / a0, a1: -2 * cw / a0, a2: (1 - al) / a0 };
  }
  function run(c, x) {
    const y = new Float64Array(x.length);
    let x1 = x[0], x2 = x[0], y1 = x[0], y2 = x[0];
    for (let i = 0; i < x.length; i++) {
      const v = c.b0 * x[i] + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
      x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
    }
    return y;
  }
  // Butterworth 4. rádu, dolná priepusť, obojsmerne (bez fázového posunu)
  function filtfilt(x, fs, fc) {
    const n = x.length;
    if (n < 6 || fc <= 0 || fc >= fs / 2) return Float64Array.from(x);
    const pad = Math.min(n - 1, Math.max(3, Math.round(3 * fs / fc)));
    const ext = new Float64Array(n + 2 * pad);
    for (let i = 0; i < pad; i++) { ext[i] = 2 * x[0] - x[pad - i]; ext[n + pad + i] = 2 * x[n - 1] - x[n - 2 - i]; }
    for (let i = 0; i < n; i++) ext[pad + i] = x[i];
    const cs = [biquad(fc, fs, 0.5412), biquad(fc, fs, 1.3066)];
    let y = ext;
    for (const c of cs) y = run(c, y);
    y.reverse();
    for (const c of cs) y = run(c, y);
    y.reverse();
    return y.slice(pad, pad + n);
  }
  function deriv(x, dt) {
    const n = x.length, d = new Float64Array(n);
    for (let i = 0; i < n; i++) { const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1); d[i] = b > a ? (x[b] - x[a]) / ((b - a) * dt) : 0; }
    return d;
  }
  const argmax = (a, s, e) => { let k = s; for (let i = s; i <= e; i++) if (a[i] > a[k]) k = i; return k; };
  const argmin = (a, s, e) => { let k = s; for (let i = s; i <= e; i++) if (a[i] < a[k]) k = i; return k; };

  // track: [{t, x, y}] v pixeloch videa
  // o: {r, cx, cy, dir (+1 = vzpierač pozerá doprava), plateMm, fromFloor, cutoff, kind A..E}
  function analyze(track, o) {
    if (!track || track.length < 6 || !(o.r > 0)) return null;
    // smer automaticky: v 1. ťahu ide činka k telu (trh, prem, výťah, pozdvih)
    if (!o.dir) {
      const k0 = o.kind || 'A', r1 = analyze(track, Object.assign({}, o, { dir: 1 }));
      if (!r1) return null;
      if (!(k0 === 'A' || k0 === 'B' || k0 === 'E')) { r1.m.dirAuto = 0; return r1; }
      const m1 = r1.m, x1 = r1.x; let mn = 0, mx = 0;
      for (let i = m1.iStart; i <= m1.iVmax; i++) { mn = Math.min(mn, x1[i] - x1[m1.iStart]); mx = Math.max(mx, x1[i] - x1[m1.iStart]); }
      const d = -mn >= mx ? 1 : -1;
      const r = d === 1 ? r1 : analyze(track, Object.assign({}, o, { dir: -1 }));
      r.m.dirAuto = Math.max(-mn, mx) > 0.01 ? d : 0; r.m.dir = d;
      return r;
    }
    const scale = o.plateMm / 1000 / (2 * o.r); // m na pixel
    const t = track.map(p => p.t);
    const xs = track.map(p => (p.x - o.cx) * scale * o.dir);
    const ys = track.map(p => (o.cy - p.y) * scale);
    const dts = []; for (let i = 1; i < t.length; i++) if (t[i] - t[i - 1] > 1e-5) dts.push(t[i] - t[i - 1]);
    if (!dts.length) return null;
    const dt = Math.max(1 / 1000, median(dts)), fs = 1 / dt, fc = Math.min(o.cutoff || 12, 0.33 * fs);
    const { T, out: [xr, yr] } = resample(t, [xs, ys], dt);
    const n = T.length;
    const x = filtfilt(xr, fs, fc), yd = filtfilt(yr, fs, fc);
    const base = o.fromFloor ? o.plateMm / 2000 : 0;
    const y = yd.map(v => v + base);
    const vx = deriv(x, dt), vy = deriv(yd, dt);
    const sp = vx.map((v, i) => Math.hypot(v, vy[i]));
    const k = o.kind || 'A';
    const m = { fs, fc, dt, n, kind: k, base, dir: o.dir };
    const warn = [];

    let s = 0; while (s < n - 1 && Math.abs(yd[s]) < 0.01) s++;
    m.iStart = Math.max(0, s - 1);
    // Ymax = prvý vrchol po ťahu (pri trhu je činka po vstaní ešte vyššie, to nie je Ymax)
    if (k === 'D') { m.iYmax = argmax(y, argmin(y, m.iStart, n - 1), n - 1); }
    else {
      let i = m.iStart; while (i < n - 1 && vy[i] < 0.3) i++;
      let j = i; while (j < n - 1 && vy[j] > 0) j++;
      m.iYmax = i >= n - 1 ? argmax(y, m.iStart, n - 1) : argmax(y, i, j);
    }
    m.ymax = y[m.iYmax];
    // séria (drep, pozdvih): hodnoty jedného opakovania sa berú z 1. opakovania
    const RP = k !== 'A' ? reps(T, yd, vy, k) : [];
    if (RP.length > 1 && (k === 'D' || k === 'E')) { m.iYmax = RP[0].iTop; m.ymax = y[m.iYmax]; }
    m.iVmax = argmax(vy, m.iStart, Math.max(m.iStart, m.iYmax)); m.vmax = vy[m.iVmax];
    m.iLow = RP.length > 1 && (k === 'D' || k === 'E') ? RP[0].iBottom : argmin(y, m.iStart, m.iYmax);
    { let sum = 0, c = 0; for (let i = m.iLow; i <= m.iYmax; i++) if (vy[i] > 0.02) { sum += vy[i]; c++; } m.vmean = c ? sum / c : 0; }
    m.vup = vy[argmax(vy, m.iLow, m.iYmax)];
    { let lo = Infinity, hi = -Infinity, xl = Infinity, xh = -Infinity; for (let i = m.iStart; i < n; i++) { lo = Math.min(lo, y[i]); hi = Math.max(hi, y[i]); xl = Math.min(xl, x[i]); xh = Math.max(xh, x[i]); } m.rom = hi - lo; m.xrange = xh - xl; }

    // zachytenie: prvé lokálne minimum výšky po Ymax
    if (k === 'A' || k === 'C') {
      let j = m.iYmax + 1;
      while (j < n - 1 && !(vy[j] <= 0 && vy[j + 1] > 0)) j++;
      const ic = argmin(y, m.iYmax, Math.min(n - 1, j));
      if (m.ymax - y[ic] > 0.02) {
        m.iCatch = ic; m.ycatch = y[ic]; m.drop = m.ymax - y[ic];
        if (o.fromFloor) m.catchRel = 100 * y[ic] / m.ymax;
        m.tUnder = T[ic] - T[m.iVmax];
      }
    }
    // ťah: horizontálne posuny a strata rýchlosti v prechode
    if (k === 'A' || k === 'B') {
      m.iBack = argmin(x, m.iStart, m.iVmax); m.x1 = -x[m.iBack];
      m.iFwd = argmax(x, m.iBack, m.iYmax); m.x2 = x[m.iFwd] - x[m.iBack];
      if (m.iCatch != null) { m.xloop = x[m.iFwd] - x[m.iCatch]; m.xnet = x[m.iCatch]; }
      let runMax = m.iStart, best = 0, a = -1, b = -1;
      for (let i = m.iStart; i <= m.iVmax; i++) {
        if (vy[i] > vy[runMax]) runMax = i;
        const d = vy[runMax] - vy[i];
        if (d > best) { best = d; a = runMax; b = i; }
      }
      m.vloss = best; if (a >= 0) { m.iTrA = a; m.iTrB = b; m.v1 = vy[a]; m.v1rel = m.vmax > 0 ? 100 * vy[a] / m.vmax : null; }
      m.tPull = T[m.iVmax] - T[m.iStart];
      if (m.vloss > 0.05) warn.push({ key: 'vloss', i: m.iTrB, text: `Strata rýchlosti v prechode ${fmt(m.vloss)} m/s (prah 0,05)` });
      if (m.x2 > 0.08) warn.push({ key: 'x2', i: m.iFwd, text: `Činka odchádza dopredu v 2. ťahu o ${fmt(m.x2 * 100, 1)} cm (prah 8 cm)` });
      if (m.x1 < 0.02) warn.push({ key: 'x1', i: m.iBack, text: `Činka sa v 1. ťahu takmer nepriblížila k telu (${fmt(m.x1 * 100, 1)} cm)` });
    }
    if (k === 'A' && m.iCatch != null) {
      if (m.xloop > 0.15) warn.push({ key: 'loop', i: m.iCatch, text: `Veľká slučka ${fmt(m.xloop * 100, 1)} cm (prah 15 cm)` });
      if (m.drop > 0.18) warn.push({ key: 'drop', i: m.iCatch, text: `Veľký pokles pri zachytení ${fmt(m.drop * 100, 1)} cm (prah 18 cm)` });
      if (m.catchRel != null && m.catchRel < 80) warn.push({ key: 'crel', i: m.iCatch, text: `Zachytenie nízko: ${fmt(m.catchRel, 0)} % max. výšky (prah 80 %)` });
    }
    // nadhod: hĺbka a zvislosť podrepu
    if (k === 'C') {
      m.iDip = argmin(yd, m.iStart, m.iVmax); m.dip = -yd[m.iDip];
      let dx = 0; for (let i = m.iStart; i <= m.iDip; i++) dx = Math.max(dx, Math.abs(x[i] - x[m.iStart]));
      m.dipDrift = dx;
      if (dx > 0.03) warn.push({ key: 'dipx', i: m.iDip, text: `Podrep nie je zvislý: posun činky ${fmt(dx * 100, 1)} cm (prah 3 cm)` });
    }
    // kinetika (len ak je zadaná hmotnosť činky): F = m(a+g), P = F·v
    const ax = deriv(vx, dt), ay = deriv(vy, dt), G = 9.81;
    let pw = null;
    if (o.barKg > 0) {
      const M = o.barKg; pw = new Float64Array(n);
      for (let i = 0; i < n; i++) pw[i] = M * ((ay[i] + G) * vy[i] + ax[i] * vx[i]);
      // fáza, v ktorej činku tlačí/ťahá vzpierač: ťah (štart → Vmax), drep/pozdvih (spodok → hore), nadhod (spodok podrepu → Vmax)
      const a = k === 'C' ? m.iDip : (k === 'D' || k === 'E') ? m.iLow : m.iStart;
      const b = (k === 'D' || k === 'E') ? argmax(vy, m.iLow, m.iYmax) : m.iVmax;
      if (b > a) {
        let pmax = -Infinity, fmax = -Infinity, ps = 0, c = 0;
        for (let i = a; i <= b; i++) { pmax = Math.max(pmax, pw[i]); fmax = Math.max(fmax, M * (ay[i] + G)); if (vy[i] > 0) { ps += pw[i]; c++; } }
        m.pmax = pmax; m.pmean = c ? ps / c : 0; m.fmax = fmax; m.fRel = fmax / (M * G);
        m.work = M * G * (yd[b] - yd[a]) + 0.5 * M * (vx[b] ** 2 + vy[b] ** 2) - 0.5 * M * (vx[a] ** 2 + vy[a] ** 2);
        m.kinA = a; m.kinB = b;
        if (o.bodyKg > 0) { m.pmaxRel = pmax / o.bodyKg; m.pmeanRel = m.pmean / o.bodyKg; }
      }
    }
    if (o.heightCm > 0) {
      const hm = o.heightCm / 100;
      if (o.fromFloor) m.ymaxRel = 100 * m.ymax / hm;
      if (m.dip != null) { m.dipRel = 100 * m.dip / hm; if (m.dipRel < 8 || m.dipRel > 12) warn.push({ key: 'diprel', i: m.iDip, text: `Hĺbka podrepu ${fmt(m.dipRel, 1)} % výšky (prax: 8–12 %)` }); }
    }
    // séria: viac opakovaní (drep, pozdvih, tlaky, výťahy)
    if (k !== 'A') {
      const R = RP;
      if (R.length) {
        m.reps = R;
        let best = 0; for (const r of R) best = Math.max(best, r.mcv);
        for (const r of R) r.vlRel = best > 0 ? 100 * (best - r.mcv) / best : 0;
        m.repBest = best; m.vl = R.length > 1 && best > 0 ? 100 * (best - R[R.length - 1].mcv) / best : 0;
      }
    }
    return { T, x, y, yd, vx, vy, ax, ay, pw, sp, m, warn, scale };
  }

  // opakovania: cik-cak extrémy výšky s hysterézou, každá zdvíhacia fáza (spodok → vrch) = 1 opakovanie
  // kind D, C: štart hore (spúšťanie pred zdvihom); B, E: štart dole (spúšťanie po zdvihu)
  function reps(T, yd, vy, k) {
    const n = T.length; if (n < 8) return [];
    let lo = Infinity, hi = -Infinity; for (let i = 0; i < n; i++) { lo = Math.min(lo, yd[i]); hi = Math.max(hi, yd[i]); }
    const range = hi - lo; if (range < 0.08) return [];
    const H = Math.max(0.05, 0.35 * range), ex = [];
    let type = 0, iMax = 0, iMin = 0;
    for (let i = 1; i < n; i++) {
      if (yd[i] > yd[iMax]) iMax = i;
      if (yd[i] < yd[iMin]) iMin = i;
      if (type !== 1 && yd[iMax] - yd[i] >= H) { ex.push({ i: iMax, top: 1 }); type = 1; iMin = i; iMax = i; }
      else if (type !== -1 && yd[i] - yd[iMin] >= H) { ex.push({ i: iMin, top: 0 }); type = -1; iMax = i; iMin = i; }
    }
    if (type === -1) ex.push({ i: iMax, top: 1 }); else if (type === 1) ex.push({ i: iMin, top: 0 });
    const V = 0.05, out = [];
    for (let e = 0; e < ex.length - 1; e++) {
      if (ex[e].top || !ex[e + 1].top) continue;
      const iB = ex[e].i, iT = ex[e + 1].i;
      // zdvih: od prvého pohybu hore po spodku po dosiahnutie vrchu
      let cs = iB; while (cs < iT && vy[cs] <= V) cs++;
      let ip = cs; for (let i = cs; i <= iT; i++) if (vy[i] > vy[ip]) ip = i;
      let ce = ip; while (ce < iT && vy[ce] > V) ce++;
      if (ce <= cs) continue;
      const r = { n: out.length + 1, iBottom: iB, iTop: iT, iUp0: cs, iUp1: ce, tUp: T[ce] - T[cs], rom: yd[iT] - yd[iB], mcv: (yd[ce] - yd[cs]) / (T[ce] - T[cs]), pv: vy[ip], iPv: ip, t0: T[cs] };
      // spúšťanie: pred zdvihom (D, C) alebo po ňom (B, E)
      const before = k === 'D' || k === 'C';
      if (before) {
        const pt = e > 0 && ex[e - 1].top ? ex[e - 1].i : 0;
        let es = pt; while (es < iB && Math.abs(vy[es]) >= V) es++;
        while (es < iB && vy[es] >= -V) es++;
        let ee = cs; while (ee > es && vy[ee] >= -V) ee--;
        if (ee > es && yd[pt] - yd[iB] > 0.5 * H) { r.tDown = T[ee] - T[es]; r.pause = Math.max(0, T[cs] - T[ee]); r.t0 = T[es]; r.iDown0 = es; }
      } else if (e + 2 < ex.length && !ex[e + 2].top) {
        const iB2 = ex[e + 2].i;
        let es = iT; while (es < iB2 && vy[es] >= -V) es++;
        let ee = iB2; while (ee > es && vy[ee] >= -V) ee--;
        if (ee > es) { r.tDown = T[ee] - T[es]; r.hold = Math.max(0, T[es] - T[ce]); }
      }
      out.push(r);
    }
    return out;
  }


  // ---------- telo (MediaPipe Pose): 17 bodov na snímku, súradnice v pixeloch videa ----------
  // poradie: 0 nos, 1/2 ramená, 3/4 lakte, 5/6 zápästia, 7/8 boky, 9/10 kolená, 11/12 členky, 13/14 päty, 15/16 špičky (nepárne = ľavá strana)
  const JN = 17;
  const deg = r => r * 180 / Math.PI;
  // B = {F: [{t, p: [[x, y, vis] ×17] | null}]}
  // o = {scale (m/px v rovine kotúča), depthK (telo ďalej od kamery ako kotúč), cutoff, dir, ev: {tStart, tYmax, tCatch, tVmax}, barY(t) → y px stredu kotúča}
  function body(B, o) {
    o = o || {};
    const F = (B && B.F || []).filter(f => f && f.p && f.p.length >= JN);
    if (F.length < 6) return null;
    let vl = 0, vr = 0, toe = 0;
    for (const f of F) { const p = f.p; vl += p[1][2] + p[7][2] + p[9][2] + p[11][2]; vr += p[2][2] + p[8][2] + p[10][2] + p[12][2]; }
    const o1 = vl >= vr ? 0 : 1, J = { sh: 1 + o1, el: 3 + o1, wr: 5 + o1, hip: 7 + o1, kn: 9 + o1, an: 11 + o1, he: 13 + o1, to: 15 + o1 };
    for (const f of F) toe += f.p[J.to][0] - f.p[J.he][0];
    const dir = Math.abs(toe) / F.length > 2 ? Math.sign(toe) : (o.dir || 1);
    const t = F.map(f => f.t), dts = [];
    for (let i = 1; i < t.length; i++) if (t[i] - t[i - 1] > 1e-5) dts.push(t[i] - t[i - 1]);
    if (!dts.length) return null;
    const dt = Math.max(1 / 1000, median(dts)), fs = 1 / dt, fc = Math.min(o.cutoff || 8, 0.33 * fs);
    const raw = []; for (let j = 0; j < JN; j++) { raw.push(F.map(f => f.p[j][0])); raw.push(F.map(f => f.p[j][1])); }
    const { T, out } = resample(t, raw, dt);
    const n = T.length, X = [], Y = [];
    for (let j = 0; j < JN; j++) { X.push(filtfilt(out[2 * j], fs, fc)); Y.push(filtfilt(out[2 * j + 1], fs, fc)); }
    const tilt = (a, b, i) => deg(Math.atan2((X[a][i] - X[b][i]) * dir, Y[b][i] - Y[a][i])); // sklon úsečky b→a od zvislice, dopredu kladne
    const knee = new Float64Array(n), hip = new Float64Array(n), trunk = new Float64Array(n), shin = new Float64Array(n), elbow = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      trunk[i] = tilt(J.sh, J.hip, i);          // trup od zvislice (+ = predklon)
      shin[i] = tilt(J.kn, J.an, i);            // holeň od zvislice (+ = kolená vpredu)
      const th = tilt(J.hip, J.kn, i);          // stehno (koleno → bok)
      hip[i] = 180 - trunk[i] + th;             // uhol v bedrovom kĺbe (180 = vystretý, viac = záklon)
      knee[i] = 180 - shin[i] + th;             // uhol v kolene (180 = vystreté)
      const ax = X[J.sh][i] - X[J.el][i], ay = Y[J.sh][i] - Y[J.el][i], bx = X[J.wr][i] - X[J.el][i], by = Y[J.wr][i] - Y[J.el][i];
      elbow[i] = deg(Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by) || 1)))));
    }
    const k = (o.scale || 0) * (o.depthK || 1);
    const hy = new Float64Array(n); for (let i = 0; i < n; i++) hy[i] = (Y[J.an][0] - Y[J.hip][i]) * k; // výška boku nad členkom (m)
    const hvy = deriv(hy, dt);
    const at = tt => tt == null ? null : Math.max(0, Math.min(n - 1, Math.round((tt - T[0]) / dt)));
    const ev = o.ev || {}, m = { side: o1 ? 'R' : 'L', dir, fs, fc, n }, warn = [];
    const iS = at(ev.tStart) ?? 0, iY = at(ev.tYmax) ?? n - 1;
    // prechod činky cez koleno (stred kotúča nad kolenom)
    let iK = null;
    if (o.barY) for (let i = iS; i <= iY; i++) { const by = o.barY(T[i]); if (by != null && by <= Y[J.kn][i]) { iK = i; break; } }
    // plné vystretie: najväčší uhol v bedre v 2. ťahu
    let iE = null;
    if (iY > iS) iE = argmax(hip, iK != null ? iK : iS, iY);
    const iC = at(ev.tCatch);
    const pick = i => i == null ? null : { t: T[i], i, knee: knee[i], hip: hip[i], trunk: trunk[i], shin: shin[i], elbow: elbow[i] };
    m.ph = { start: pick(iS), kneePass: pick(iK), ext: pick(iE), catch: pick(iC) };
    if (iE != null && iC != null && iC > iE) {
      m.tTurn = T[iC] - T[iE];
      if (k > 0) { let mn = 0, im = iE; for (let i = iE; i <= Math.min(n - 1, iC + 2); i++) if (hvy[i] < mn) { mn = hvy[i]; im = i; } m.vHipDown = -mn; m.iHipDown = im; }
      m.kneeCatch = knee[argmin(knee, iC, Math.min(n - 1, iC + Math.round(0.4 / dt)))];
    }
    if (iE != null) {
      m.hipExt = hip[iE]; m.kneeExt = knee[argmax(knee, iK != null ? iK : iS, iY)];
      const iV = at(ev.tVmax), eEnd = Math.min(iE, iV != null ? iV : iE) - Math.round(0.08 / dt);
      let me = 180, ie = iS; for (let i = iK != null ? iK : iS; i <= eEnd; i++) if (elbow[i] < me) { me = elbow[i]; ie = i; }
      m.elbowMin = me; m.iElbow = ie;
    }
    if (iK != null) m.trunkRise = trunk[iK] - trunk[iS];
    // dvojité pokrčenie kolien: max. v 1. ťahu → pokrčenie v prechode → max. v 2. ťahu
    if (iE != null && iE > iS + 2) {
      const i1 = argmax(knee, iS, iK != null ? Math.min(iE - 1, iK + Math.round(0.1 / dt)) : Math.round((iS + iE) / 2));
      const i2 = argmin(knee, i1, iE);
      const i3 = argmax(knee, i2, iY);
      m.kneeMax1 = knee[i1]; m.kneeTrans = knee[i2]; m.kneeMax2 = knee[i3]; m.rebend = knee[i1] - knee[i2];
      m.iKneeMax1 = i1; m.iKneeTrans = i2; m.iKneeMax2 = i3;
    }
    const kind = o.kind || 'A';
    if (kind === 'A' || kind === 'B') {
      if (m.trunkRise != null && m.trunkRise > 12) warn.push({ key: 'hips', i: iK, body: 1, text: `Boky stúpajú rýchlejšie ako ramená: trup sa v 1. ťahu sklopil o ${fmt(m.trunkRise, 0)}° (prah 12°)` });
      // lakeť: na videu zboku ho často zakrýva kotúč → bez automatického upozornenia (falošné poplachy)
    }
    return { T, X, Y, J, knee, hip, trunk, shin, elbow, hy, hvy, m, warn, dt };
  }

  function fmt(v, d = 2) { return v == null || !isFinite(v) ? '–' : v.toFixed(d).replace('.', ','); }

  return { analyze, body, reps, filtfilt, resample, median, fmt };
})();
if (typeof module !== 'undefined') module.exports = P;

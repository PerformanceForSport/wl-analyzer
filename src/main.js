{
const $ = id => document.getElementById(id);
const v = $('v'), ov = $('ov'), oc = ov.getContext('2d'), stage = $('stage');
const pc = document.createElement('canvas'), pctx = pc.getContext('2d', { willReadFrequently: true });
const KIND = { trh: 'A', prem: 'A', vytah: 'B', nadhod: 'C', drep: 'D', pozdvih: 'E' };
const RVFC = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
const S = { tin: 0, tout: 0, loupe: null, W: 0, H: 0, k: 1, cal: null, track: [], res: null, draw: [], mode: 'idle', tmp: [], busy: false, stop: false, drag: null, url: null };
const fmt = P.fmt;

/* ---------- diagnostický záznam (ukladá sa do databázy artefaktu, číta ho Claude) ---------- */
const VER = '0.6.1';
const SID = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '') + '-' + Math.random().toString(36).slice(2, 6);
const LOG = []; let logDirty = false, dbDoc = null, flushing = false;
function log(ev, data) {
  const e = { t: Math.round(performance.now()) / 1000, ev };
  if (data) for (const k in data) { const x = data[k]; e[k] = typeof x === 'number' ? Math.round(x * 1000) / 1000 : x; }
  LOG.push(e); if (LOG.length > 400) LOG.splice(0, LOG.length - 400); logDirty = true;
}
(async () => {
  try {
    if (!window.claude || !window.claude.use) return;
    const db = await window.claude.use('db'); if (!db) return;
    dbDoc = db.doc('debug/' + SID); log('db', { ok: 1 });
  } catch (e) { log('dberr', { msg: String(e && e.message || e) }); }
})();
async function flush() {
  if (!dbDoc || !logDirty || flushing) return;
  flushing = true; logDirty = false;
  try { await dbDoc.set({ sid: SID, ver: VER, ua: navigator.userAgent, updated: Date.now(), n: LOG.length, events: LOG.slice(-400) }); }
  catch (e) { logDirty = true; }
  flushing = false;
}
setInterval(flush, 2000);
window.addEventListener('error', e => log('jserr', { msg: String(e.message), line: e.lineno, col: e.colno }));
window.addEventListener('unhandledrejection', e => log('promise', { msg: String(e.reason && e.reason.message || e.reason) }));
document.addEventListener('visibilitychange', () => { log('visible', { v: document.visibilityState }); flush(); });
document.addEventListener('click', e => { const b = e.target.closest('button,label,select,input'); if (b) log('click', { id: b.id || (b.textContent || '').trim().slice(0, 24) }); }, true);
document.addEventListener('change', e => { const b = e.target; if (b && b.id && b.id !== 'file') log('set', { id: b.id, val: String(b.type === 'checkbox' ? b.checked : b.value).slice(0, 20) }); }, true);
log('start', { ver: VER, w: innerWidth, h: innerHeight, dpr: devicePixelRatio || 1 });
const dpr = () => window.devicePixelRatio || 1;
{ let hb = performance.now(); setInterval(() => { const n = performance.now(), d = n - hb - 500; hb = n; if (d > 800) log('stall', { ms: d, mode: S.mode, busy: S.busy, vt: v.currentTime }); }, 500); }
['loadedmetadata', 'loadeddata', 'canplay', 'error', 'stalled', 'waiting', 'ended', 'play', 'pause', 'ratechange', 'emptied', 'abort', 'suspend'].forEach(ev => v.addEventListener(ev, () => log('v:' + ev, { vt: v.currentTime, rs: v.readyState, ns: v.networkState, rate: v.playbackRate, err: v.error ? v.error.code + ' ' + (v.error.message || '') : undefined })));

const HINT = {
  idle: '',
  calib1: 'Ručné označenie: posuň video na snímku pred odlepom a ťukni do stredu bližšieho kotúča.',
  calib2: 'Teraz ťukni na vonkajší okraj toho istého kotúča.',
  ready: 'Body kalibrácie môžeš doladiť ťahaním. Potom stlač 2. Analyzovať.',
  run: 'Analyzujem… video beží spomalene, nechaj ho dobehnúť alebo stlač Zastaviť po zachytení.',
  view: 'Hotovo. Krokuj po snímkach, ťukni do grafu alebo na upozornenie, kresli uhly.',
  angle: 'Uhol: ťukni 3 body – koniec, vrchol, koniec (napr. bedro – koleno – členok). Body sa dajú potom ťahať.',
  line: 'Čiara: ťukni 2 body. Ukáže dĺžku v cm a sklon od zvislice.',
  fix: 'Oprava: nájdi snímku, kde bod uletel, potiahni ho na stred kotúča a stlač Sledovať odtiaľto.'
};

function setMode(m) {
  if (S.mode !== m) log('mode', { m });
  S.mode = m; S.tmp = [];
  $('hint').textContent = HINT[m] || '';
  document.querySelectorAll('[data-m]').forEach(b => b.classList.toggle('on', b.dataset.m === m || (b.dataset.m === 'calib1' && m === 'calib2')));
  ov.style.touchAction = ['calib1', 'calib2', 'ready', 'angle', 'line', 'fix'].includes(m) ? 'none' : 'pan-y';
  ui(); draw();
}
function ui() {
  $('run').disabled = !S.cal || !(calR() >= minR()) || S.busy;
  $('stop').hidden = !S.busy;
  $('fix').disabled = !S.track.length || S.busy;
  $('rerun').hidden = S.mode !== 'fix' || S.busy;
  $('calib').disabled = S.busy; $('nextc').hidden = !(S.cands && S.cands.length > 1) || S.busy || S.mode !== 'ready'; $('manual').disabled = S.busy;
  $('prog').hidden = !S.busy;
  $('bodyRun').disabled = S.busy || !S.W;
  if ($('duoAdd')) $('duoAdd').disabled = !S.file || S.busy || S.phase === 'trim';
  if ($('save')) saveUI();
  if ($('retrim')) $('retrim').hidden = !S.orig || S.busy;
  if (S.W) trimUI();
}

/* ---------- video ---------- */
// späť na výber videa
function goHome() {
  const b = $('backBtn'), unsaved = S.res && S.track.length && (!S.proj || S.dirty);
  if (unsaved && b.dataset.sure !== '1') {
    b.dataset.sure = '1'; b.textContent = 'Analýza nie je uložená – naozaj späť?'; b.classList.add('danger');
    setTimeout(() => { b.dataset.sure = ''; b.textContent = '← Iné video'; b.classList.remove('danger'); }, 4000);
    return;
  }
  b.dataset.sure = ''; b.textContent = '← Iné video'; b.classList.remove('danger');
  if (S.duo) Duo.close();
  S.duoState = null; S.duoAuto = null; $('duoRet').hidden = true;
  S.gen = (S.gen || 0) + 1;
  if (S.busy) { S.stop = true; if (S.fin) S.fin(); }
  v.pause(); v.removeAttribute('src'); v.load();
  if (S.url) { URL.revokeObjectURL(S.url); S.url = null; }
  Object.assign(S, { file: null, orig: null, proj: null, projId: null, pending: null, cal: null, track: [], res: null, draw: [], tmp: [], cands: [], dirty: false, phase: 'trim', body: null, bres: null, cmp: null });
  document.body.classList.remove('trimming');
  $('app').hidden = true; $('pick').hidden = false; b.hidden = true;
  $('fname').textContent = ''; $('file').value = '';
  stepsUI(); setMode('idle'); saveUI(); projCount(); window.scrollTo(0, 0);
  log('home', {});
}
$('file').addEventListener('change', e => {
  const f = e.target.files && e.target.files[0]; if (!f) { log('file', { none: 1 }); return; }
  loadFile(f);
});
function loadFile(f, proj, opt) {
  opt = opt || {};
  log('file', { type: f.type, mb: f.size / 1048576, name: (f.name || '').slice(-30), proj: proj ? proj.id : undefined });
  if (S.busy) { S.stop = true; if (S.fin) S.fin(); }
  S.phase = proj || opt.clip || opt.skipTrim ? 'analyze' : 'trim'; S.clipWant = opt.clip ? opt.want : null; S.pendingTrim = opt.trim || null;
  if (!opt.clip && !opt.keepOrig) S.orig = null;
  document.body.classList.toggle('trimming', S.phase === 'trim'); stepsUI(); fit();
  S.gen = (S.gen || 0) + 1; $('backBtn').hidden = false; S.file = f; S.pending = proj || null; S.projId = null; S.proj = null; S.videoId = proj ? proj.videoId : newId('v'); S.videoStored = !!proj;
  $('fname').textContent = proj ? proj.name + (proj.client ? ' · ' + proj.client : '') : (f.name || '');
  saveUI();
  if (S.url) URL.revokeObjectURL(S.url);
  S.url = URL.createObjectURL(f);
  Object.assign(S, { cal: null, track: [], res: null, draw: [], tmp: [], body: null, bres: null, cmp: null });
  v.src = S.url; v.load();
  $('pick').hidden = true; $('app').hidden = false; stepsUI();
  setMode('calib1'); metrics();
  $('hint').textContent = 'Načítavam video…'; $('diag').textContent = '';
}

/* ---------- počítač: pretiahnutie videa a klávesové skratky ---------- */
{
  let depth = 0;
  const isFile = e => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  window.addEventListener('dragenter', e => { if (!isFile(e)) return; e.preventDefault(); depth++; $('drop').hidden = false; });
  window.addEventListener('dragover', e => { if (isFile(e)) e.preventDefault(); });
  window.addEventListener('dragleave', e => { if (!isFile(e)) return; depth = Math.max(0, depth - 1); if (!depth) $('drop').hidden = true; });
  window.addEventListener('drop', e => {
    if (!isFile(e)) return; e.preventDefault(); depth = 0; $('drop').hidden = true;
    const vids = Array.from(e.dataTransfer.files).filter(x => /^video\//.test(x.type) || /\.(mov|mp4|m4v|webm)$/i.test(x.name)), f = vids[0];
    if (vids.length >= 2 && !S.busy) { if (!$('app').hidden) goHome(); if ($('app').hidden) Duo.open(vids); return; }
    if (!f) { $('hint').textContent = 'To nie je video. Pretiahni súbor .mov alebo .mp4.'; return; }
    if (S.busy) { S.stop = true; if (S.fin) S.fin(); }
    loadFile(f);
  });
}
document.addEventListener('keydown', e => {
  const t = e.target, tag = t && t.tagName;
  if (tag === 'INPUT' && t.type !== 'range' && t.type !== 'checkbox' || tag === 'SELECT' || tag === 'TEXTAREA') return;
  if ($('app').hidden) return;
  const k = e.key, mod = e.metaKey || e.ctrlKey;
  const click = id => { const b = $(id); if (b && !b.disabled && !b.hidden) b.click(); };
  if (mod && k.toLowerCase() === 'z') { click('undo'); e.preventDefault(); return; }
  if (mod || e.altKey) return;
  if (k === ' ') { if (tag === 'BUTTON') t.blur(); click('play'); e.preventDefault(); }
  else if (k === 'ArrowLeft' || k === 'ArrowRight') {
    if (S.busy) return;
    const d = k === 'ArrowLeft' ? -1 : 1;
    for (let i = 0; i < (e.shiftKey ? 10 : 1); i++) stepFrame(d);
    e.preventDefault();
  }
  else if (k === 'Enter' && S.phase === 'trim') click('cutGo');
  else if (k === 'i' || k === 'I') click('tin');
  else if (k === 'o' || k === 'O') click('tout');
  else if (k === 'n' || k === 'N') click('calib');
  else if (k === 'a' || k === 'A') click('run');
  else if (k === 'u' || k === 'U') click('angle');
  else if (k === 'l' || k === 'L') click('line');
  else if ((k === 't' || k === 'T') && S.bres) toggleSkel();
  else if (k === 'Escape') { if (['angle', 'line', 'fix'].includes(S.mode)) setMode(S.track.length ? 'view' : (S.cal ? 'ready' : 'calib1')); }
  else return;
  log('key', { k });
});
v.addEventListener('error', () => { $('hint').textContent = 'Toto video sa v prehliadači nedá prehrať. Skús iné video alebo ho ulož ako „Najkompatibilnejšie“ (H.264).'; });
v.addEventListener('loadeddata', () => {
  if (S.mode === 'calib1') $('hint').textContent = HINT.calib1;
  let px = 'OK';
  try { pctx.drawImage(v, 0, 0, pc.width, pc.height); pctx.getImageData(0, 0, 1, 1); } catch (e) { px = 'ZABLOKOVANÉ (' + e.name + ')'; S.pxBlocked = true; }
  $('diag').textContent = `${S.W}×${S.H} · ${fmt(v.duration, 1)} s · snímky: ${RVFC ? 'rVFC' : 'krokovanie'} · čítanie pixelov: ${px} · záznam ${SID}`;
  log('diag', { W: S.W, H: S.H, dur: v.duration, rvfc: RVFC ? 1 : 0, px });
  if (S.pxBlocked) $('hint').textContent = 'Prehliadač nedovolí čítať obraz videa, analýza nepôjde. Pošli mi riadok nižšie.';
  else if (S.pending) restoreProject(S.pending);
  else if (S.phase === 'trim') {
    if (S.pendingTrim) { S.tin = S.pendingTrim.tin; S.tout = S.pendingTrim.tout; S.pendingTrim = null; trimUI(); }
    setMode('idle'); $('hint').textContent = 'Krok 1 – strih: posuň začiatok a koniec na časovej osi (ťahaním okrajov alebo tlačidlami), potom Strihať a pokračovať.';
    seekTo(S.tin + 0.001).then(refresh);
  }
  else {
    // vystrihnuté video začína na kľúčovej snímke pred zvoleným začiatkom: predstih skryjeme
    (async () => {
      if (S.pendingTrim) { S.tin = Math.max(0, S.pendingTrim.tin); S.tout = Math.min(v.duration, S.pendingTrim.tout || v.duration); S.pendingTrim = null; trimUI(); }
      if (S.clipWant) {
        const want = S.clipWant; S.clipWant = null;
        const est = Math.max(0, v.duration - want);
        S.tin = await matchOffset(est); S.tout = Math.min(v.duration, S.tin + want);
        trimUI(); log('clip', { dur: v.duration, est, tin: S.tin });
      }
      await seekTo(S.tin + 0.001); await autoDetect('load');
      if (S.duoAuto) duoAutoRun();
    })();
  }
});
$('newv').addEventListener('click', () => { v.pause(); $('file').value = ''; $('fname').textContent = ''; $('steps').hidden = true; projCount(); $('app').hidden = true; $('pick').hidden = false; });
v.addEventListener('loadedmetadata', () => {
  S.W = v.videoWidth; S.H = v.videoHeight;
  S.k = Math.min(1, 640 / Math.max(S.W, S.H));
  pc.width = Math.round(S.W * S.k); pc.height = Math.round(S.H * S.k);
  S.tin = 0; S.tout = v.duration || 1; trimUI();
  fit();
  try { v.currentTime = 0.001; } catch (_) {}
});
function fit() {
  if (!S.W) return;
  const desk = window.matchMedia('(min-width: 1000px)').matches, por = S.H > S.W * 1.05;
  const trim = document.body.classList.contains('trimming');
  const mh = desk ? Math.max(320, window.innerHeight - (trim ? 330 : por ? 290 : 250)) : Math.max(280, window.innerHeight * (trim ? 0.58 : 0.66));
  // počítač: video na výšku = vlastný úzky stĺpec (graf a výsledky vedľa), na šírku = celá šírka (graf pod ním)
  $('app').classList.toggle('land', desk && !por);
  $('vcol').style.width = desk && por ? Math.max(440, Math.floor(mh * S.W / S.H)) + 'px' : '';
  const pw = $('wrap').clientWidth;
  const w = Math.floor(Math.min(pw, mh * S.W / S.H)), h = Math.round(w * S.H / S.W);
  stage.style.width = w + 'px'; stage.style.height = h + 'px';
  ov.width = Math.round(w * dpr()); ov.height = Math.round(h * dpr());
  draw(); chart();
}
const ro = new ResizeObserver(() => fit()); ro.observe($('wrap'));

/* ---------- strih (úsek na analýzu) ---------- */
const clampT = t => S.phase === 'trim' ? Math.max(0, Math.min((v.duration || 1) - 0.001, t)) : Math.max(S.tin, Math.min(S.tout - 0.001, t));
function trimUI() {
  const d = v.duration || 1, sk = $('seek');
  if (S.phase === 'trim') { sk.min = 0; sk.max = d; } else { sk.min = S.tin; sk.max = S.tout; }
  const full = S.tin <= 0.001 && S.tout >= d - 0.001;
  $('tlbl').textContent = full ? `celé video · ${fmt(d, 2)} s` : `${fmt(S.tin, 2)} – ${fmt(S.tout, 2)} s · dĺžka ${fmt(S.tout - S.tin, 2)} s`;
  $('tsel').style.left = (100 * S.tin / d) + '%'; $('tsel').style.width = (100 * (S.tout - S.tin) / d) + '%';
  $('tclr').disabled = full || S.busy; $('tin').disabled = $('tout').disabled = S.busy;
}
function trimChanged() {
  if (S.cal && (S.cal.t < S.tin - 1e-3 || S.cal.t > S.tout)) { S.cal = null; S.track = []; S.res = null; metrics(); chart(); setMode('calib1'); }
  else if (S.track.length) { S.track = S.track.filter(p => p.t >= S.tin - 1e-3 && p.t <= S.tout + 1e-3); compute(); }
  trimUI(); draw();
}
$('tin').addEventListener('click', () => { v.pause(); const t = v.currentTime; if (t >= S.tout - 0.05) S.tout = v.duration; S.tin = Math.max(0, t); trimChanged(); });
$('tout').addEventListener('click', () => { v.pause(); const t = v.currentTime; if (t <= S.tin + 0.05) S.tin = 0; S.tout = Math.min(v.duration, t + 0.001); trimChanged(); });
$('tclr').addEventListener('click', () => { S.tin = 0; S.tout = v.duration; trimChanged(); });
{
  let dragEdge = null;
  const tAt = e => { const r = $('tbar').getBoundingClientRect(); return Math.max(0, Math.min(v.duration - 0.001, (e.clientX - r.left) / r.width * v.duration)); };
  $('tbar').addEventListener('pointerdown', e => {
    v.pause();
    const r = $('tbar').getBoundingClientRect(), px = t => r.left + t / v.duration * r.width;
    if (S.phase === 'trim') {
      const ds = Math.abs(e.clientX - px(S.tin)), de = Math.abs(e.clientX - px(S.tout));
      if (Math.min(ds, de) < 22) { dragEdge = ds <= de ? 'in' : 'out'; try { $('tbar').setPointerCapture(e.pointerId); } catch (_) {} }
    }
    if (!dragEdge) v.currentTime = tAt(e); else moveEdge(e);
    e.preventDefault();
  });
  const moveEdge = e => {
    const t = tAt(e);
    if (dragEdge === 'in') S.tin = Math.min(t, S.tout - 0.1); else S.tout = Math.max(t, S.tin + 0.1);
    trimUI(); v.currentTime = dragEdge === 'in' ? S.tin : Math.max(S.tin, S.tout - 0.001);
  };
  $('tbar').addEventListener('pointermove', e => { if (dragEdge) moveEdge(e); });
  const up = () => { if (dragEdge) { dragEdge = null; log('trimDrag', { tin: S.tin, tout: S.tout }); } };
  $('tbar').addEventListener('pointerup', up); $('tbar').addEventListener('pointercancel', up);
}

/* ---------- skutočný strih videa (ffmpeg.wasm v zariadení, bez prepočtu obrazu) ---------- */
let FF = null;
// malý šedý náhľad snímky na porovnanie (presný začiatok po strihu)
function grabThumb(ve) {
  ve = ve || v;
  const w = 48, h = Math.max(8, Math.round(48 * (ve.videoHeight || S.H) / (ve.videoWidth || S.W))), c = grabThumb.c || (grabThumb.c = document.createElement('canvas')), x = c.getContext('2d', { willReadFrequently: true });
  c.width = w; c.height = h; x.drawImage(ve, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data, g = new Float32Array(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = d[j] + d[j + 1] + d[j + 2];
  return g;
}
// po strihu začína video na kľúčovej snímke pred zvoleným začiatkom: nájdi snímku zhodnú so začiatkom
async function matchOffset(est) {
  const ref = S.refThumb; S.refThumb = null;
  if (!ref) return est;
  let best = est, bs = Infinity;
  for (let k = -14; k <= 3; k++) {
    const t = est + k / 60; if (t < 0 || t > v.duration - 0.02) continue;
    await seekTo(t);
    const g = grabThumb(); if (g.length !== ref.length) return est;
    let sad = 0; for (let i = 0; i < g.length; i++) sad += Math.abs(g[i] - ref[i]);
    if (sad < bs) { bs = sad; best = t; }
  }
  return best;
}
function loadScript(src) { return new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = src; sc.onload = res; sc.onerror = () => rej(new Error('script ' + src)); document.head.appendChild(sc); }); }
async function getFF(status) {
  if (FF) return FF;
  const base = new URL('ffmpeg/', location.href).href;
  if (!window.FFmpegWASM) await loadScript(base + 'ffmpeg.js');
  const ff = new window.FFmpegWASM.FFmpeg();
  ff.on('log', ({ message }) => { if (/error|invalid/i.test(message)) log('fflog', { m: message.slice(0, 120) }); });
  status('Pripravujem strihanie (prvýkrát sa sťahuje asi 10 MB, potom je v zariadení)…');
  await ff.load({ coreURL: base + 'ffmpeg-core.js', wasmURL: base + 'ffmpeg-core.wasm' });
  FF = ff; return ff;
}
// vystrihne úsek bez prekódovania (rýchlo, bez straty kvality); začiatok padne na kľúčovú snímku pred tin
async function ffCut(ff, file, tin, tout) {
  const ext = (/\.(mov|mp4|m4v)$/i.exec(file.name || '') || [, 'mov'])[1].toLowerCase(), inN = 'in.' + ext, outN = 'out.' + ext;
  await ff.writeFile(inN, new Uint8Array(await file.arrayBuffer()));
  const rc = await ff.exec(['-ss', tin.toFixed(3), '-to', tout.toFixed(3), '-i', inN, '-map', '0:v:0', '-an', '-c', 'copy', '-avoid_negative_ts', 'make_zero', '-movflags', '+faststart', outN]);
  if (rc !== 0) throw new Error('ffmpeg ' + rc);
  const data = await ff.readFile(outN);
  try { await ff.deleteFile(inN); await ff.deleteFile(outN); } catch (_) {}
  if (!data || data.length < 1000) throw new Error('prázdny výsledok');
  const base = (file.name || 'video').replace(/\.[^.]+$/, '');
  return new File([data], `${base}_strih_${fmt(tin, 1)}-${fmt(tout, 1)}s.${ext}`, { type: file.type || (ext === 'mov' ? 'video/quicktime' : 'video/mp4') });
}
async function doCut() {
  const d = v.duration, full = S.tin <= 0.05 && S.tout >= d - 0.05;
  const want = S.tout - S.tin;
  if (full) { log('cut', { full: 1 }); enterAnalysis(); return; }
  const btns = ['cutGo', 'cutAll', 'tin', 'tout', 'tclr'].map($);
  btns.forEach(b => b.disabled = true);
  const status = t => { $('hint').textContent = t; };
  const a = performance.now(), gen = S.gen;
  try {
    if (S.file.size > 600 * 1048576) throw new Error('video je príliš veľké na strih v zariadení');
    await seekTo(S.tin + 0.001); S.refThumb = grabThumb();
    const ff = await getFF(status);
    status('Strihám video…');
    const clip = await ffCut(ff, S.file, S.tin, S.tout);
    if (gen !== S.gen) { log('cut', { aborted: 1 }); return; }
    log('cut', { ms: performance.now() - a, inMB: S.file.size / 1048576, outMB: clip.size / 1048576, want });
    S.orig = { file: S.file, tin: S.tin, tout: S.tout };
    loadFile(clip, null, { clip: true, want, keepOrig: true });
    $('hint').textContent = `Vystrihnuté: ${fmt(want, 2)} s (${fmt(clip.size / 1048576, 1)} MB namiesto ${fmt(S.orig.file.size / 1048576, 1)} MB). Hľadám kotúč…`;
  } catch (e) {
    if (gen !== S.gen) return;
    log('cutErr', { msg: String(e && e.message || e) });
    status(/^script/.test(e && e.message || '') ? 'Skutočný strih je dostupný v aplikácii (performanceforsport.github.io/wl-analyzer). Tu pokračujem so zvoleným úsekom v pôvodnom videu.' : 'Video sa nepodarilo vystrihnúť (' + (e && e.message || 'chyba') + '). Pokračujem so zvoleným úsekom v pôvodnom videu.');
    enterAnalysis();
  } finally { btns.forEach(b => b.disabled = false); trimUI(); }
}
function stepsUI() {
  const t = S.phase === 'trim'; $('steps').hidden = $('app').hidden;
  $('st1').className = t ? 'on' : 'done'; $('st2').className = t ? '' : 'on';
}
function enterAnalysis() {
  S.phase = 'analyze'; document.body.classList.remove('trimming'); stepsUI(); fit();
  seekTo(S.tin + 0.001).then(() => autoDetect('cut'));
}
$('cutGo').addEventListener('click', doCut);
$('cutAll').addEventListener('click', () => { S.tin = 0; S.tout = v.duration; trimUI(); enterAnalysis(); });
$('retrim').addEventListener('click', () => { if (!S.orig) return; v.pause(); const o = S.orig; loadFile(o.file, null, { trim: { tin: o.tin, tout: o.tout } }); });

function seekTo(t) {
  return new Promise(res => {
    let done = false;
    const end = () => { if (done) return; done = true; v.removeEventListener('seeked', end); res(); };
    v.addEventListener('seeked', end);
    setTimeout(end, 1500);
    v.currentTime = Math.max(0, Math.min((v.duration || 0) - 0.001, t));
  });
}
const times = () => S.track.map(p => p.t);
function stepFrame(dir) {
  v.pause();
  const t = v.currentTime, ts = times();
  let nt = null;
  if (ts.length) {
    if (dir > 0) nt = ts.find(x => x > t + 1e-4);
    else for (let i = ts.length - 1; i >= 0; i--) if (ts[i] < t - 1e-4) { nt = ts[i]; break; }
  }
  if (nt == null) nt = t + dir / 30;
  v.currentTime = clampT(nt + 0.0005);
}
$('prev').addEventListener('click', () => stepFrame(-1));
$('next').addEventListener('click', () => stepFrame(1));
$('play').addEventListener('click', () => {
  if (S.busy) return;
  if (v.paused) { if (S.phase !== 'trim' && (v.currentTime < S.tin || v.currentTime >= S.tout - 0.01)) v.currentTime = S.tin + 0.0005; v.playbackRate = +$('prate').value; v.play().catch(() => {}); loop(); }
  else v.pause();
});
v.addEventListener('play', () => { $('play').textContent = '❚❚'; });
v.addEventListener('pause', () => { $('play').textContent = '▶︎'; });
function loop() {
  if (v.paused || S.busy) return;
  if (S.phase !== 'trim' && v.currentTime >= S.tout) { v.pause(); v.currentTime = S.tout - 0.001; return; }
  refresh();
  if (RVFC) v.requestVideoFrameCallback(loop); else requestAnimationFrame(loop);
}
$('seek').addEventListener('input', e => { v.pause(); v.currentTime = clampT(+e.target.value); });
v.addEventListener('seeked', refresh);
v.addEventListener('timeupdate', () => { if (v.paused) refresh(); });
function refresh() {
  const t0 = S.res ? S.res.T[0] : 0;
  $('tm').textContent = fmt(v.currentTime - t0, 3) + ' s';
  if (!S.busy) $('seek').value = v.currentTime;
  $('tpos').style.left = (100 * v.currentTime / (v.duration || 1)) + '%';
  draw(); chart();
}

/* ---------- body na plátne ---------- */
function evPt(e) {
  const r = ov.getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width * S.W, y: (e.clientY - r.top) / r.height * S.H };
}
function nearestIdx(t) {
  const tr = S.track; if (!tr.length) return -1;
  let lo = 0, hi = tr.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (tr[m].t < t) lo = m; else hi = m; }
  return Math.abs(tr[lo].t - t) <= Math.abs(tr[hi].t - t) ? lo : hi;
}
const minR = () => 0.02 * Math.min(S.W || 1000, S.H || 1000);
function calR() { return S.cal ? Math.hypot(S.cal.ex - S.cal.cx, S.cal.ey - S.cal.cy) : 0; }
function handles() {
  const h = [], c = S.cal;
  if (c && S.mode === 'ready') {
    h.push({ x: c.cx, y: c.cy, set: p => { c.ex += p.x - c.cx; c.ey += p.y - c.cy; c.cx = p.x; c.cy = p.y; c.r = calR(); } });
    h.push({ x: c.ex, y: c.ey, set: p => { c.ex = p.x; c.ey = p.y; c.r = calR(); } });
  }
  if (S.mode === 'fix') {
    const i = nearestIdx(v.currentTime);
    if (i >= 0) { const q = S.track[i]; h.push({ x: q.x, y: q.y, set: p => { q.x = p.x; q.y = p.y; q.s = 1; } }); }
  }
  if (S.mode === 'view' || S.mode === 'angle' || S.mode === 'line') for (const d of S.draw) for (const q of d.pts) h.push({ x: q.x, y: q.y, set: p => { q.x = p.x; q.y = p.y; } });
  return h;
}
ov.addEventListener('pointerdown', e => {
  if (!S.W || S.busy) return;
  const p = evPt(e), tol = 24 * S.W / ov.getBoundingClientRect().width;
  let best = null, bd = tol;
  for (const h of handles()) { const d = Math.hypot(h.x - p.x, h.y - p.y); if (d < bd) { bd = d; best = h; } }
  if (best) { S.drag = best; try { ov.setPointerCapture(e.pointerId); } catch (_) {} e.preventDefault(); return; }
  if (S.mode === 'calib1') { log('cal1', { x: p.x, y: p.y, vt: v.currentTime }); v.pause(); if (v.currentTime < S.tin || v.currentTime > S.tout) v.currentTime = clampT(v.currentTime); S.cal = { cx: p.x, cy: p.y, ex: p.x, ey: p.y, r: 0, t: v.currentTime }; setMode('calib2'); }
  else if (S.mode === 'calib2') {
    log('cal2', { x: p.x, y: p.y, r: Math.hypot(p.x - S.cal.cx, p.y - S.cal.cy) });
    if (Math.hypot(p.x - S.cal.cx, p.y - S.cal.cy) < minR()) { $('hint').textContent = 'Toto je príliš blízko stredu. Ťukni na vonkajší okraj kotúča (žltý/farebný okraj, nie stred).'; return; }
    S.cal.ex = p.x; S.cal.ey = p.y; S.cal.r = calR(); setMode('ready');
  }
  else if (S.mode === 'angle' || S.mode === 'line') {
    S.tmp.push(p);
    if (S.tmp.length === (S.mode === 'angle' ? 3 : 2)) { S.draw.push({ type: S.mode, pts: S.tmp }); S.tmp = []; }
    draw();
  }
});
ov.addEventListener('pointermove', e => { if (!S.drag) return; const p = evPt(e); S.drag.set(p); S.loupe = p; draw(); });
const endDrag = () => { if (!S.drag) return; S.drag = null; S.loupe = null; if (S.cal) log('drag', { mode: S.mode, r: calR() });
  if (S.mode === 'ready' && S.cal && calR() < minR()) $('hint').textContent = 'Kruh kotúča je príliš malý – potiahni žltý bod na vonkajší okraj kotúča.'; if ((S.mode === 'ready' || S.mode === 'fix') && S.track.length) compute(); ui(); draw(); };
ov.addEventListener('pointerup', endDrag); ov.addEventListener('pointercancel', endDrag);

['angle', 'line', 'fix'].forEach(id => $(id).addEventListener('click', () => { v.pause(); setMode(S.mode === id ? (S.track.length ? 'view' : (S.cal ? 'ready' : 'calib1')) : id); }));
$('undo').addEventListener('click', () => { if (S.tmp.length) S.tmp.pop(); else S.draw.pop(); draw(); });
$('clr').addEventListener('click', () => { S.draw = []; S.tmp = []; draw(); });

/* ---------- automatická detekcia kotúča (kruhy podľa hrán, Hough s gradientom) ---------- */
const dcv = document.createElement('canvas'), dctx = dcv.getContext('2d', { willReadFrequently: true });
function detectPlates(top, ve) {
  ve = ve || v;
  const VW = ve === v ? S.W : ve.videoWidth, VH = ve === v ? S.H : ve.videoHeight;
  const k = Math.min(1, 640 / Math.max(VW, VH)), W = Math.max(32, Math.round(VW * k)), H = Math.max(32, Math.round(VH * k)), N = W * H;
  dcv.width = W; dcv.height = H; dctx.drawImage(ve, 0, 0, W, H);
  const d = dctx.getImageData(0, 0, W, H).data;
  let g = new Float32Array(N), t = new Float32Array(N);
  for (let i = 0, j = 0; i < N; i++, j += 4) g[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
  const K = [1, 4, 6, 4, 1];   // rozmazanie 5×5 proti šumu
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let a = 0; for (let q = -2; q <= 2; q++) a += K[q + 2] * g[y * W + Math.min(W - 1, Math.max(0, x + q))]; t[y * W + x] = a / 16; }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let a = 0; for (let q = -2; q <= 2; q++) a += K[q + 2] * t[Math.min(H - 1, Math.max(0, y + q)) * W + x]; g[y * W + x] = a / 16; }
  const gx = new Float32Array(N), gy = new Float32Array(N), mg = new Float32Array(N); let mmax = 0;
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    const a = g[i - W - 1], b = g[i - W], c = g[i - W + 1], e = g[i - 1], f = g[i + 1], h = g[i + W - 1], l = g[i + W], m = g[i + W + 1];
    const sx = (c + 2 * f + m) - (a + 2 * e + h), sy = (h + 2 * l + m) - (a + 2 * b + c);
    gx[i] = sx; gy[i] = sy; mg[i] = Math.hypot(sx, sy); if (mg[i] > mmax) mmax = mg[i];
  }
  if (mmax <= 0) return [];
  const hb = new Uint32Array(256); for (let i = 0; i < N; i++) hb[Math.min(255, Math.floor(mg[i] / mmax * 255))]++;
  let acc = 0, tb = 255; for (let b = 0; b < 256; b++) { acc += hb[b]; if (acc >= 0.9 * N) { tb = b; break; } }
  const thr = (tb + 1) / 255 * mmax, ex = [], ey = [], eu = [], ev = [];
  for (let i = 0; i < N; i++) if (mg[i] > thr) { ex.push(i % W); ey.push((i / W) | 0); eu.push(gx[i] / mg[i]); ev.push(gy[i] / mg[i]); }
  const md = Math.min(W, H), rmin = Math.max(4, Math.round(0.05 * md)), rmax = Math.round(0.32 * md), A = new Float32Array(N);
  for (let e = 0; e < ex.length; e++) for (let r = rmin; r <= rmax; r++) for (const sg of [1, -1]) {
    const cx = Math.round(ex[e] + sg * eu[e] * r), cy = Math.round(ey[e] + sg * ev[e] * r);
    if (cx >= 0 && cy >= 0 && cx < W && cy < H) A[cy * W + cx]++;
  }
  for (let y = 0; y < H; y++) { let a = 0; for (let x = 0; x < W; x++) { a += A[y * W + x] - (x >= 5 ? A[y * W + x - 5] : 0); t[y * W + x] = a; } }
  for (let x = 0; x < W; x++) { let a = 0; for (let y = 0; y < H; y++) { a += t[y * W + x] - (y >= 5 ? t[(y - 5) * W + x] : 0); A[y * W + x] = a / 25; } }
  const out = [];
  for (let c = 0; c < (top || 5) * 3; c++) {
    let bi = 0; for (let i = 1; i < N; i++) if (A[i] > A[bi]) bi = i;
    const vv = A[bi]; if (!(vv > 0)) break;
    const X = Math.max(0, bi % W - 2), Y = Math.max(0, ((bi / W) | 0) - 2);   // -2: vyrovnanie posunu kĺzavého súčtu 5×5
    for (let y = Math.max(0, Y - rmin); y <= Math.min(H - 1, Y + rmin); y++) for (let x = Math.max(0, X - rmin); x <= Math.min(W - 1, X + rmin); x++) if ((x - X) ** 2 + (y - Y) ** 2 <= rmin * rmin) A[y * W + x] = 0;
    // polomer zvlášť zvisle (hore/dole) a vodorovne; natočený kotúč je elipsa, skutočný polomer = väčšia poloos
    const hv = new Float64Array(rmax + 3), hh = new Float64Array(rmax + 3);
    for (let e = 0; e < ex.length; e++) {
      const dx = ex[e] - X, dy = ey[e] - Y, dd = Math.hypot(dx, dy); if (dd < rmin || dd > rmax) continue;
      if (Math.abs((dx * eu[e] + dy * ev[e]) / dd) > 0.85) (Math.abs(dy) >= Math.abs(dx) ? hv : hh)[Math.round(dd)]++;
    }
    const peak = hs => { let br = rmin, bs = -1; for (let r = rmin; r <= rmax; r++) { const sm = hs[r - 1] + hs[r] + hs[r + 1]; if (sm > bs) { bs = sm; br = r; } } return [br, bs]; };
    const both = hv.map((q, i) => q + hh[i]), [r0, s0] = peak(both), [rv, sv] = peak(hv), [rh, sh] = peak(hh);
    const near = q => Math.abs(q - r0) <= 0.15 * r0;
    let br = r0; if (near(rv) && sv > 0.15 * s0) br = Math.max(br, rv); if (near(rh) && sh > 0.15 * s0) br = Math.max(br, rh);
    const cov = s0 / (2 * Math.PI * r0);
    // 0,98: hrana po Sobelovi a zaokrúhlení vychádza o ~2 % ďalej (overené na videách so známym polomerom)
    out.push({ x: X / k, y: Y / k, r: 0.98 * br / k, rv: rv / k, rh: rh / k, votes: vv, cov, score: vv * cov });
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, top || 5);
}
function useCand(i) {
  const c = S.cands[i]; if (!c) return;
  S.ci = i; S.cal = { cx: c.x, cy: c.y, ex: c.x, ey: c.y - c.r, r: c.r, t: v.currentTime, auto: true };
  S.track = []; S.res = null; metrics(); chart();
  setMode('ready');
  $('hint').textContent = `Kotúč nájdený automaticky (${i + 1}. z ${S.cands.length}). Ak nesedí, stlač Iný kotúč, potiahni body alebo ho označ ručne. Potom 2. Analyzovať.`;
  ui();
}
async function autoDetect(reason) {
  if (!S.W || S.busy || S.pxBlocked) return;
  v.pause();
  const a = performance.now();
  try { S.cands = detectPlates(5); } catch (e) { log('deterr', { msg: String(e.message) }); S.cands = []; }
  log('detect', { why: reason, vt: v.currentTime, ms: performance.now() - a, n: S.cands.length, best: S.cands[0] ? [Math.round(S.cands[0].x), Math.round(S.cands[0].y), Math.round(S.cands[0].r), Math.round(S.cands[0].score)] : null });
  if (S.cands.length) useCand(0);
  else { setMode('calib1'); $('hint').textContent = 'Kotúč sa nepodarilo nájsť automaticky. Označ ho ručne: ťukni do stredu kotúča, potom na jeho okraj.'; }
}
$('calib').addEventListener('click', () => { autoDetect('button'); });
$('nextc').addEventListener('click', () => { if (S.cands && S.cands.length) useCand(((S.ci || 0) + 1) % S.cands.length); });
$('manual').addEventListener('click', () => { v.pause(); setMode('calib1'); });

/* ---------- sledovanie činky (normalizovaná korelácia) ---------- */
function gray() {
  pctx.drawImage(v, 0, 0, pc.width, pc.height);
  const d = pctx.getImageData(0, 0, pc.width, pc.height).data, g = new Float32Array(pc.width * pc.height);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
  return g;
}
// Sledovanie zo snímky na snímku vo farbe (RGB): vzor = okolie stredu kotúča (polomer 0,5 r) z predošlej snímky.
// Zvládne otočenie osi, rozmazanie aj natočenie kotúča do elipsy, lebo sa medzi snímkami mení len trochu.
function frameRGB() { pctx.drawImage(v, 0, 0, pc.width, pc.height); return pctx.getImageData(0, 0, pc.width, pc.height).data; }
function patchRGB(d, cx, cy, h) {
  const W = pc.width, H = pc.height, n = 2 * h + 1, p = new Float32Array(n * n * 3), x0 = Math.round(cx), y0 = Math.round(cy);
  let k = 0;
  for (let j = -h; j <= h; j++) {
    const yy = Math.min(H - 1, Math.max(0, y0 + j));
    for (let i = -h; i <= h; i++) { const xx = Math.min(W - 1, Math.max(0, x0 + i)), o = (yy * W + xx) * 4; p[k++] = d[o]; p[k++] = d[o + 1]; p[k++] = d[o + 2]; }
  }
  return p;
}
function nccRGB(d, T, h, cx, cy, st) {
  const W = pc.width, H = pc.height, n = 2 * h + 1;
  let a0s = 0, a1s = 0, a2s = 0, b0s = 0, b1s = 0, b2s = 0, aa = 0, bb = 0, ab = 0, c = 0;
  for (let j = -h; j <= h; j += st) {
    const yy = cy + j; if (yy < 0 || yy >= H) continue;
    const row = yy * W, tr = (j + h) * n + h;
    for (let i = -h; i <= h; i += st) {
      const xx = cx + i; if (xx < 0 || xx >= W) continue;
      const o = (row + xx) * 4, t = (tr + i) * 3;
      const a0 = d[o], a1 = d[o + 1], a2 = d[o + 2], b0 = T[t], b1 = T[t + 1], b2 = T[t + 2];
      a0s += a0; a1s += a1; a2s += a2; b0s += b0; b1s += b1; b2s += b2;
      aa += a0 * a0 + a1 * a1 + a2 * a2; bb += b0 * b0 + b1 * b1 + b2 * b2; ab += a0 * b0 + a1 * b1 + a2 * b2; c++;
    }
  }
  if (c < 9) return -1;
  const va = aa - (a0s * a0s + a1s * a1s + a2s * a2s) / c, vb = bb - (b0s * b0s + b1s * b1s + b2s * b2s) / c;
  if (va < 1e-3 || vb < 1e-3) return 0;
  return (ab - (a0s * b0s + a1s * b1s + a2s * b2s) / c) / Math.sqrt(va * vb);
}
function trackFrame(d, st) {
  const lim = st.S * 0.7, cl = q => Math.max(-lim, Math.min(lim, q));
  const px = Math.round(st.x + cl(st.vx)), py = Math.round(st.y + cl(st.vy));
  let best = -2, bx = px, by = py;
  for (let dy = -st.S; dy <= st.S; dy += 2) for (let dx = -st.S; dx <= st.S; dx += 2) {
    const s = nccRGB(d, st.T, st.h, px + dx, py + dy, 2); if (s > best) { best = s; bx = px + dx; by = py + dy; }
  }
  const cx = bx, cy = by; best = -2;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const s = nccRGB(d, st.T, st.h, cx + dx, cy + dy, 1); if (s > best) { best = s; bx = cx + dx; by = cy + dy; }
  }
  const f = (dx, dy) => nccRGB(d, st.T, st.h, bx + dx, by + dy, 1);
  const sub = (a, b, c) => { const q = a - 2 * b + c; return q < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / q)) : 0; };
  const nx = bx + sub(f(-1, 0), best, f(1, 0)), ny = by + sub(f(0, -1), best, f(0, 1));
  st.vx = nx - st.x; st.vy = ny - st.y; st.x = nx; st.y = ny;
  if (best > 0.5 && best < 0.9) st.T = patchRGB(d, nx, ny, st.h); // obnov vzor, až keď prestane sedieť (bez postupného posunu)
  return best;
}

async function analyzeFrom(t0, start) {
  log('analyze', { t0, x: start.x, y: start.y, r: calR(), tin: S.tin, tout: S.tout, rate: +$('arate').value, k: S.k, pw: pc.width, ph: pc.height });
  S.busy = true; S.stop = false; setMode('run'); ui();
  v.pause();
  await seekTo(t0);
  // rozlíšenie sledovania: polomer kotúča ≈ 60 px (rýchlejšie pri 4K, rovnako presné)
  S.k = Math.min(1, 640 / Math.max(S.W, S.H), 60 / Math.max(1, calR()));
  pc.width = Math.max(16, Math.round(S.W * S.k)); pc.height = Math.max(16, Math.round(S.H * S.k));
  const rp = calR() * S.k;
  const st = { x: start.x * S.k, y: start.y * S.k, vx: 0, vy: 0, rp, h: Math.max(5, Math.round(rp * 0.5)), S: Math.max(8, Math.min(48, Math.round(rp * 0.7))) };
  let g;
  try { g = frameRGB(); } catch (e) { S.busy = false; setMode('ready'); $('hint').textContent = 'Prehliadač nedovolí čítať obraz videa: ' + e.name + '. Pošli mi riadok nižšie.'; return; }
  st.T = patchRGB(g, st.x, st.y, st.h);
  if (rp < 12) log('small', { rp });
  S.track = S.track.filter(p => p.t < t0 - 1e-4);
  S.track.push({ t: t0, x: start.x, y: start.y, s: 1 });
  let last = t0, lost = 0;
  const bar = $('prog').firstElementChild;
  const push = (t, s) => {
    S.track.push({ t, x: st.x / S.k, y: st.y / S.k, s });
    lost = s < 0.35 ? lost + 1 : 0;
    bar.style.width = (100 * (t - t0) / Math.max(0.01, S.tout - t0)).toFixed(1) + '%';
    $('seek').value = t; draw();
  };
  S.err = null;
  let wall = performance.now(), nudged = false, nfr = 0, ms = 0;
  await new Promise(res => {
    let done = false, dog = 0;
    const fin = () => { if (done) return; done = true; log('fin', { n: nfr, stop: S.stop ? 1 : 0, lost, err: S.err || undefined, vt: v.currentTime, ended: v.ended ? 1 : 0 }); clearInterval(dog); S.fin = null; v.removeEventListener('ended', fin); v.pause(); res(); };
    S.fin = fin;
    v.addEventListener('ended', fin);
    const step = t => {
      const a = performance.now(); g = frameRGB(); const sc = trackFrame(g, st); push(t, sc); last = t; nfr++; const dt = performance.now() - a; ms += dt; wall = performance.now();
      if (nfr % 10 === 1 || sc < 0.5 || dt > 80) log('frame', { n: nfr, mt: t, ms: dt, sc, x: st.x / S.k, y: st.y / S.k });
      $('hint').textContent = `Analyzujem… ${fmt(t - t0, 2)} s z ${fmt(S.tout - t0, 2)} s · ${nfr} snímok · ${fmt(ms / nfr, 0)} ms/snímka`;
    };
    dog = setInterval(() => {
      const idle = performance.now() - wall;
      if (idle > 2500 && !nudged) { nudged = true; log('dog', { idle, paused: v.paused, rs: v.readyState, vt: v.currentTime }); v.play().catch(e => log('playerr', { msg: String(e.message) })); }
      if (idle > 6000) { S.err = 'Prehliadač prestal posielať snímky (stojí na ' + fmt(v.currentTime, 2) + ' s, paused=' + v.paused + ', readyState=' + v.readyState + ').'; fin(); }
    }, 500);
    if (RVFC) {
      const cb = (now, md) => {
        if (done) return;
        if (S.stop || lost > 12) { fin(); return; }
        try { const t = md.mediaTime; if (t >= S.tout) { fin(); return; } if (t > last + 1e-4) step(t); }
        catch (e) { S.err = 'Chyba pri čítaní snímky: ' + e.name + ' – ' + e.message; fin(); return; }
        v.requestVideoFrameCallback(cb);
      };
      v.requestVideoFrameCallback(cb);
      v.playbackRate = +$('arate').value;
      v.play().catch(e => { log('playerr', { msg: String(e.message), rate: v.playbackRate }); v.playbackRate = 1; v.play().catch(e2 => { log('playerr2', { msg: String(e2.message) }); fin(); }); });
    } else {
      (async () => {
        const dt = 1 / 30;
        try { while (!S.stop && lost <= 12 && last + dt < S.tout) { await seekTo(last + dt); step(last + dt); } }
        catch (e) { S.err = 'Chyba pri čítaní snímky: ' + e.name + ' – ' + e.message; }
        fin();
      })();
    }
  });
  S.busy = false;
  compute();
  setMode('view');
  if (lost > 12) $('hint').textContent = 'Sledovanie sa zastavilo: kotúč sa stratil. Použi Opraviť bod a Sledovať odtiaľto.';
  if (S.err) { $('hint').textContent = S.err; $('diag').textContent += ' · ' + S.err; }
  if (nfr) $('diag').textContent = $('diag').textContent.replace(/ · analýza:.*$/, '') + ` · analýza: ${nfr} snímok, ${fmt(ms / nfr, 0)} ms/snímka`;
  await seekTo(t0 + 0.0005); refresh();
}
$('run').addEventListener('click', async () => {
  if (!S.cal) return;
  S.track = []; S.body = null; S.bres = null;
  await analyzeFrom(S.cal.t, { x: S.cal.cx, y: S.cal.cy });
  if ($('bodyOn').checked && S.res && !S.stop) trackBody();
});
$('stop').addEventListener('click', () => { S.stop = true; S.duoAuto = null; if (S.fin) S.fin(); });
$('rerun').addEventListener('click', () => {
  const i = nearestIdx(v.currentTime); if (i < 0) return;
  const q = S.track[i]; analyzeFrom(q.t, { x: q.x, y: q.y });
});

/* ---------- telo vzpierača (MediaPipe Pose, beží v zariadení) ---------- */
const JI = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32];
let poseP = null;
function getPose(status) {
  return poseP || (poseP = (async () => {
    status('Načítavam model postavy (prvýkrát asi 11 MB, potom je v zariadení)…');
    if (!window.Pose) await loadScript('pose/pose.js');
    const ps = new Pose({ locateFile: f => 'pose/' + f });
    ps.setOptions({ modelComplexity: 1, smoothLandmarks: false, enableSegmentation: false, minDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });
    await ps.initialize();
    return ps;
  })().catch(e => { poseP = null; throw e; }));
}
async function trackBody() {
  if (S.busy || !S.W) return;
  const t0 = S.res ? Math.max(S.tin, S.res.T[0] - 0.2) : S.tin, t1 = S.tout;
  const gen = S.gen;
  S.busy = true; S.stop = false; ui();
  const bar = $('prog').firstElementChild; bar.style.width = '0%';
  let ps;
  try { ps = await getPose(t => { $('hint').textContent = t; }); }
  catch (e) {
    S.busy = false; ui(); log('poseErr', { msg: String(e && e.message || e) });
    $('hint').textContent = 'Model postavy sa nepodarilo načítať (' + (e && e.message || e) + '). Sledovanie tela funguje v aplikácii performanceforsport.github.io/wl-analyzer a potrebuje pri prvom použití internet.';
    return;
  }
  const fs = S.res ? S.res.m.fs : 30, step = 1 / Math.min(30, Math.max(10, fs)), N = Math.floor((t1 - t0) / step) + 1;
  const bc = document.createElement('canvas'), kk = Math.min(1, 720 / Math.max(S.W, S.H));
  bc.width = Math.round(S.W * kk); bc.height = Math.round(S.H * kk);
  const bx = bc.getContext('2d');
  let res = null; ps.onResults(r => { res = r; });
  const F = []; let miss = 0; const a = performance.now();
  log('body', { t0, t1, N, step });
  try {
    for (let i = 0; i < N && !S.stop && gen === S.gen; i++) {
      const t = t0 + i * step;
      await seekTo(t + 0.0005);
      bx.drawImage(v, 0, 0, bc.width, bc.height); res = null;
      await ps.send({ image: bc });
      const L = res && res.poseLandmarks;
      F.push({ t: +t.toFixed(4), p: L ? JI.map(j => [Math.round(L[j].x * S.W), Math.round(L[j].y * S.H), +(L[j].visibility || 0).toFixed(2)]) : null });
      if (!L) miss++;
      bar.style.width = (100 * (i + 1) / N).toFixed(1) + '%';
      $('hint').textContent = `Sledujem telo… ${i + 1}/${N} snímok · ${fmt((performance.now() - a) / (i + 1), 0)} ms/snímka`;
    }
  } catch (e) { log('poseErr', { msg: String(e && e.message || e) }); $('hint').textContent = 'Chyba pri sledovaní tela: ' + (e && e.message || e); }
  S.busy = false;
  if (gen !== S.gen) return;
  const ms = (performance.now() - a) / Math.max(1, F.length);
  log('bodyDone', { n: F.length, miss, ms });
  if (F.length - miss >= 6) {
    S.body = { v: 1, step, F };
    compute(); setMode('view');
    $('hint').textContent = `Hotovo: činka aj telo. Kostra a uhly sú na videu, uhly v grafe (Graf: Telo).${miss ? ' Na ' + miss + ' snímkach sa postava nenašla.' : ''}`;
    $('diag').textContent = $('diag').textContent.replace(/ · telo:.*$/, '') + ` · telo: ${F.length} snímok, ${fmt(ms, 0)} ms/snímka`;
  } else { ui(); $('hint').textContent = 'Postava sa na videu nenašla. Vzpierač musí byť celý v zábere, zboku.'; }
  await seekTo((S.res ? S.res.T[0] : S.tin) + 0.0005); refresh();
}
$('bodyRun').addEventListener('click', () => trackBody());
// telo je ďalej od kamery ako kotúč → dĺžky na tele väčšie, ako ukazuje mierka kotúča
function depthK(W, H, r, plateMm) {
  if (W == null) { W = S.W; H = S.H; r = calR(); plateMm = +$('plate').value || 450; }
  if (!(r > 3)) return 1;
  const f = Math.max(W, H) / 2 / Math.tan(35 * Math.PI / 180); // telefón ≈ 70° zorný uhol na dlhšej strane
  const D = f * (plateMm / 1000) / (2 * r);
  return Math.min(1.4, Math.max(1, (D + 0.55) / D));
}
function barYAt(t) {
  const tr = S.track; if (tr.length < 2) return null;
  const i = nearestIdx(t); return Math.abs(tr[i].t - t) < 0.08 ? tr[i].y : null;
}

/* ---------- výpočet ---------- */
function compute() {
  if (!S.cal || S.track.length < 6) { S.res = null; S.bres = null; metrics(); chart(); return; }
  const tr = S.track.slice().sort((a, b) => a.t - b.t);
  log('compute', { n: tr.length, cal: !!S.cal });
  S.res = P.analyze(tr, { r: calR(), cx: S.cal.cx, cy: S.cal.cy, dir: +$('facing').value, plateMm: +$('plate').value || 450, fromFloor: $('floor').checked, cutoff: 12, kind: KIND[$('kind').value], barKg: +$('barkg').value || 0, bodyKg: +$('bodykg').value || 0, heightCm: +$('hcm').value || 0 });
  if (S.res) log('res', { kg: +$('barkg').value || 0, pmax: S.res.m.pmax, vmax: S.res.m.vmax, ymax: S.res.m.ymax, fs: S.res.m.fs, drop: S.res.m.drop, warn: S.res.warn.length });
  S.bres = null;
  if (S.body) {
    const R = S.res, m = R && R.m;
    S.bres = P.body(S.body, { scale: R ? R.scale : (S.cal && calR() > 3 ? (+$('plate').value || 450) / 1000 / (2 * calR()) : 0), depthK: depthK(), dir: m ? m.dir : 1, kind: KIND[$('kind').value],
      ev: R ? { tStart: R.T[m.iStart], tYmax: R.T[m.iYmax], tVmax: R.T[m.iVmax], tCatch: m.iCatch != null ? R.T[m.iCatch] : null } : {}, barY: barYAt });
    if (S.bres && R) R.warn = R.warn.filter(w => !w.body).concat(S.bres.warn.map(w => Object.assign({}, w, { t: S.bres.T[w.i] })));
  }
  if (S.proj && S.res) S.dirty = true;
  metrics(); chart(); draw();
}
$('kind').addEventListener('change', () => { const k = KIND[$('kind').value]; $('floor').checked = !(k === 'C' || k === 'D'); compute(); });
['facing', 'floor', 'plate', 'barkg', 'bodykg', 'hcm'].forEach(id => $(id).addEventListener('change', () => { store(); compute(); }));
// zapamätať údaje o vzpieračovi na tomto zariadení
function store() { try { localStorage.setItem('wla-inputs', JSON.stringify({ barkg: $('barkg').value, bodykg: $('bodykg').value, hcm: $('hcm').value, plate: $('plate').value })); } catch (_) {} }
try { const q = JSON.parse(localStorage.getItem('wla-inputs') || '{}'); for (const k in q) if ($(k) && q[k]) $(k).value = q[k]; } catch (_) {}

function spAt(t) {
  const R = S.res; if (!R) return 0;
  const i = Math.max(0, Math.min(R.T.length - 1, Math.round((t - R.T[0]) / R.m.dt)));
  return R.sp[i];
}
// vysvetlivky k metrikám (ťuknutie na „i“ v rohu karty)
const INFO = [
  [['Max. rýchlosť (Vmax)', 'Max. rýchlosť činky'], 'Najvyššia rýchlosť činky smerom hore počas ťahu. Ukazuje, ako výbušne vzpierač zrýchli činku v 2. ťahu – čím vyššia pri rovnakej váhe, tým viac „rezervy“ na podsed.', 'Vertikálna rýchlosť stredu kotúča, maximum od štartu po Ymax.'],
  [['Max. výška (Ymax)'], 'Najvyšší bod, kam činka vyletí po ťahu (prvý vrchol, nie neskoršie vstávanie z drepu). Nad zemou, ak štartuje zo zeme; inak od štartovej polohy.', 'Výška stredu kotúča v najvyššom bode po ťahu.'],
  [['Strata rýchlosti v prechode', 'Plynulý ťah'], 'O koľko činka spomalí v prechode (keď kolená idú späť pod činku medzi 1. a 2. ťahom). Ideál je plynulé zrýchľovanie bez poklesu.', 'Najväčší pokles vertikálnej rýchlosti pred Vmax.'],
  [['Rýchlosť na konci 1. ťahu'], 'Rýchlosť činky tesne pred prechodom a jej podiel z Vmax. Ukazuje, koľko rýchlosti si vzpierač vybuduje v 1. ťahu a koľko pridá v 2. ťahu.', 'Rýchlosť na začiatku poklesu v prechode; ak rýchlosť neklesla, nezobrazí sa.'],
  [['X1 k telu', 'Činka k telu v 1. ťahu'], 'Ako ďaleko sa činka v 1. ťahu presunie vodorovne k vzpieračovi (dozadu) od štartovej polohy. Malá hodnota = činka ide rovno hore alebo od tela.', 'Najzadnejšia poloha činky medzi štartom a Vmax voči štartu.'],
  [['X2 od tela', 'Činka od tela v 2. ťahu'], 'Ako ďaleko činka odíde vodorovne dopredu v 2. ťahu (po kontakte s bokmi). Veľká hodnota = činka „odskočí“ od tela a letí dopredu.', 'Najprednejšia poloha (do Ymax) mínus najzadnejšia poloha v 1. ťahu.'],
  [['Trvanie ťahu'], 'Čas od odlepenia činky po moment najvyššej rýchlosti. Kratší čas pri rovnakej váhe = rýchlejší, výbušnejší ťah.', 'Čas Vmax – čas štartu.'],
  [['Pokles pri zachytení', 'Pokles pod činku'], 'O koľko činka klesne z najvyššieho bodu, kým ju vzpierač zachytí. Veľký pokles = činka padá na vzpierača, podsed je neskorý alebo pomalý.', 'Ymax – výška v zachytení (prvé dno po Ymax, keď činka prestane klesať).'],
  [['Výška zachytenia'], 'V akej výške sa činka zachytí v porovnaní s jej najvyšším bodom. Vyššie % = vzpierač sa dostal pod činku skôr.', 'Výška v zachytení / Ymax × 100 (len pri štarte zo zeme).'],
  [['Čas podsedu', 'Čas výraz → zachytenie'], 'Ako dlho trvá od najrýchlejšieho momentu činky po jej zachytenie. Ukazuje rýchlosť presunu pod činku z pohľadu činky.', 'Čas zachytenia – čas Vmax.'],
  [['Slučka'], 'Ako ďaleko sa činka vráti vodorovne dozadu od najprednejšieho bodu po zachytenie – tvar „slučky“ na konci dráhy.', 'Najprednejšia poloha – poloha v zachytení (vodorovne).'],
  [['Čistý posun (Xnet)'], 'Kde sa činka zachytí vodorovne voči štartu. Záporné = bližšie k vzpieračovi ako štartovala, kladné = pred štartovou polohou.', 'Vodorovná poloha v zachytení – vodorovná poloha na štarte.'],
  [['Zachytenie'], 'Moment, keď vzpierač zachytí činku a tá prestane klesať. Nenájde sa, ak analýza skončí skôr.', 'Prvé dno výšky činky po Ymax.'],
  [['Hĺbka podrepu'], 'Ako hlboko vzpierač klesne v podrepe pred výrazom (dip).', 'Najnižší bod činky pred Vmax voči štartovej polohe.'],
  [['Max. rýchlosť výrazu'], 'Najvyššia rýchlosť činky hore pri výraze z podrepu.', 'Maximum vertikálnej rýchlosti po podrepe.'],
  [['Posun činky v podrepe', 'Zvislý podrep'], 'O koľko sa činka posunie vodorovne počas podrepu. Podrep má byť zvislý – posun dopredu znamená, že trup sa nakláňa alebo váha ide na špičky.', 'Najväčšia vodorovná odchýlka od štartu počas podrepu.'],
  [['Max. rýchlosť hore'], 'Najvyššia rýchlosť činky v zdvíhacej (koncentrickej) fáze.', 'Maximum vertikálnej rýchlosti od spodku po vrchol.'],
  [['Priem. rýchlosť hore'], 'Priemerná rýchlosť zdvíhania. Hlavná metrika tréningu podľa rýchlosti (VBT) – pri rovnakej váhe ukazuje únavu alebo formu.', 'Priemer kladnej vertikálnej rýchlosti od spodku po vrchol.'],
  [['Rozsah pohybu'], 'Celková zvislá dráha činky medzi najnižším a najvyšším bodom.', 'Najvyššia – najnižšia výška činky.'],
  [['Horizontálny rozsah dráhy'], 'O koľko sa činka celkovo posunie vodorovne. Menej = zvislejšia, efektívnejšia dráha.', 'Najprednejšia – najzadnejšia poloha činky.'],
  [['Max. výkon'], 'Najvyšší okamžitý výkon, ktorý vzpierač dodá činke. Spája silu a rýchlosť; s hmotnosťou vzpierača aj vo W/kg.', 'P = m · ((zrýchlenie + g) · rýchlosť hore + vodorovné zrýchlenie · vodorovná rýchlosť).'],
  [['Priem. výkon'], 'Priemerný výkon počas fázy, keď vzpierač činku zdvíha (ťah, výraz alebo zdvih).', 'Priemer výkonu tam, kde činka ide hore.'],
  [['Max. sila na činku'], 'Najväčšia sila, ktorou vzpierač pôsobí na činku, aj ako násobok jej hmotnosti (2× = sila ako dvojnásobok váhy činky).', 'F = m · (zrýchlenie hore + 9,81).'],
  [['Práca'], 'Celková energia, ktorú vzpierač dodá činke vo fáze zdvíhania: zdvihnutie do výšky + rýchlosť.', 'm · g · prevýšenie + zmena pohybovej energie.'],
  [['Výkon a sila'], 'Výkon, sila a práca sa počítajú z hmotnosti činky a jej zrýchlenia. Zadaj hmotnosť činky v Nastavení.', ''],
  [['Ymax / výška vzpierača'], 'Ako vysoko ide činka v pomere k výške vzpierača. Umožní porovnať vysokého a nízkeho vzpierača.', 'Ymax / výška vzpierača × 100.'],
  [['Hĺbka podrepu / výška'], 'Hĺbka podrepu v pomere k výške vzpierača.', 'Hĺbka podrepu / výška × 100.'],
  [['Smer vzpierača'], 'Ktorým smerom vzpierač pozerá. Potrebné na určenie, čo je „k telu“ a „od tela“.', 'V 1. ťahu ide činka k telu, z toho sa určí smer. Dá sa nastaviť aj ručne.'],
  [['Snímková frekvencia'], 'Koľko snímok za sekundu má video. Viac fps = presnejšie rýchlosti a časy, najmä pri ťahu a podsede.', 'Z časov snímok videa; uvedený je aj použitý filter.'],
  [['Čas od vystretia po zachytenie'], 'Ako dlho trvá od plného vystretia tela (koniec 2. ťahu) po moment, keď činka po poklese zastaví.', 'Čas zachytenia – čas najväčšieho uhla v bedre v 2. ťahu.'],
  [['Rýchlosť presunu pod činku'], 'Ako rýchlo vzpierač klesá pod činku – najvyššia rýchlosť bokov smerom nadol po vystretí.', 'Max. rýchlosť boku nadol medzi vystretím a zachytením, prepočítaná na vzdialenosť tela od kamery.'],
  [['Uhol kolena v zachytení', 'Hĺbka zachytenia'], 'Ako hlboko je vzpierač v podsede, keď zachytí činku. Menej = hlbší podsed, nad 110° = silový (vysoký) podsed.', 'Najmenší uhol kolena krátko po zachytení.'],
  [['Bedro pri plnom vystretí', 'Vystretie v bedrách'], 'Ako veľmi vzpierač vystrie boky na konci 2. ťahu. 180° = vystretý, nad 180° = záklon trupu.', 'Najväčší uhol v bedre (rameno – bok – koleno) medzi prechodom činky cez kolená a Ymax.'],
  [['Sklopenie trupu v 1. ťahu', 'Boky a ramená spolu'], 'Či boky a ramená stúpajú spolu. Kladné = trup sa sklopil, boky išli hore rýchlejšie ako ramená („utekajúce boky“).', 'Sklon trupu pri prechode činky cez kolená – sklon trupu na štarte.'],
  [['Uhol kolena na štarte'], 'Uhol v kolene v momente odlepenia činky. 180° = vystreté koleno.', 'Z bodov bok – koleno – členok.'],
  [['Dvojité pokrčenie kolien'], 'O koľko sa kolená znovu pokrčia v prechode medzi 1. a 2. ťahom (kolená idú pod činku). Kotúč koleno často zakrýva, preto len orientačne.', 'Najväčší uhol kolena v 1. ťahu – najmenší uhol v prechode.'],
  [['Vystretie kolien v 2. ťahu'], 'Ako veľmi vzpierač vystrie kolená na konci 2. ťahu. Len orientačne (kotúč zakrýva koleno).', 'Najväčší uhol kolena po prechode.'],
  [['Séria'], 'Appka sama rozdelí video na opakovania podľa pohybu činky hore a dole. Pri každom ukáže priemernú a maximálnu rýchlosť hore, tempo (spúšťanie, pauza, zdvih), rozsah pohybu a o koľko bolo pomalšie ako najrýchlejšie opakovanie. Pri drepe aj uhol kolena v spodnej polohe.', 'Opakovanie = zdvih o aspoň 35 % celkového rozsahu pohybu. Pohyb pod 0,05 m/s sa počíta ako pauza.'],
  [['Pokles rýchlosti v sérii'], 'O koľko percent je posledné opakovanie pomalšie ako najrýchlejšie. Ukazuje únavu v sérii – pri tréningu podľa rýchlosti (VBT) sa séria končí pri zvolenom poklese.', '(najrýchlejšie − posledné) / najrýchlejšie × 100, z priemernej rýchlosti hore.'],
  [['Najrýchlejšie opakovanie'], 'Najvyššia priemerná rýchlosť hore spomedzi opakovaní v sérii. Pri rovnakej váhe je to dobrý ukazovateľ formy v daný deň.', 'Zdvih činky / čas zdvihu (od pohybu hore po zastavenie hore).'],
  [['Telo vzpierača'], 'Uhly z modelu postavy, strana bližšie ku kamere. Koleno: stehno – holeň, 180° = vystreté. Bedro: trup – stehno, 180° = vystretý, viac = záklon. Trup a holeň: sklon od zvislice, kladné = dopredu. Fázy: štart = odlepenie činky, činka pri kolenách = stred kotúča nad kolenom, plné vystretie = najväčší uhol v bedre, zachytenie = činka prestane klesať. Presnosť približne ±5–10°, horšia, keď kĺb zakrýva kotúč.', '']
];
function infoFor(l) {
  let best = null, bl = 0;
  for (const [ks, t, h] of INFO) for (const k of ks) if (l.startsWith(k) && k.length > bl) { best = [t, h]; bl = k.length; }
  return best;
}
const ibtn = l => { const f = infoFor(l); return f ? `<button class="mi-b" type="button" aria-label="Čo to znamená" aria-expanded="false">i</button>` : ''; };
const itxt = l => { const f = infoFor(l); return f ? `<div class="mi" hidden>${f[0]}${f[1] ? `<span>Ako sa počíta: ${f[1]}</span>` : ''}</div>` : ''; };
const card = (l, val, unit, ref) => `<div class="m">${ibtn(l)}<div class="l">${l}</div><div class="v">${val}<small>${unit}</small></div>${ref ? `<div class="r">${ref}</div>` : ''}${itxt(l)}</div>`;
// ťuknutie na „i“: rozbalí vysvetlivku (v karte, v rozbore pokusu aj pri tele)
document.addEventListener('click', e => {
  const b = e.target.closest('.mi-b'); if (!b) return;
  e.stopPropagation();
  const box = b.parentElement, t = box.querySelector('.mi'); if (!t) return;
  const open = t.hidden; t.hidden = !open; b.setAttribute('aria-expanded', open ? 'true' : 'false'); box.classList.toggle('iopen', open);
}, true);

function metrics() {
  const box = $('mets'), wl = $('warn');
  if (!S.res) { box.innerHTML = '<div class="m"><div class="l">Metriky sa zobrazia po analýze.</div></div>'; wl.innerHTML = ''; cmpUI(); fixesUI(); $('histBox').hidden = true; return; }
  const m = S.res.m, k = m.kind, cm = x => fmt(x * 100, 1), fl = $('floor').checked;
  const hl = fl ? 'nad zemou' : 'od štartu';
  let h = '';
  if (k === 'A' || k === 'B') {
    h += card('Max. rýchlosť (Vmax)', fmt(m.vmax), 'm/s', k === 'A' ? 'elita trh: 1,7–2,0' : '');
    h += card('Max. výška (Ymax) ' + hl, fmt(m.ymax), 'm', k === 'A' && fl ? 'elita trh: ≈ 1,0' : '');
    h += card('Strata rýchlosti v prechode', fmt(m.vloss), 'm/s', 'ideál 0 · upozornenie nad 0,05');
    if (m.v1 != null) h += card('Rýchlosť na konci 1. ťahu', fmt(m.v1), 'm/s', fmt(m.v1rel, 0) + ' % Vmax (elita ≈ 70 %)');
    else h += card('Rýchlosť na konci 1. ťahu', '–', '', 'rýchlosť v prechode neklesla, plynulé zrýchlenie');
    h += card('X1 k telu (1. ťah)', cm(m.x1), 'cm', 'elita: 4–8 cm');
    h += card('X2 od tela (2. ťah)', cm(m.x2), 'cm', 'elita: 4–8 cm');
    h += card('Trvanie ťahu (po Vmax)', fmt(m.tPull, 2), 's', '');
  }
  if (k === 'A') {
    if (m.iCatch != null) {
      h += card('Pokles pri zachytení', cm(m.drop), 'cm', 'elita trh: 13–17 cm');
      if (m.catchRel != null) h += card('Výška zachytenia', fmt(m.catchRel, 0), '% Ymax', 'elita trh: 82–87 %');
      h += card('Čas podsedu (Vmax → zachytenie)', fmt(m.tUnder, 2), 's', 'kratšie je lepšie');
      h += card('Slučka (Xloop)', cm(m.xloop), 'cm', 'elita: 8–15 cm');
      h += card('Čistý posun (Xnet)', cm(m.xnet), 'cm', 'záporné = k telu');
    } else h += card('Zachytenie', '–', '', 'nenašlo sa: analyzuj až po zachytenie');
  }
  if (k === 'C') {
    h += card('Hĺbka podrepu', cm(m.dip), 'cm', 'prax: 8–12 % výšky vzpierača');
    h += card('Max. rýchlosť výrazu', fmt(m.vmax), 'm/s', '');
    h += card('Posun činky v podrepe', cm(m.dipDrift), 'cm', 'upozornenie nad 3 cm');
    if (m.iCatch != null) { h += card('Pokles pod činku', cm(m.drop), 'cm', ''); h += card('Čas výraz → zachytenie', fmt(m.tUnder, 2), 's', ''); }
  }
  const r1 = (k === 'D' || k === 'E') && m.reps && m.reps.length > 1 ? ' – 1. opakovanie' : '';
  if (k === 'D' || k === 'E') {
    h += card('Max. rýchlosť hore' + r1, fmt(m.vup), 'm/s', '');
    h += card('Priem. rýchlosť hore' + r1, fmt(m.vmean), 'm/s', 'porovnávaj s vlastnými sériami');
    h += card('Rozsah pohybu', cm(m.rom), 'cm', '');
    h += card('Horizontálny rozsah dráhy', cm(m.xrange), 'cm', 'menej = zvislejšia dráha');
  }
  if (m.pmax != null) {
    const ph = (k === 'C' ? 'vo výraze' : (k === 'D' || k === 'E') ? 'hore' : 'v ťahu') + r1;
    h += card('Max. výkon ' + ph, fmt(m.pmax, 0), 'W', m.pmaxRel != null ? fmt(m.pmaxRel, 1) + ' W/kg telesnej hmotnosti' : 'zadaj hmotnosť vzpierača pre W/kg');
    h += card('Priem. výkon ' + ph, fmt(m.pmean, 0), 'W', m.pmeanRel != null ? fmt(m.pmeanRel, 1) + ' W/kg' : '');
    h += card('Max. sila na činku' + r1, fmt(m.fmax, 0), 'N', fmt(m.fRel, 2) + '× hmotnosti činky');
    h += card('Práca ' + ph, fmt(m.work, 0), 'J', 'zdvih + pohybová energia');
  } else h += card('Výkon a sila', '–', '', 'zadaj hmotnosť činky (kg)');
  if (m.ymaxRel != null) h += card('Ymax / výška vzpierača', fmt(m.ymaxRel, 0), '%', 'koľko vysoko ide činka voči postave');
  if (m.dipRel != null) h += card('Hĺbka podrepu / výška', fmt(m.dipRel, 1), '%', 'prax: 8–12 %');
  if (+$('facing').value === 0) h += card('Smer vzpierača', m.dirAuto ? (m.dir > 0 ? 'doprava' : 'doľava') : '?', '', m.dirAuto ? 'určené automaticky' : 'nedá sa určiť – vyber ručne');
  h += card('Snímková frekvencia', fmt(m.fs, 0), 'fps', m.fs < 50 ? 'málo na ťah a podsed' : 'filter ' + fmt(m.fc, 0) + ' Hz');
  box.innerHTML = h + repsHTML() + bodyHTML();
  cmpUI(); fixesUI(); histUI();
  const C = S.checks = checks(), nW = C.filter(c => c.st === 'warn').length;
  wl.innerHTML = `<li class="chead">Rozbor pokusu: ${nW ? nW + (nW === 1 ? ' upozornenie' : nW < 5 ? ' upozornenia' : ' upozornení') : 'bez upozornení'} <span class="ver">· ťukni na riadok a ukáže snímku</span></li>` +
    C.map((c, i) => `<li data-i="${i}" class="c-${c.st}"><span class="ci">${c.st === 'warn' ? '⚠︎' : c.st === 'ok' ? '✓' : 'ℹ︎'}</span><span class="cn">${c.name}</span><b>${c.val}</b><span class="cr">${c.ref}</span>${ibtn(c.name)}${itxt(c.name)}</li>`).join('');
}
// rozbor pokusu: kontroly s prahmi a referenciami elity (trh: Cunanan 2020, Nagao 2019; uhly: Harbili 2012, elita 69 kg)
function checks() {
  const R = S.res; if (!R) return [];
  const m = R.m, k = m.kind, snatch = $('kind').value === 'trh', out = [], T = i => i == null ? null : R.T[i];
  const B = S.bres, b = B && B.m, TB = i => i == null || !B ? null : B.T[i];
  const add = (st, name, val, ref, t) => out.push({ st, name, val, ref, t });
  const cm = x => fmt(x * 100, 1) + ' cm', dg = x => fmt(x, 0) + '°';
  if (k === 'A' || k === 'B') {
    add(m.vloss > 0.05 ? 'warn' : 'ok', 'Plynulý ťah (strata rýchlosti v prechode)', fmt(m.vloss) + ' m/s', 'prah 0,05', T(m.iTrB));
    add(m.x1 < 0.02 ? 'warn' : 'ok', 'Činka k telu v 1. ťahu (X1)', cm(m.x1), 'elita 4–8 cm · prah 2 cm', T(m.iBack));
    add(m.x2 > 0.08 ? 'warn' : 'ok', 'Činka od tela v 2. ťahu (X2)', cm(m.x2), 'elita 4–8 cm · prah 8 cm', T(m.iFwd));
    if (snatch) add(m.vmax < 1.5 ? 'info' : 'ok', 'Max. rýchlosť činky', fmt(m.vmax) + ' m/s', 'elita trh 1,7–2,0', T(m.iVmax));
  }
  if (k === 'A' && m.iCatch != null) {
    add(m.xloop > 0.15 ? 'warn' : 'ok', 'Slučka', cm(m.xloop), 'elita 8–15 cm · prah 15 cm', T(m.iCatch));
    if (snatch) {
      add(m.drop > 0.18 ? 'warn' : 'ok', 'Pokles pri zachytení', cm(m.drop), 'elita 13–17 cm · prah 18 cm', T(m.iCatch));
      if (m.catchRel != null) add(m.catchRel < 80 ? 'warn' : 'ok', 'Výška zachytenia', fmt(m.catchRel, 0) + ' % Ymax', 'elita 82–87 % · prah 80 %', T(m.iCatch));
    } else add('info', 'Pokles pri zachytení', cm(m.drop), 'referencia elity len pre trh', T(m.iCatch));
  }
  if (k === 'C' && m.dipDrift != null) {
    add(m.dipDrift > 0.03 ? 'warn' : 'ok', 'Zvislý podrep (posun činky)', cm(m.dipDrift), 'prah 3 cm', T(m.iDip));
    if (m.dipRel != null) add(m.dipRel < 8 || m.dipRel > 12 ? 'warn' : 'ok', 'Hĺbka podrepu', fmt(m.dipRel, 1) + ' % výšky', 'prax 8–12 %', T(m.iDip));
  }
  if (b && (k === 'A' || k === 'B')) {
    const ph = b.ph;
    if (ph.start) add('info', 'Uhol kolena na štarte', dg(ph.start.knee), 'elita ≈ 70°', ph.start.t);
    if (b.trunkRise != null) add(b.trunkRise > 12 ? 'warn' : 'ok', 'Boky a ramená spolu v 1. ťahu', 'trup ' + (b.trunkRise > 0 ? '+' : '') + dg(b.trunkRise), 'prah +12° (boky utekajú)', ph.kneePass && ph.kneePass.t);
    // kolená v prechode často zakrýva kotúč → len orientačne, bez upozornenia
    if (b.rebend != null) add('info', 'Dvojité pokrčenie kolien', b.rebend > 30 ? 'nespoľahlivé' : dg(b.rebend), 'elita ≈ 12° · orientačne, koleno zakrýva kotúč', TB(b.iKneeTrans));
    if (b.kneeMax2 != null) add('info', 'Vystretie kolien v 2. ťahu', dg(b.kneeMax2), 'elita 165–170° · orientačne', TB(b.iKneeMax2));
    if (b.hipExt != null) add(b.hipExt < 165 ? 'warn' : 'info', 'Vystretie v bedrách', dg(b.hipExt), 'elita ≈ 192° (záklon) · prah 165°', ph.ext && ph.ext.t);
    if (b.vHipDown != null) add('info', 'Rýchlosť presunu pod činku', fmt(b.vHipDown) + ' m/s', 'porovnávaj s vlastnými pokusmi', TB(b.iHipDown));
    if (b.kneeCatch != null && k === 'A') add('info', 'Hĺbka zachytenia (koleno)', dg(b.kneeCatch), b.kneeCatch > 110 ? 'zachytenie vysoko (silový)' : 'plný podsed', ph.catch && ph.catch.t);
  }
  if (m.reps && m.reps.length > 1) add('info', 'Pokles rýchlosti v sérii', fmt(m.vl, 0) + ' %', 'orientačne: sila a výbušnosť 10–20 %, objem 20–40 %', T(m.reps[m.reps.length - 1].iUp0));
  const ord = { warn: 0, info: 1, ok: 2 };
  return out.sort((x, y) => ord[x.st] - ord[y.st]);
}
function bodyHTML() {
  const B = S.bres; if (!B) return S.body ? '' : (S.res ? '<div class="m bodyhint"><div class="l">Telo</div><div class="r">Kostra, uhly a presun pod činku: stlač Sledovať telo.</div></div>' : '');
  const m = B.m, g = x => x == null ? '–' : fmt(x, 0) + '°';
  let h = '<div class="bhead ihead">Telo vzpierača <span class="ver">(' + (m.side === 'L' ? 'ľavá' : 'pravá') + ' strana ku kamere)</span>' + ibtn('Telo vzpierača') + itxt('Telo vzpierača') + '</div>';
  if (m.tTurn != null) h += card('Čas od vystretia po zachytenie', fmt(m.tTurn, 2), 's', 'kým činka po poklese zastaví');
  if (m.vHipDown != null) h += card('Rýchlosť presunu pod činku', fmt(m.vHipDown), 'm/s', 'max. rýchlosť bokov nadol');
  if (m.kneeCatch != null) h += card('Uhol kolena v zachytení', g(m.kneeCatch), '', 'menej = hlbší podsed');
  if (m.hipExt != null) h += card('Bedro pri plnom vystretí', g(m.hipExt), '', 'nad 180° = záklon');
  if (m.trunkRise != null) h += card('Sklopenie trupu v 1. ťahu', fmt(m.trunkRise, 0), '°', 'kladné = boky idú hore rýchlejšie');
  const ph = [['Štart', m.ph.start], ['Činka pri kolenách', m.ph.kneePass], ['Plné vystretie', m.ph.ext], ['Zachytenie', m.ph.catch]].filter(x => x[1]);
  if (ph.length) h += '<table class="btab"><thead><tr><th>Fáza</th><th>Koleno</th><th>Bedro</th><th>Trup</th><th>Holeň</th></tr></thead><tbody>' +
    ph.map(([n, q]) => `<tr data-t="${q.t}"><td>${n}</td><td>${g(q.knee)}</td><td>${g(q.hip)}</td><td>${fmt(q.trunk, 0)}°</td><td>${fmt(q.shin, 0)}°</td></tr>`).join('') + '</tbody></table>' +
    '<p class="ver bnote">Uhly v rovine videa. Trup a holeň: sklon od zvislice, kladné = dopredu. Ťukni na riadok a ukáže snímku. Telo sa počíta modelom MediaPipe Pose, uhly sú približné (±5–10°), najmä keď kolená zakrýva kotúč. Porovnávaj hlavne pokusy toho istého vzpierača.</p>';
  return h;
}
$('mets').addEventListener('click', e => { const tr = e.target.closest('tr[data-t]'); if (!tr) return; v.pause(); v.currentTime = +tr.dataset.t + 0.0005; stage.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
$('warn').addEventListener('click', e => {
  const li = e.target.closest('li[data-i]'); if (!li || !S.res) return;
  const w = S.checks[+li.dataset.i]; if (w.t == null) return; v.pause(); v.currentTime = w.t + 0.0005;
  stage.scrollIntoView({ behavior: 'smooth', block: 'center' });
});
$('copy').addEventListener('click', async () => {
  if (!S.res) return;
  const R = S.res, t0 = R.T[0];
  let s = 't_s;x_m;vyska_m;vx_ms;vy_ms;ay_ms2' + (R.pw ? ';vykon_W' : '') + '\n';
  for (let i = 0; i < R.T.length; i++) s += [R.T[i] - t0, R.x[i], R.y[i], R.vx[i], R.vy[i], R.ay[i]].concat(R.pw ? [R.pw[i]] : []).map(x => x.toFixed(4).replace('.', ',')).join(';') + '\n';
  const ta = $('csv'); ta.value = s;
  try { await navigator.clipboard.writeText(s); $('copied').textContent = 'Skopírované – vlož do Excelu alebo Numbers.'; ta.hidden = true; }
  catch (_) { ta.hidden = false; ta.select(); $('copied').textContent = 'Označ text nižšie a skopíruj ho.'; }
});

/* ---------- kreslenie na video ---------- */
const col = f => `hsl(${Math.round(220 - 220 * Math.min(1, Math.max(0, f)))} 90% 50%)`;
function label(c, text, x, y) {
  const d = dpr(); c.font = `600 ${13 * d}px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`;
  const w = c.measureText(text).width + 10 * d, h = 20 * d;
  const cw = c.canvas.width, chh = c.canvas.height, lx = Math.min(cw - w - 2, Math.max(2, x)), ly = Math.min(chh - h - 2, Math.max(2, y));
  c.fillStyle = 'rgba(0,0,0,.72)'; c.fillRect(lx, ly, w, h);
  c.fillStyle = '#fff'; c.textBaseline = 'middle'; c.fillText(text, lx + 5 * d, ly + h / 2);
}
function shape(c, d, s, temp) {
  const D = dpr(), P2 = d.pts.map(p => ({ x: p.x * s, y: p.y * s }));
  c.strokeStyle = '#f2c200'; c.fillStyle = '#f2c200'; c.lineWidth = 2.5 * D;
  c.beginPath(); P2.forEach((p, i) => i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)); c.stroke();
  P2.forEach(p => { c.beginPath(); c.arc(p.x, p.y, 5 * D, 0, 7); c.fill(); });
  if (temp) return;
  if (d.type === 'angle' && P2.length === 3) {
    const [a, b, e] = d.pts, a1 = Math.atan2(a.y - b.y, a.x - b.x), a2 = Math.atan2(e.y - b.y, e.x - b.x);
    let ang = Math.abs(a1 - a2) * 180 / Math.PI; if (ang > 180) ang = 360 - ang;
    let st = a1, en = a2, df = en - st; while (df > Math.PI) df -= 2 * Math.PI; while (df < -Math.PI) df += 2 * Math.PI;
    c.beginPath(); c.arc(P2[1].x, P2[1].y, 22 * D, st, st + df, df < 0); c.stroke();
    label(c, fmt(ang, 0) + '°', P2[1].x + 14 * D, P2[1].y - 30 * D);
  }
  if (d.type === 'line' && P2.length === 2) {
    const [a, b] = d.pts, px = Math.hypot(b.x - a.x, b.y - a.y);
    const mm = S.cal && calR() > 3 ? px * (+$('plate').value || 450) / (2 * calR()) : null;
    const vert = Math.atan2(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) * 180 / Math.PI;
    label(c, (mm != null ? fmt(mm / 10, 1) + ' cm · ' : '') + fmt(vert, 0) + '° od zvislice', (P2[0].x + P2[1].x) / 2 + 8 * D, (P2[0].y + P2[1].y) / 2 - 10 * D);
  }
}
function draw() {
  if (!S.W) return;
  const c = oc, s = ov.width / S.W, D = dpr();
  c.clearRect(0, 0, ov.width, ov.height);
  const cal = S.cal, r = calR();
  if (cal && r > 3) {
    c.save(); c.setLineDash([6 * D, 6 * D]); c.strokeStyle = 'rgba(255,255,255,.75)'; c.lineWidth = 1.2 * D;
    c.beginPath(); c.moveTo(cal.cx * s, 0); c.lineTo(cal.cx * s, ov.height); c.stroke(); c.restore();
  }
  const tr = S.track;
  if (tr.length > 1) {
    const vm = S.res ? Math.max(0.4, S.res.m.vmax) : 2;
    c.lineCap = 'round';
    c.strokeStyle = 'rgba(0,0,0,.55)'; c.lineWidth = 6 * D; c.beginPath();
    tr.forEach((p, i) => i ? c.lineTo(p.x * s, p.y * s) : c.moveTo(p.x * s, p.y * s)); c.stroke();
    c.lineWidth = 3.5 * D;
    for (let i = 1; i < tr.length; i++) {
      c.strokeStyle = S.res ? col(spAt(tr[i].t) / vm) : '#f2c200';
      c.beginPath(); c.moveTo(tr[i - 1].x * s, tr[i - 1].y * s); c.lineTo(tr[i].x * s, tr[i].y * s); c.stroke();
    }
    const i = nearestIdx(v.currentTime), q = tr[i];
    if (q && Math.abs(q.t - v.currentTime) < 0.06) {
      c.strokeStyle = S.mode === 'fix' ? '#f2c200' : '#fff'; c.lineWidth = 2 * D;
      c.beginPath(); c.arc(q.x * s, q.y * s, r * s, 0, 7); c.stroke();
      c.fillStyle = S.mode === 'fix' ? '#f2c200' : '#fff'; c.beginPath(); c.arc(q.x * s, q.y * s, (S.mode === 'fix' ? 8 : 4) * D, 0, 7); c.fill();
      if (S.res) {
        const R = S.res, j = Math.max(0, Math.min(R.T.length - 1, Math.round((q.t - R.T[0]) / R.m.dt)));
        label(c, `${fmt(R.vy[j])} m/s · ${fmt(R.y[j])} m`, q.x * s + r * s + 6 * D, q.y * s - 10 * D);
      }
    }
  }
  if (cal && (S.mode === 'calib2' || S.mode === 'ready' || !tr.length)) {
    c.strokeStyle = '#f2c200'; c.fillStyle = '#f2c200'; c.lineWidth = 2 * D;
    if (r > 3) { c.beginPath(); c.arc(cal.cx * s, cal.cy * s, r * s, 0, 7); c.stroke(); c.beginPath(); c.arc(cal.ex * s, cal.ey * s, 7 * D, 0, 7); c.fill(); }
    c.beginPath(); c.arc(cal.cx * s, cal.cy * s, 7 * D, 0, 7); c.fill();
  }
  if (S.cmp && S.res && S.cal) cmpOverlay(c, s, D);
  $('skelBtn').hidden = !S.bres;
  if (S.bres && skelOn) skeleton(c, s, D);
  for (const d of S.draw) shape(c, d, s, false);
  if (S.tmp.length) shape(c, { type: S.mode, pts: S.tmp }, s, true);
  if (S.loupe) loupe(c, S.loupe, s, D);
}
function cmpOverlay(c, s, D) {
  const A = S.res, B = S.cmp.res, k = 1 / A.scale, dir = A.m.dir, sb = B.m.iStart;
  const px = i => (S.cal.cx + (B.x[i] - B.x[sb]) * k * dir) * s, py = i => (S.cal.cy - (B.yd[i] - B.yd[sb]) * k) * s;
  c.save(); c.setLineDash([8 * D, 6 * D]); c.lineWidth = 3 * D; c.strokeStyle = 'rgba(0,0,0,.45)';
  c.beginPath(); for (let i = sb; i < B.T.length; i++) i > sb ? c.lineTo(px(i), py(i)) : c.moveTo(px(i), py(i)); c.stroke();
  c.strokeStyle = '#d63cbd'; c.lineWidth = 2 * D; c.stroke(); c.restore();
  const j = sb + Math.round((v.currentTime - A.T[A.m.iStart]) / B.m.dt);
  if (j >= sb && j < B.T.length) { c.fillStyle = '#d63cbd'; c.beginPath(); c.arc(px(j), py(j), 6 * D, 0, 7); c.fill(); }
}
// kostra vzpierača na aktuálnej snímke + uhly
function skeleton(c, s, D) { skeletonAt(c, s, D, S.bres, v.currentTime); }
function skeletonAt(c, s, D, B, ct, noLabels) {
  const i = Math.round((ct - B.T[0]) / B.dt);
  if (i < 0 || i >= B.T.length) return;
  const X = j => B.X[j][i] * s, Y = j => B.Y[j][i] * s, J = B.J, far = j => j % 2 ? j + 1 : j - 1;
  const segs = [[J.sh, J.el], [J.el, J.wr], [J.sh, J.hip], [J.hip, J.kn], [J.kn, J.an], [J.an, J.he], [J.he, J.to], [J.an, J.to]];
  c.lineCap = 'round';
  c.strokeStyle = 'rgba(255,255,255,.35)'; c.lineWidth = 2 * D;
  for (const [a, b] of segs) { c.beginPath(); c.moveTo(X(far(a)), Y(far(a))); c.lineTo(X(far(b)), Y(far(b))); c.stroke(); }
  c.strokeStyle = 'rgba(0,0,0,.5)'; c.lineWidth = 6 * D;
  for (const [a, b] of segs) { c.beginPath(); c.moveTo(X(a), Y(a)); c.lineTo(X(b), Y(b)); c.stroke(); }
  c.strokeStyle = '#3ddc84'; c.lineWidth = 3 * D;
  for (const [a, b] of segs) { c.beginPath(); c.moveTo(X(a), Y(a)); c.lineTo(X(b), Y(b)); c.stroke(); }
  c.fillStyle = '#fff'; for (const j of [J.sh, J.el, J.wr, J.hip, J.kn, J.an]) { c.beginPath(); c.arc(X(j), Y(j), 4 * D, 0, 7); c.fill(); }
  if (noLabels) return;
  const dir = B.m.dir, side = 14 * D * -dir;
  label(c, 'koleno ' + fmt(B.knee[i], 0) + '°', X(J.kn) + (dir > 0 ? -110 * D : 14 * D), Y(J.kn) - 10 * D);
  label(c, 'bedro ' + fmt(B.hip[i], 0) + '°', X(J.hip) + (dir > 0 ? -100 * D : 14 * D), Y(J.hip) - 10 * D);
  label(c, 'trup ' + fmt(B.trunk[i], 0) + '°', X(J.sh) + side - (dir > 0 ? 80 * D : 0), Y(J.sh) - 30 * D);
}
// lupa: 3× zväčšené okolie bodu, ktorý práve ťaháš
function loupe(c, p, s, D) {
  const L = Math.min(80 * D, ov.width * 0.22), Z = 3, m = 10 * D;
  const left = p.x * s > ov.width * 0.4, cx = left ? m + L : ov.width - m - L, cy = m + L;
  const half = L / s / Z;
  c.save(); c.beginPath(); c.arc(cx, cy, L, 0, 7); c.clip();
  c.fillStyle = '#000'; c.fillRect(cx - L, cy - L, 2 * L, 2 * L);
  try { c.drawImage(v, p.x - half, p.y - half, 2 * half, 2 * half, cx - L, cy - L, 2 * L, 2 * L); } catch (_) {}
  c.strokeStyle = '#f2c200'; c.lineWidth = 1.5 * D;
  c.beginPath(); c.moveTo(cx - L, cy); c.lineTo(cx - 6 * D, cy); c.moveTo(cx + 6 * D, cy); c.lineTo(cx + L, cy);
  c.moveTo(cx, cy - L); c.lineTo(cx, cy - 6 * D); c.moveTo(cx, cy + 6 * D); c.lineTo(cx, cy + L); c.stroke();
  c.restore();
  c.strokeStyle = '#fff'; c.lineWidth = 2 * D; c.beginPath(); c.arc(cx, cy, L, 0, 7); c.stroke();
}

/* ---------- graf ---------- */
function chart() {
  const cv = $('ch'), r = cv.getBoundingClientRect(), D = dpr();
  if (!r.width) return;
  cv.width = Math.round(r.width * D); cv.height = Math.round(r.height * D);
  const c = cv.getContext('2d'), ink = getComputedStyle(document.body).color, mute = getComputedStyle(document.querySelector('.ver') || document.body).color;
  c.clearRect(0, 0, cv.width, cv.height);
  c.font = `${12 * D}px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`; c.textBaseline = 'middle';
  if (!S.res) { c.fillStyle = mute; c.fillText('Graf sa zobrazí po analýze.', 16 * D, cv.height / 2); return; }
  const mode = $('chSel').value, bodyMode = mode === 'body', cmpMode = mode.startsWith('cmp') && S.cmp;
  $('legBar').hidden = bodyMode || cmpMode; $('legBody').hidden = !bodyMode; $('legCmp').hidden = !cmpMode;
  if (bodyMode) return chartBody(cv, c, D, ink, mute);
  if (cmpMode) return mode === 'cmpp' ? chartCmpPath(cv, c, D, ink, mute) : chartCmpVel(cv, c, D, ink, mute);
  const R = S.res, T = R.T, n = T.length, L = 44 * D, Rr = 44 * D, Tp = 16 * D, B = 24 * D, W = cv.width - L - Rr, H = cv.height - Tp - B;
  const t0 = T[0], t1 = T[n - 1], X = t => L + (t - t0) / ((t1 - t0) || 1) * W;
  let vlo = 0, vhi = 0.5, ylo = Infinity, yhi = -Infinity;
  for (let i = 0; i < n; i++) { vlo = Math.min(vlo, R.vy[i]); vhi = Math.max(vhi, R.vy[i]); ylo = Math.min(ylo, R.y[i]); yhi = Math.max(yhi, R.y[i]); }
  if (yhi - ylo < 0.1) yhi = ylo + 0.1;
  const VY = q => Tp + (1 - (q - vlo) / (vhi - vlo)) * H, YY = q => Tp + (1 - (q - ylo) / (yhi - ylo)) * H;
  c.strokeStyle = 'rgba(128,128,128,.35)'; c.lineWidth = 1;
  c.beginPath(); c.moveTo(L, VY(0)); c.lineTo(L + W, VY(0)); c.stroke();
  c.fillStyle = '#d7261e'; c.textAlign = 'right';
  [vlo, 0, vhi].forEach(q => c.fillText(fmt(q, 1), L - 6 * D, VY(q)));
  c.fillStyle = '#1f5fbf'; c.textAlign = 'left';
  [ylo, yhi].forEach(q => c.fillText(fmt(q, 2), L + W + 6 * D, YY(q)));
  c.fillStyle = mute; c.textAlign = 'center';
  const step = tstep(t1 - t0, W / D);
  for (let t = 0; t <= t1 - t0 + 1e-6; t += step) c.fillText(fmt(t, step < 1 ? 1 : 0) + ' s', X(t0 + t), cv.height - 10 * D);
  const m = R.m, multi = m.reps && m.reps.length > 1, marks = multi ? [] : [['štart', m.iStart], ['Vmax', m.iVmax], ['Ymax', m.iYmax], ['zachytenie', m.iCatch]].filter(x => x[1] != null);
  if (multi) { // séria: zvýraznené zdvihy s číslom opakovania
    for (const r of m.reps) { const a = X(T[r.iUp0]), b = X(T[r.iUp1]); c.fillStyle = 'rgba(15,118,110,.12)'; c.fillRect(a, Tp, b - a, H); c.fillStyle = mute; c.textAlign = 'center'; c.font = `600 ${13 * D}px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`; c.fillText(String(r.n), (a + b) / 2, Tp + H - 8 * D); c.font = `${12 * D}px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`; }
  }
  c.setLineDash([3 * D, 4 * D]); c.strokeStyle = 'rgba(128,128,128,.6)';
  marks.forEach(([nm, i], k) => { const x = X(T[i]); c.beginPath(); c.moveTo(x, Tp); c.lineTo(x, Tp + H); c.stroke(); c.fillStyle = mute; const right = x + c.measureText(nm).width + 6 * D > L + W; c.textAlign = right ? 'right' : 'left'; c.fillText(nm, right ? x - 3 * D : x + 3 * D, Tp + 6 * D + (k % 2) * 13 * D); });
  c.setLineDash([]);
  const line = (arr, Y, colr) => { c.strokeStyle = colr; c.lineWidth = 2 * D; c.beginPath(); for (let i = 0; i < n; i++) i ? c.lineTo(X(T[i]), Y(arr[i])) : c.moveTo(X(T[i]), Y(arr[i])); c.stroke(); };
  line(R.y, YY, '#1f5fbf'); line(R.vy, VY, '#d7261e');
  if (m.iTrA != null && m.vloss > 0.02) { c.fillStyle = 'rgba(215,38,30,.15)'; c.fillRect(X(T[m.iTrA]), Tp, X(T[m.iTrB]) - X(T[m.iTrA]), H); }
  const ct = v.currentTime; if (ct >= t0 && ct <= t1) { c.strokeStyle = ink; c.lineWidth = 1.5 * D; c.beginPath(); c.moveTo(X(ct), Tp); c.lineTo(X(ct), Tp + H); c.stroke(); }
  cv.onpointerdown = e => { const rr = cv.getBoundingClientRect(), f = ((e.clientX - rr.left) * D - L) / W; if (f < 0 || f > 1) return; v.pause(); v.currentTime = t0 + f * (t1 - t0); };
}
// krok popisov času: aspoň ~48 px medzi popismi
function tstep(dur, wpx) { for (const q of [0.1, 0.2, 0.5, 1, 2, 5, 10, 20]) if (dur / q * 48 <= wpx) return q; return 30; }
function chartBody(cv, c, D, ink, mute) {
  const B = S.bres;
  if (!B) { c.fillStyle = mute; c.textAlign = 'left'; c.fillText(S.body ? 'Uhly tela sa nedajú vypočítať.' : 'Uhly tela sa zobrazia po Sledovať telo.', 16 * D, cv.height / 2); return; }
  const T = B.T, n = T.length, L = 44 * D, Rr = 20 * D, Tp = 16 * D, Bm = 24 * D, W = cv.width - L - Rr, H = cv.height - Tp - Bm;
  const t0 = S.res.T[0], t1 = Math.max(S.res.T[S.res.T.length - 1], T[n - 1]), X = t => L + (t - t0) / ((t1 - t0) || 1) * W;
  const lo = -30, hi = 210, Yd = q => Tp + (1 - (q - lo) / (hi - lo)) * H;
  c.strokeStyle = 'rgba(128,128,128,.3)'; c.lineWidth = 1; c.fillStyle = mute; c.textAlign = 'right';
  for (const q of [0, 90, 180]) { c.beginPath(); c.moveTo(L, Yd(q)); c.lineTo(L + W, Yd(q)); c.stroke(); c.fillText(q + '°', L - 6 * D, Yd(q)); }
  c.textAlign = 'center';
  const step = tstep(t1 - t0, W / D);
  for (let t = 0; t <= t1 - t0 + 1e-6; t += step) c.fillText(fmt(t, step < 1 ? 1 : 0) + ' s', X(t0 + t), cv.height - 10 * D);
  const ph = B.m.ph, marks = [['štart', ph.start], ['kolená', ph.kneePass], ['vystretie', ph.ext], ['zachytenie', ph.catch]].filter(x => x[1]);
  c.setLineDash([3 * D, 4 * D]); c.strokeStyle = 'rgba(128,128,128,.6)';
  marks.forEach(([nm, q], k) => { const x = X(q.t); c.beginPath(); c.moveTo(x, Tp); c.lineTo(x, Tp + H); c.stroke(); c.fillStyle = mute; const right = x + c.measureText(nm).width + 6 * D > L + W; c.textAlign = right ? 'right' : 'left'; c.fillText(nm, right ? x - 3 * D : x + 3 * D, Tp + 6 * D + (k % 2) * 13 * D); });
  c.setLineDash([]);
  const line = (arr, colr) => { c.strokeStyle = colr; c.lineWidth = 2 * D; c.beginPath(); for (let i = 0; i < n; i++) i ? c.lineTo(X(T[i]), Yd(arr[i])) : c.moveTo(X(T[i]), Yd(arr[i])); c.stroke(); };
  line(B.knee, '#2e9e5b'); line(B.hip, '#e07b00'); line(B.trunk, '#8a4fd6');
  const ct = v.currentTime; if (ct >= t0 && ct <= t1) { c.strokeStyle = ink; c.lineWidth = 1.5 * D; c.beginPath(); c.moveTo(X(ct), Tp); c.lineTo(X(ct), Tp + H); c.stroke(); }
  cv.onpointerdown = e => { const rr = cv.getBoundingClientRect(), f = ((e.clientX - rr.left) * D - L) / W; if (f < 0 || f > 1) return; v.pause(); v.currentTime = t0 + f * (t1 - t0); };
}
// porovnanie: vertikálna rýchlosť, oba pokusy zarovnané na štart
function chartCmpVel(cv, c, D, ink, mute) {
  const A = S.res, B = S.cmp.res, L = 44 * D, Rr = 16 * D, Tp = 16 * D, Bm = 24 * D, W = cv.width - L - Rr, H = cv.height - Tp - Bm;
  const sa = A.T[A.m.iStart], sb = B.T[B.m.iStart], dur = Math.max(A.T[A.T.length - 1] - sa, B.T[B.T.length - 1] - sb, 0.5) + 0.2;
  let lo = 0, hi = 0.5; for (const R of [A, B]) for (let i = 0; i < R.T.length; i++) { lo = Math.min(lo, R.vy[i]); hi = Math.max(hi, R.vy[i]); }
  const X = t => L + (t + 0.2) / dur * W, Yv = q => Tp + (1 - (q - lo) / (hi - lo)) * H;
  c.strokeStyle = 'rgba(128,128,128,.35)'; c.lineWidth = 1; c.beginPath(); c.moveTo(L, Yv(0)); c.lineTo(L + W, Yv(0)); c.stroke();
  c.fillStyle = mute; c.textAlign = 'right'; [lo, 0, hi].forEach(q => c.fillText(fmt(q, 1), L - 6 * D, Yv(q)));
  c.textAlign = 'center'; const step = tstep(dur, W / D); for (let t = 0; t <= dur - 0.2 + 1e-6; t += step) c.fillText(fmt(t, step < 1 ? 1 : 0) + ' s', X(t), cv.height - 10 * D);
  const line = (R, s0, colr, dash) => { c.setLineDash(dash ? [6 * D, 5 * D] : []); c.strokeStyle = colr; c.lineWidth = 2.2 * D; c.beginPath(); for (let i = 0; i < R.T.length; i++) { const x = X(R.T[i] - s0); i ? c.lineTo(x, Yv(R.vy[i])) : c.moveTo(x, Yv(R.vy[i])); } c.stroke(); c.setLineDash([]); };
  line(B, sb, '#d63cbd', true); line(A, sa, '#d7261e', false);
  const ct = v.currentTime - sa; if (ct >= -0.2 && ct <= dur) { c.strokeStyle = ink; c.lineWidth = 1.5 * D; c.beginPath(); c.moveTo(X(ct), Tp); c.lineTo(X(ct), Tp + H); c.stroke(); }
  cv.onpointerdown = e => { const rr = cv.getBoundingClientRect(), f = ((e.clientX - rr.left) * D - L) / W; if (f < 0 || f > 1) return; v.pause(); v.currentTime = clampT(sa - 0.2 + f * dur); };
}
// porovnanie: dráha činky (vodorovne cm, zvislo m), zarovnaná na štart
function chartCmpPath(cv, c, D, ink, mute) {
  const A = S.res, B = S.cmp.res, Pd = 30 * D, H = cv.height - 2 * Pd;
  const pts = R => { const out = [], s = R.m.iStart; for (let i = s; i < R.T.length; i++) out.push([(R.x[i] - R.x[s]) * 100, R.yd[i] - R.yd[s]]); return out; };
  const pa = pts(A), pb = pts(B);
  let xm = 10, y0 = 0, y1 = 0.5; for (const P2 of [pa, pb]) for (const [x, y] of P2) { xm = Math.max(xm, Math.abs(x)); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const pxPerM = H / (y1 - y0), cx = cv.width / 2, wx = Math.min(cv.width / 2 - Pd, xm / 100 * pxPerM * 1.8), X = x => cx + x / xm * wx, Y = y => Pd + (1 - (y - y0) / (y1 - y0)) * H;
  c.strokeStyle = 'rgba(128,128,128,.35)'; c.lineWidth = 1; c.beginPath(); c.moveTo(cx, Pd); c.lineTo(cx, Pd + H); c.stroke();
  c.fillStyle = mute; c.textAlign = 'center'; c.fillText('← dozadu   ±' + fmt(xm, 0) + ' cm   dopredu →', cx, cv.height - 10 * D);
  c.textAlign = 'right'; [y0, 0, y1].forEach(q => c.fillText(fmt(q, 2) + ' m', cv.width - 6 * D, Y(q)));
  const line = (P2, colr, dash) => { c.setLineDash(dash ? [6 * D, 5 * D] : []); c.strokeStyle = colr; c.lineWidth = 2.5 * D; c.beginPath(); P2.forEach(([x, y], i) => i ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y))); c.stroke(); c.setLineDash([]); };
  line(pb, '#d63cbd', true); line(pa, '#d7261e', false);
  cv.onpointerdown = null;
}
$('chSel').addEventListener('change', chart);
// kostra a uhly tela na videu: prepínač (zapamätá sa v zariadení)
let skelOn = true; try { skelOn = localStorage.getItem('wla-skel') !== '0'; } catch (_) {}
function skelUI() { const b = $('skelBtn'); b.setAttribute('aria-pressed', skelOn ? 'true' : 'false'); b.textContent = skelOn ? 'Telo: zap.' : 'Telo: vyp.'; }
function toggleSkel() { skelOn = !skelOn; try { localStorage.setItem('wla-skel', skelOn ? '1' : '0'); } catch (_) {} skelUI(); draw(); log('skel', { on: skelOn ? 1 : 0 }); }
$('skelBtn').addEventListener('click', e => { e.stopPropagation(); toggleSkel(); });
$('skelBtn').addEventListener('pointerdown', e => e.stopPropagation());
skelUI();
window.addEventListener('resize', fit);
/* ---------- uložené analýzy (v tomto zariadení: IndexedDB, video a dáta zvlášť) ---------- */
const newId = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const DB = (() => {
  let p = null;
  const open = () => p || (p = new Promise((res, rej) => {
    try {
      const r = indexedDB.open('wla', 1);
      r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('projects', { keyPath: 'id' }); d.createObjectStore('videos'); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error('blocked'));
    } catch (e) { rej(e); }
  }));
  const tx = async (store, mode, fn) => {
    const d = await open();
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode), rq = fn(t.objectStore(store)); let out;
      if (rq) rq.onsuccess = () => { out = rq.result; };
      t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('abort'));
    });
  };
  return {
    put: (st, val, key) => tx(st, 'readwrite', o => key === undefined ? o.put(val) : o.put(val, key)),
    get: (st, key) => tx(st, 'readonly', o => o.get(key)),
    all: st => tx(st, 'readonly', o => o.getAll()),
    del: (st, key) => tx(st, 'readwrite', o => o.delete(key))
  };
})();
/* ---------- synchronizácia cez internet: Supabase z trénerskej appky (účet trénera) ---------- */
// verejná adresa a verejný kľúč databázy (sú v každom prehliadači, dáta chránia pravidlá v databáze a prihlásenie)
const SB_URL = 'https://njakrgkakaqcasxqizdo.supabase.co', SB_KEY = 'sb_publishable_8DcAUPRx4Og6vR4G1YR9Vw_hDQLf0Gt';
const VMAX = 50 * 1048576; // limit súboru v bezplatnom Supabase
const Cloud = (() => {
  let sb = null, lib = null, user = null, busy = null, again = false, lastAt = 0, stat = '', synced = {}, vErr = '';
  try { synced = JSON.parse(localStorage.getItem('wla-synced') || '{}'); } catch (_) {}
  const keep = () => { try { localStorage.setItem('wla-synced', JSON.stringify(synced)); } catch (_) {} };
  const dels = () => { try { return JSON.parse(localStorage.getItem('wla-del') || '{}'); } catch (_) { return {}; } };
  const setDels = d => { try { localStorage.setItem('wla-del', JSON.stringify(d)); } catch (_) {} };
  const say = t => { stat = t; cloudUI(); };
  const loadLib = () => lib || (lib = new Promise((res, rej) => {
    if (window.supabase && window.supabase.createClient) return res(window.supabase);
    const s = document.createElement('script'); s.src = 'vendor/supabase.js';
    s.onload = () => window.supabase && window.supabase.createClient ? res(window.supabase) : rej(new Error('knižnica'));
    s.onerror = () => { lib = null; rej(new Error('knižnica sa nenačítala')); };
    document.head.appendChild(s);
  }));
  async function client() {
    if (sb) return sb;
    const L = await loadLib();
    sb = L.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'wla-auth', detectSessionInUrl: false } });
    const { data } = await sb.auth.getSession(); user = data && data.session ? data.session.user : null;
    sb.auth.onAuthStateChange((ev, ses) => { user = ses ? ses.user : null; cloudUI(); saveUI(); });
    return sb;
  }
  const msg = e => {
    const t = String(e && (e.message || e.error_description || e.error) || e || '');
    if (/Invalid login/i.test(t)) return 'Nesprávny e-mail alebo heslo.';
    if (/Email not confirmed/i.test(t)) return 'E-mail ešte nie je potvrdený.';
    if (/row-level security|violates|Unauthorized|403/i.test(t)) return 'Tento účet nemá povolené ukladanie (zatiaľ len tréner).';
    if (/wl_analyses|PGRST205|42P01|Bucket not found/i.test(t)) return 'V databáze ešte chýba príprava – spusti súbor wl_sync.sql v Supabase.';
    if (/Failed to fetch|NetworkError|Load failed|network/i.test(t)) return 'Bez internetu – synchronizuje sa, keď bude pripojenie.';
    if (/maximum allowed size|Payload too large|413/i.test(t)) return 'Video je väčšie ako 50 MB, do cloudu ide len analýza.';
    return t || 'chyba';
  };
  const ext = (b, p) => { const n = (p.file && p.file.name || b.name || '').toLowerCase(), t = b.type || (p.file && p.file.type) || ''; return /\.mov$/.test(n) || /quicktime/.test(t) ? 'mov' : /webm/.test(t) ? 'webm' : 'mp4'; };
  const ctype = (b, p) => b.type || (p.file && p.file.type) || (ext(b, p) === 'mov' ? 'video/quicktime' : 'video/mp4');
  async function localDel(p, all) {
    await DB.del('projects', p.id);
    if (!all.some(q => q.id !== p.id && q.videoId === p.videoId)) await DB.del('videos', p.videoId);
    delete synced[p.id];
  }
  async function push(p, rows) {
    const uid = user.id;
    let vpath = p.vpath || null;
    if (!vpath) { const o = rows.find(r => r.video_id === p.videoId && r.video_path && !r.deleted); if (o) vpath = o.video_path; }
    const data = Object.assign({}, p); delete data.vpath;
    // najprv analýza (aby bola v cloude aj keby video zlyhalo), potom video
    say('Nahrávam analýzu: ' + p.name + '…');
    const { error } = await sb.from('wl_analyses').upsert({ owner_id: uid, id: p.id, video_id: p.videoId, video_path: vpath, updated: p.updated, deleted: false, data }, { onConflict: 'owner_id,id' });
    if (error) throw error;
    synced[p.id] = p.updated;
    if (!vpath) {
      const b = await DB.get('videos', p.videoId);
      if (b && b.size <= VMAX) {
        const path = `${uid}/${p.videoId}.${ext(b, p)}`;
        say('Nahrávam video: ' + p.name + ' (' + fmt(b.size / 1048576, 1) + ' MB)…');
        // Safari pošle video z IndexedDB ako prázdny súbor → najprv ho celé načítať do pamäte
        let buf = null; try { buf = await b.arrayBuffer(); } catch (e) { log('vidRead', { msg: String(e && e.message || e) }); }
        const up = buf && buf.byteLength ? await sb.storage.from('wl-videos').upload(path, buf, { upsert: true, contentType: ctype(b, p) })
          : { error: { message: 'video sa v tomto zariadení nedá prečítať – otvor analýzu a ulož ju znova' } };
        if (up.error) { vErr = msg(up.error) + ' [' + (up.error.statusCode || up.error.status || '') + ' ' + (up.error.message || '') + ']'; log('vidErr', { msg: vErr }); }
        else {
          const u2 = await sb.from('wl_analyses').update({ video_path: path }).eq('owner_id', uid).eq('id', p.id);
          if (u2.error) throw u2.error;
          vpath = path;
        }
      }
    }
    if (vpath !== (p.vpath || null)) { const cur = await DB.get('projects', p.id); if (cur && cur.updated === p.updated) await DB.put('projects', Object.assign(cur, { vpath })); }
  }
  async function pushDel(id, r, rows) {
    const { error } = await sb.from('wl_analyses').update({ deleted: true, data: null, updated: Date.now() }).eq('owner_id', user.id).eq('id', id);
    if (error) throw error;
    if (r.video_path && !rows.some(q => q.id !== id && !q.deleted && q.video_path === r.video_path)) await sb.storage.from('wl-videos').remove([r.video_path]);
    r.deleted = true;
  }
  async function run() {
    if (!user) return;
    say('Synchronizujem…'); vErr = '';
    const { data: rows, error } = await sb.from('wl_analyses').select('id,video_id,video_path,updated,deleted');
    if (error) throw error;
    const R = new Map(rows.map(r => [r.id, r]));
    // 1) vymazané v tomto zariadení → vymazať aj v cloude
    const D = dels();
    for (const id of Object.keys(D)) { const r = R.get(id); if (r && !r.deleted && r.updated <= D[id]) await pushDel(id, r, rows); delete D[id]; setDels(D); }
    // 2) z tohto zariadenia do cloudu
    let all = await DB.all('projects'), up = 0, down = 0, gone = 0;
    const C = new Set(rows.filter(r => !r.deleted).map(r => r.id));
    for (const p of all.slice()) {
      const r = R.get(p.id);
      if (r && r.deleted && r.updated >= p.updated) { await localDel(p, all); all = all.filter(q => q.id !== p.id); gone++; continue; }
      if (!r || r.deleted || r.updated < p.updated) { await push(p, rows); up++; C.add(p.id); continue; }
      if (r.updated === p.updated) {
        synced[p.id] = p.updated;
        if (!r.video_path && !p.vpath) { const b = await DB.get('videos', p.videoId); if (b && b.size <= VMAX) { await push(p, rows); up++; } }
        else if (r.video_path && p.vpath !== r.video_path) await DB.put('projects', Object.assign(p, { vpath: r.video_path }));
      }
    }
    // 3) z cloudu do tohto zariadenia (videá sa stiahnu až pri otvorení)
    const L = new Map(all.map(p => [p.id, p]));
    const need = rows.filter(r => !r.deleted && (!L.has(r.id) || L.get(r.id).updated < r.updated)).map(r => r.id);
    for (let i = 0; i < need.length; i += 20) {
      say('Sťahujem analýzy… ' + Math.min(i + 20, need.length) + '/' + need.length);
      const { data: got, error: e2 } = await sb.from('wl_analyses').select('id,video_path,updated,data').in('id', need.slice(i, i + 20));
      if (e2) throw e2;
      for (const r of got) { if (!r.data) continue; const p = Object.assign({}, r.data, { id: r.id, updated: r.updated, vpath: r.video_path || null }); await DB.put('projects', p); synced[r.id] = r.updated; down++; }
    }
    keep(); lastAt = Date.now();
    const parts = [up && 'nahrané ' + up, down && 'stiahnuté ' + down, gone && 'vymazané ' + gone].filter(Boolean);
    say('Synchronizované ' + new Date().toLocaleTimeString('sk-SK', { hour: '2-digit', minute: '2-digit' }) + ' · v tomto zariadení ' + (all.length + down) + ', v cloude ' + C.size + (parts.length ? ' (' + parts.join(', ') + ')' : '') + (vErr ? ' · video sa nenahralo: ' + vErr : ''));
    log('sync', { up, down, gone, rows: rows.length });
    if (up || down || gone) { projCount(); if (!$('projDlg').hidden) { S.plist = (await DB.all('projects')).sort((a, b) => b.updated - a.updated); renderList(); } }
    saveUI();
  }
  function sync() {
    if (!user) return Promise.resolve();
    if (busy) { again = true; return busy; }
    busy = run().catch(e => { keep(); say(msg(e)); log('syncErr', { msg: String(e && e.message || e) }); })
      .finally(() => { busy = null; if (again) { again = false; sync(); } });
    return busy;
  }
  return {
    user: () => user, status: () => stat, isSynced: id => id in synced,
    async init() { if (!localStorage.getItem('wla-auth')) return; try { await client(); cloudUI(); saveUI(); if (user) sync(); } catch (e) { say(msg(e)); } },
    async signIn(email, password) {
      await client();
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw new Error(msg(error));
      user = data.user; cloudUI(); saveUI(); log('signin', {}); sync();
    },
    async signOut() { try { await client(); await sb.auth.signOut(); } catch (_) {} user = null; synced = {}; keep(); stat = ''; cloudUI(); saveUI(); if (!$('projDlg').hidden) renderList(); },
    sync, soon() { if (user && Date.now() - lastAt > 20000) sync(); },
    forget(id) { const d = dels(); d[id] = Date.now(); setDels(d); delete synced[id]; keep(); },
    async video(p) {
      await client(); if (!user) throw new Error('nie si prihlásený');
      const { data, error } = await sb.storage.from('wl-videos').download(p.vpath);
      if (error) throw new Error(msg(error));
      const f = new File([data], p.file && p.file.name || 'video.' + (/\.mov$/i.test(p.vpath) ? 'mov' : 'mp4'), { type: data.type || p.file && p.file.type || 'video/mp4' });
      await DB.put('videos', f, p.videoId);
      return f;
    }
  };
})();
function cloudUI() {
  const u = Cloud.user(), st = Cloud.status();
  if (!$('cIn')) return;
  $('cIn').hidden = !u; $('cOut').hidden = !!u;
  if (u) { $('cWho').textContent = 'Prihlásený: ' + (u.email || ''); $('cStat').textContent = st; }
  else $('cMsg').textContent = st && !/Synchroniz/.test(st) ? st : '';
}
const KIND_NAME = { trh: 'Trh', prem: 'Prem', vytah: 'Výťah', nadhod: 'Nadhod', drep: 'Drep', pozdvih: 'Pozdvih' };
const SETTINGS = ['kind', 'facing', 'floor', 'plate', 'barkg', 'bodykg', 'hcm', 'arate', 'prate', 'bodyOn'];
const getSet = () => Object.fromEntries(SETTINGS.map(id => [id, $(id).type === 'checkbox' ? $(id).checked : $(id).value]));
const setSet = o => { for (const id of SETTINGS) if (o && id in o) { if ($(id).type === 'checkbox') $(id).checked = !!o[id]; else $(id).value = o[id]; } };
const fdate = t => new Date(t).toLocaleDateString('sk-SK', { day: 'numeric', month: 'numeric', year: 'numeric' });
function saveUI() {
  $('save').disabled = !S.res || S.busy;
  $('savedAs').textContent = S.proj ? 'Uložené: ' + S.proj.name + (S.dirty ? ' · neuložené zmeny' : Cloud.user() ? (Cloud.isSynced(S.proj.id) ? ' · aj v cloude' : ' · čaká na synchronizáciu') : '') : '';
}
function thumb() {
  const c = document.createElement('canvas'), w = 160, h = Math.round(160 * S.H / S.W);
  c.width = w; c.height = Math.min(h, 284);
  const x = c.getContext('2d');
  try { x.drawImage(v, 0, 0, w, h); x.drawImage(ov, 0, 0, w, h); return c.toDataURL('image/jpeg', 0.7); } catch (_) { return ''; }
}
function openSave() {
  if (!S.res) return;
  const m = S.res.m, kg = $('barkg').value, p = S.proj;
  $('sName').value = p ? p.name : `${KIND_NAME[$('kind').value] || 'Analýza'}${kg ? ' ' + kg + ' kg' : ''} · ${fdate(Date.now())}`;
  $('sClient').value = p ? p.client || '' : (localStorage.getItem('wla-lastClient') || '');
  $('sNote').value = p ? p.note || '' : '';
  $('sNew').hidden = !p; $('sMsg').textContent = '';
  $('sInfo').textContent = 'Uloží sa video, úsek, kalibrácia, dráha, kresby, nastavenia aj výsledky – ' + (Cloud.user() ? 'v tomto zariadení a cez internet aj v tvojich ďalších zariadeniach.' : 'len v tomto zariadení. (Pre telefón aj počítač sa prihlás v Moje analýzy.)');
  $('saveDlg').hidden = false; $('sName').focus();
  log('saveDlg', { proj: !!p });
}
async function doSave(asNew) {
  const name = $('sName').value.trim() || 'Analýza', client = $('sClient').value.trim(), note = $('sNote').value.trim();
  const m = S.res.m, old = asNew ? null : S.proj;
  const proj = {
    id: old ? old.id : newId('p'), videoId: S.videoId, name, client, note,
    created: old ? old.created : Date.now(), updated: Date.now(), ver: VER,
    set: getSet(), tin: S.tin, tout: S.tout, cal: S.cal, track: S.track, draw: S.draw, body: S.body || null,
    file: { name: S.file && S.file.name || '', size: S.file && S.file.size || 0, type: S.file && S.file.type || '' },
    W: S.W, H: S.H, dur: v.duration, thumb: thumb(),
    sum: { kind: $('kind').value, kg: +$('barkg').value || 0, vmax: m.vmax, ymax: m.ymax, drop: m.drop, pmax: m.pmax, fs: m.fs, warn: S.res.warn.length }
  };
  $('sMsg').textContent = 'Ukladám…';
  try {
    if (!S.videoStored) { await DB.put('videos', S.file, S.videoId); S.videoStored = true; }
    await DB.put('projects', proj);
    try { localStorage.setItem('wla-lastClient', client); } catch (_) {}
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    S.proj = proj; S.projId = proj.id; S.dirty = false;
    $('fname').textContent = name + (client ? ' · ' + client : '');
    $('saveDlg').hidden = true; saveUI(); projCount();
    $('hint').textContent = 'Analýza uložená: ' + name + '. Nájdeš ju v Moje analýzy.';
    Cloud.sync(); histUI();
    log('saved', { id: proj.id, asNew: !!asNew, pts: S.track.length });
  } catch (e) {
    log('saveErr', { msg: String(e && e.message || e) });
    $('sMsg').textContent = 'Uloženie zlyhalo (' + (e && e.name || 'chyba') + '). ' + (/Quota/i.test(e && e.name || '') ? 'Málo miesta – vymaž staršie analýzy.' : 'Ukladanie funguje v aplikácii z plochy alebo na adrese performanceforsport.github.io/wl-analyzer.');
  }
}
async function projCount() {
  try { const n = (await DB.all('projects')).length; $('projBtn').textContent = 'Moje analýzy' + (n ? ' (' + n + ')' : ''); $('pickProj').textContent = n ? `Otvoriť uloženú analýzu (${n})` : ''; $('pickProj').hidden = !n; }
  catch (_) { $('projBtn').textContent = 'Moje analýzy'; }
}
async function openList(mode) {
  S.listMode = mode === 'cmp' || mode === 'duoA' || mode === 'duoB' ? mode : 'open';
  $('pTitle').textContent = S.listMode === 'cmp' ? 'Porovnať s uloženým pokusom' : S.listMode.startsWith('duo') ? (S.listMode === 'duoA' ? 'Ľavé video: vyber analýzu' : 'Pravé video: vyber analýzu') : 'Moje analýzy';
  $('projDlg').hidden = false; $('pList').innerHTML = '<p class="ver">Načítavam…</p>';
  let list = [];
  try { list = await DB.all('projects'); }
  catch (e) { $('pList').innerHTML = '<p>Ukladanie tu nie je dostupné. Otvor aplikáciu z ikony na ploche alebo na adrese performanceforsport.github.io/wl-analyzer.</p>'; return; }
  try { const est = await navigator.storage.estimate(); $('pStore').textContent = `Zaberá ${fmt(est.usage / 1048576, 0)} MB z ${fmt(est.quota / 1073741824, 1)} GB dostupných v tomto zariadení.`; } catch (_) { $('pStore').textContent = ''; }
  S.plist = list.sort((a, b) => b.updated - a.updated); renderList();
  cloudUI(); Cloud.sync();
}
function renderList() {
  const q = ($('pSearch').value || '').trim().toLowerCase();
  const L = (S.plist || []).filter(p => !q || (p.name + ' ' + (p.client || '') + ' ' + (p.note || '')).toLowerCase().includes(q));
  if (!L.length) { $('pList').innerHTML = `<p class="ver">${S.plist && S.plist.length ? 'Nič sa nenašlo.' : 'Zatiaľ žiadne uložené analýzy. Po analýze stlač Uložiť analýzu.'}</p>`; return; }
  $('pList').innerHTML = L.map(p => {
    const u = p.sum || {};
    const met = [u.vmax != null ? fmt(u.vmax) + ' m/s' : '', u.ymax != null ? fmt(u.ymax) + ' m' : '', u.drop != null ? 'pokles ' + fmt(u.drop * 100, 1) + ' cm' : '', u.pmax != null ? fmt(u.pmax, 0) + ' W' : ''].filter(Boolean).join(' · ');
    return `<li data-id="${esc(p.id)}">${p.thumb ? `<img src="${esc(p.thumb)}" alt="">` : '<span class="noimg"></span>'}
      <div class="pi"><b>${esc(p.name)}</b><span>${esc(p.client || 'bez klienta')} · ${esc(fdate(p.updated))}${Cloud.user() ? (Cloud.isSynced(p.id) ? ' · v cloude' : ' · čaká na sync') : ''}</span><span>${esc(met)}</span>${p.note ? `<span class="pn">${esc(p.note)}</span>` : ''}</div>
      <div class="pb">${S.listMode.startsWith('duo') ? '<button data-a="duo" class="pri">Vybrať</button>' : S.listMode === 'cmp' ? (p.id === S.projId ? '<span class="ver">otvorená</span>' : '<button data-a="cmp" class="pri">Porovnať</button>') : '<button data-a="open">Otvoriť</button><button data-a="del">Vymazať</button>'}</div></li>`;
  }).join('');
}
// video k uloženej analýze: z tohto zariadenia, inak stiahnuť z cloudu (s hláškou v zozname)
async function projVideo(p, act) {
  let blob = await DB.get('videos', p.videoId);
  if (!blob && p.vpath) {
    const b = $('pList').querySelector(`li[data-id="${CSS.escape(p.id)}"] [data-a="${act}"]`), lbl = b && b.textContent; if (b) { b.disabled = true; b.textContent = 'Sťahujem video…'; }
    try { blob = await Cloud.video(p); }
    catch (e) { if (b) { b.disabled = false; b.textContent = lbl; } $('pList').insertAdjacentHTML('afterbegin', `<p>Video sa nepodarilo stiahnuť (${esc(e && e.message || e)}). Skontroluj internet a prihlásenie.</p>`); return null; }
  }
  if (!blob) $('pList').insertAdjacentHTML('afterbegin', '<p>Video k tejto analýze nie je v tomto zariadení' + (Cloud.user() ? ' ani v cloude (bolo väčšie ako 50 MB alebo sa ešte nenahralo). Otvor ju v zariadení, kde si ju uložil.' : '. Ak si ju uložil v inom zariadení, prihlás sa hore.') + '</p>');
  return blob || null;
}
async function openProject(id) {
  try {
    const p = await DB.get('projects', id); if (!p) return;
    const blob = await projVideo(p, 'open'); if (!blob) return;
    $('projDlg').hidden = true;
    setSet(p.set);
    loadFile(blob, p);
  } catch (e) { log('openErr', { msg: String(e && e.message || e) }); }
}
function restoreProject(p) {
  S.pending = null;
  S.tin = p.tin || 0; S.tout = p.tout || v.duration; trimUI();
  S.cal = p.cal; S.track = p.track || []; S.draw = p.draw || []; S.cands = []; S.body = p.body || null;
  S.proj = p; S.projId = p.id; S.dirty = false; S.videoStored = true;
  compute(); S.dirty = false; setMode(S.track.length ? 'view' : 'ready');
  $('hint').textContent = `Otvorená analýza: ${p.name}${p.client ? ' · ' + p.client : ''} (${fdate(p.updated)}).`;
  seekTo((p.cal && p.cal.t || S.tin) + 0.0005).then(refresh);
  saveUI(); log('opened', { id: p.id, pts: S.track.length });
}
async function delProject(id, li) {
  const b = li.querySelector('[data-a="del"]');
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Naozaj vymazať?'; b.classList.add('danger'); setTimeout(() => { if (b.isConnected) { b.dataset.sure = ''; b.textContent = 'Vymazať'; b.classList.remove('danger'); } }, 4000); return; }
  try {
    const p = await DB.get('projects', id); await DB.del('projects', id);
    const rest = p ? (await DB.all('projects')).filter(q => q.videoId === p.videoId) : [];
    if (p && !rest.length) await DB.del('videos', p.videoId);
    if (S.projId === id) { S.proj = null; S.projId = null; S.videoStored = !!rest.length; saveUI(); }
    Cloud.forget(id);
    S.plist = S.plist.filter(q => q.id !== id); renderList(); projCount(); log('deleted', { id }); Cloud.sync();
  } catch (e) { log('delErr', { msg: String(e && e.message || e) }); }
}
/* ---------- porovnanie dvoch pokusov (uložený pokus cez aktuálny) ---------- */
function analyzeProj(p) {
  const st = p.set || {}, c = p.cal; if (!c || !p.track || p.track.length < 6) return null;
  const r = Math.hypot(c.ex - c.cx, c.ey - c.cy), kind = KIND[st.kind] || 'A', plate = +st.plate || 450;
  const res = P.analyze(p.track.slice().sort((a, b) => a.t - b.t), { r, cx: c.cx, cy: c.cy, dir: +st.facing || 0, plateMm: plate, fromFloor: st.floor !== false, cutoff: 12, kind, barKg: +st.barkg || 0, bodyKg: +st.bodykg || 0, heightCm: +st.hcm || 0 });
  if (!res) return null;
  let bres = null;
  if (p.body) {
    const tr = p.track, m = res.m, near = t => { let b = null, d = 0.08; for (const q of tr) { const e = Math.abs(q.t - t); if (e < d) { d = e; b = q.y; } } return b; };
    bres = P.body(p.body, { scale: res.scale, depthK: depthK(p.W, p.H, r, plate), dir: m.dir, kind, ev: { tStart: res.T[m.iStart], tYmax: res.T[m.iYmax], tVmax: res.T[m.iVmax], tCatch: m.iCatch != null ? res.T[m.iCatch] : null }, barY: near });
  }
  return { res, bres };
}
async function cmpProject(id) {
  try {
    const p = await DB.get('projects', id); if (!p) return;
    const a = analyzeProj(p);
    if (!a) { $('pList').insertAdjacentHTML('afterbegin', '<p>Tento pokus nemá dráhu činky – najprv ho analyzuj.</p>'); return; }
    S.cmp = Object.assign({ id, name: p.name, client: p.client || '', date: p.updated, kg: p.sum && p.sum.kg }, a);
    $('projDlg').hidden = true; log('cmp', { id });
    cmpUI(); draw();
    if ($('chSel').value === 'bar' || $('chSel').value === 'body') $('chSel').value = 'cmpv';
    chart(); $('cmpBox').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (e) { log('cmpErr', { msg: String(e && e.message || e) }); }
}
function cmpUI() {
  const C = S.cmp, box = $('cmpBox');
  $('cmpBtn').disabled = !S.res || S.busy; $('duoAdd').disabled = !S.file || S.busy || S.phase === 'trim'; $('cmpClr').hidden = !C;
  [...$('chSel').options].forEach(o => { if (o.value.startsWith('cmp')) o.hidden = !C; });
  if (!C || !S.res) { box.innerHTML = ''; box.hidden = true; if (!C && $('chSel').value.startsWith('cmp')) $('chSel').value = 'bar'; return; }
  box.hidden = false;
  box.innerHTML = `<div class="bhead">Porovnanie <span class="ver">· teraz vs. <b style="color:#d63cbd">${esc(C.name)}</b>${C.client ? ' · ' + esc(C.client) : ''} · ${esc(fdate(C.date))}</span></div>` +
    cmpTable(S.res, S.bres, C.res, C.bres, 'Teraz', 'Porovnanie') + `<p class="ver bnote">Na videu je dráha porovnávaného pokusu fialovou prerušovanou čiarou, zarovnaná na štart. Grafy: Porovnanie rýchlosti a dráhy.</p>`;
}
// tabuľka metrík dvoch pokusov: A, B, rozdiel A − B
function cmpTable(RA, BA, RB, BB, hA, hB) {
  const a = RA.m, b = RB.m, ab = BA && BA.m, bb = BB && BB.m;
  const rows = [
    ['Vmax', a.vmax, b.vmax, 'm/s', 1, 2], ['Ymax', a.ymax, b.ymax, 'm', 1, 2], ['Pokles pri zachytení', a.drop, b.drop, 'cm', 100, 1],
    ['Výška zachytenia', a.catchRel, b.catchRel, '% Ymax', 1, 0], ['X1 k telu', a.x1, b.x1, 'cm', 100, 1], ['X2 od tela', a.x2, b.x2, 'cm', 100, 1],
    ['Slučka', a.xloop, b.xloop, 'cm', 100, 1], ['Strata rýchlosti v prechode', a.vloss, b.vloss, 'm/s', 1, 2], ['Čas podsedu', a.tUnder, b.tUnder, 's', 1, 2],
    ['Max. výkon', a.pmax, b.pmax, 'W', 1, 0], ['Rýchlosť presunu pod činku', ab && ab.vHipDown, bb && bb.vHipDown, 'm/s', 1, 2],
    ['Uhol kolena v zachytení', ab && ab.kneeCatch, bb && bb.kneeCatch, '°', 1, 0], ['Bedro pri vystretí', ab && ab.hipExt, bb && bb.hipExt, '°', 1, 0]
  ].filter(r => r[1] != null || r[2] != null);
  const f = (x, k, d) => x == null ? '–' : fmt(x * k, d), df = (x, y, k, d) => { if (x == null || y == null) return ''; const q = +((x - y) * k).toFixed(d); return q === 0 ? '0' : (q > 0 ? '+' : '') + fmt(q, d); };
  return `<table class="btab"><thead><tr><th></th><th>${hA}</th><th style="color:#d63cbd">${hB}</th><th>Rozdiel</th></tr></thead><tbody>` +
    rows.map(([n, x, y, u, k, d]) => `<tr><td>${n}</td><td>${f(x, k, d)}</td><td>${f(y, k, d)}</td><td>${df(x, y, k, d)} <span class="ver">${u}</span></td></tr>`).join('') + '</tbody></table>';
}
$('cmpBtn').addEventListener('click', () => openList('cmp'));
$('cmpClr').addEventListener('click', () => { S.cmp = null; cmpUI(); draw(); chart(); });
$('save').addEventListener('click', openSave);
$('sOk').addEventListener('click', () => doSave(false));
$('sNew').addEventListener('click', () => doSave(true));
$('sCancel').addEventListener('click', () => { $('saveDlg').hidden = true; });
$('saveDlg').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); doSave(false); } if (e.key === 'Escape') $('saveDlg').hidden = true; });
$('projBtn').addEventListener('click', () => openList());
$('backBtn').addEventListener('click', goHome);
$('pickProj').addEventListener('click', () => openList());
$('pClose').addEventListener('click', () => { $('projDlg').hidden = true; });
$('pSearch').addEventListener('input', renderList);
$('pList').addEventListener('click', e => { const b = e.target.closest('button[data-a]'), li = e.target.closest('li[data-id]'); if (!b || !li) return; if (b.dataset.a === 'open') openProject(li.dataset.id); else if (b.dataset.a === 'cmp') cmpProject(li.dataset.id); else if (b.dataset.a === 'duo') Duo.pickProj(S.listMode === 'duoA' ? 0 : 1, li.dataset.id); else delProject(li.dataset.id, li); });
document.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's' && !$('app').hidden) { e.preventDefault(); if (!$('save').disabled) openSave(); } if (e.key === 'Escape') { $('projDlg').hidden = true; } });
// zmena po uložení = neuložené zmeny
['kind', 'facing', 'floor', 'plate', 'barkg', 'bodykg', 'hcm'].forEach(id => $(id).addEventListener('change', () => { if (S.proj) { S.dirty = true; saveUI(); } }));
// prihlásenie a synchronizácia
$('cForm').addEventListener('submit', async e => {
  e.preventDefault();
  const em = $('cEmail').value.trim(), pw = $('cPass').value;
  if (!em || !pw) { $('cMsg').textContent = 'Zadaj e-mail a heslo.'; return; }
  $('cGo').disabled = true; $('cMsg').textContent = 'Prihlasujem…';
  try { await Cloud.signIn(em, pw); $('cPass').value = ''; $('cMsg').textContent = ''; if (!$('projDlg').hidden) renderList(); }
  catch (er) { $('cMsg').textContent = er && er.message || String(er); }
  $('cGo').disabled = false;
});
$('cSync').addEventListener('click', () => Cloud.sync());
$('cLogout').addEventListener('click', () => Cloud.signOut());
window.addEventListener('online', () => Cloud.sync());
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') Cloud.soon(); });
projCount(); Cloud.init();

/* ---------- séria: opakovania a únava ---------- */
function repsHTML() {
  const R = S.res, m = R && R.m; if (!m || !m.reps || !m.reps.length) return '';
  const B = S.bres, kneeAt = t => { if (!B) return null; const i = Math.round((t - B.T[0]) / B.dt); return i >= 0 && i < B.T.length ? B.knee[i] : null; };
  const down = m.kind === 'D' || m.kind === 'C';
  let h = '<div class="bhead ihead">Séria: ' + m.reps.length + (m.reps.length === 1 ? ' opakovanie' : m.reps.length < 5 ? ' opakovania' : ' opakovaní') + ibtn('Séria') + itxt('Séria') + '</div>';
  if (m.reps.length > 1) h += card('Pokles rýchlosti v sérii', fmt(m.vl, 0), '%', 'z najrýchlejšieho na posledné opakovanie');
  h += card('Najrýchlejšie opakovanie (priem.)', fmt(m.repBest), 'm/s', 'priemerná rýchlosť hore');
  const kn = m.reps.some(r => kneeAt(R.T[r.iBottom]) != null);
  h += `<div class="tscroll"><table class="btab reps"><thead><tr><th>#</th><th>Priem. hore</th><th>Max.</th><th>Pokles</th><th>${down ? 'Dole' : 'Hore'} / pauza / ${down ? 'hore' : 'dole'}</th><th>Rozsah</th>${kn ? '<th>Koleno dole</th>' : ''}</tr></thead><tbody>` +
    m.reps.map(r => {
      const tempo = down ? [r.tDown, r.pause, r.tUp] : [r.tUp, r.hold, r.tDown];
      const kv = kn ? kneeAt(R.T[r.iBottom]) : null;
      return `<tr data-t="${r.t0}"><td>${r.n}</td><td>${fmt(r.mcv)}</td><td>${fmt(r.pv)}</td><td>${r.vlRel < 0.5 ? '–' : '−' + fmt(r.vlRel, 0) + ' %'}</td><td>${tempo.map(x => x == null ? '–' : fmt(x, 1)).join(' / ')} s</td><td>${fmt(r.rom * 100, 0)} cm</td>${kn ? `<td>${kv == null ? '–' : fmt(kv, 0) + '°'}</td>` : ''}</tr>`;
    }).join('') + '</tbody></table></div><p class="ver bnote">Rýchlosti v m/s. Pokles = o koľko je opakovanie pomalšie ako najrýchlejšie. Ťukni na riadok a ukáže začiatok opakovania.</p>';
  return h;
}

/* ---------- na ďalší tréning: 3 najdôležitejšie veci s aktuálnym číslom a cieľom ---------- */
function fixes() {
  const R = S.res; if (!R) return [];
  const m = R.m, k = m.kind, snatch = $('kind').value === 'trh', b = S.bres && S.bres.m, T = i => i == null ? null : R.T[i], out = [];
  const add = (sev, name, cur, goal, t) => { if (sev > 1) out.push({ sev, name, cur, goal, t }); };
  const cm = x => fmt(x * 100, 1) + ' cm';
  if (k === 'A' || k === 'B') {
    add(m.vloss / 0.05, 'Plynulejší ťah cez prechod', fmt(m.vloss) + ' m/s straty', 'bez straty rýchlosti (do 0,05 m/s)', T(m.iTrB));
    add(m.x2 / 0.08, 'Činka bližšie pri tele v 2. ťahu', 'X2 ' + cm(m.x2), 'do 8 cm (elita 4–8 cm)', T(m.iFwd));
    if (m.x1 != null) add(m.x1 < 0.02 ? 0.02 / Math.max(0.004, m.x1) : 0, 'Činka k telu v 1. ťahu', 'X1 ' + cm(m.x1), '4–8 cm k telu', T(m.iBack));
  }
  if (k === 'A' && m.iCatch != null) {
    add(m.xloop / 0.15, 'Menšia slučka', cm(m.xloop), 'do 15 cm (elita 8–15 cm)', T(m.iCatch));
    if (snatch) {
      add(m.drop / 0.18, 'Rýchlejšie pod činku (menší pokles)', 'pokles ' + cm(m.drop), '13–17 cm', T(m.iCatch));
      if (m.catchRel != null) add(80 / Math.max(1, m.catchRel), 'Zachytiť činku vyššie', fmt(m.catchRel, 0) + ' % Ymax', '82–87 % Ymax', T(m.iCatch));
    }
  }
  if (k === 'C' && m.dipDrift != null) {
    add(m.dipDrift / 0.03, 'Zvislejší podrep', 'posun ' + cm(m.dipDrift), 'do 3 cm', T(m.iDip));
    if (m.dipRel != null) add(m.dipRel < 8 ? 8 / Math.max(1, m.dipRel) : m.dipRel / 12, 'Hĺbka podrepu', fmt(m.dipRel, 1) + ' % výšky', '8–12 % výšky', T(m.iDip));
  }
  if (b && (k === 'A' || k === 'B')) {
    if (b.trunkRise != null) add(b.trunkRise / 12, 'Boky a ramená hore spolu v 1. ťahu', 'trup sa sklopil o ' + fmt(b.trunkRise, 0) + '°', 'do 12° (ideál ≈ 0°)', b.ph.kneePass && b.ph.kneePass.t);
    if (b.hipExt != null) add(165 / Math.max(1, b.hipExt), 'Úplné vystretie v bedrách', fmt(b.hipExt, 0) + '°', 'aspoň 170° (elita ≈ 192°)', b.ph.ext && b.ph.ext.t);
  }
  return out.sort((x, y) => y.sev - x.sev).slice(0, 3);
}
// kvalita záznamu: na koľkých snímkach bol nájdený kotúč a postava + rady k natáčaniu
function quality() {
  const R = S.res; if (!R || S.track.length < 6) return null;
  const tr = S.track, fs = R.m.fs, span = tr[tr.length - 1].t - tr[0].t, exp = Math.max(1, Math.round(span * fs) + 1);
  const good = tr.filter(p => (p.s == null ? 1 : p.s) >= 0.5).length;
  const q = { plate: Math.min(100, 100 * good / Math.max(exp, tr.length)), fs, r: calR(), tips: [] };
  if (S.body && S.body.F) { const F = S.body.F; q.body = 100 * F.filter(f => f.p).length / Math.max(1, F.length); }
  const short = S.tout - tr[tr.length - 1].t > 0.3 && !R.m.reps;
  if (q.plate < 95 || short) q.tips.push('Kotúč musí byť celý v zábere a ostrý počas celého pohybu – nezakrývať ho rukou ani iným vzpieračom, dobré svetlo.');
  if (q.body != null && q.body < 95) q.tips.push('Celý vzpierač v zábere od hlavy po chodidlá, aj počas podsedu a nad hlavou.');
  if (fs < 50) q.tips.push('Natáčaj v 60 fps (Nastavenia → Fotoaparát → Nahrávanie videa). Pri 30 fps sú rýchlosti a časy menej presné.');
  if (q.r > 0 && q.r < 0.035 * Math.min(S.W, S.H)) q.tips.push('Kotúč je v zábere malý – postav telefón bližšie (3–4 m) alebo nepoužívaj široký objektív.');
  q.ok = !q.tips.length;
  return q;
}
function fixesUI() {
  const box = $('fixBox'); if (!S.res) { box.hidden = true; box.innerHTML = ''; return; }
  const F = S.fixes = fixes(), q = quality();
  let h = '<div class="fixhead">Na ďalší tréning</div>';
  h += F.length ? '<ol class="fixes">' + F.map((f, i) => `<li data-i="${i}"><b>${f.name}</b><span>teraz ${f.cur} → cieľ ${f.goal}</span></li>`).join('') + '</ol>'
    : '<p class="ver">Žiadne upozornenie podľa prahov – drž techniku a pridávaj váhu.</p>';
  if (q) h += `<div class="qual ${q.ok ? 'ok' : 'bad'}"><b>Kvalita záznamu:</b> kotúč ${fmt(q.plate, 0)} % snímok${q.body != null ? ', postava ' + fmt(q.body, 0) + ' % snímok' : ''}, ${fmt(q.fs, 0)} fps${q.ok ? ' – v poriadku.' : ''}${q.tips.length ? '<ul>' + q.tips.map(t => `<li>${t}</li>`).join('') + '</ul>' : ''}</div>`;
  box.innerHTML = h; box.hidden = false;
}
$('fixBox').addEventListener('click', e => { const li = e.target.closest('.fixes li'); if (!li) return; const f = S.fixes[+li.dataset.i]; if (!f || f.t == null) return; v.pause(); v.currentTime = f.t + 0.0005; stage.scrollIntoView({ behavior: 'smooth', block: 'center' }); });

/* ---------- história klienta: ten istý klient a cvik ---------- */
const histCache = new Map(), fkg = x => fmt(x, Math.round(x) === x ? 0 : 1);
async function histUI() {
  const box = $('histBox'), client = (S.proj && S.proj.client || '').trim(), ex = $('kind').value;
  if (!S.res) { box.hidden = true; return; }
  if (!client) { box.hidden = false; box.innerHTML = '<div class="bhead">História klienta</div><p class="ver bnote">Ulož analýzu s menom klienta a uvidíš porovnanie s jeho posledným a najlepším pokusom v tomto cviku.</p>'; return; }
  const key = client.toLowerCase(), all = (await DB.all('projects')).filter(p => p.id !== S.projId && (p.client || '').trim().toLowerCase() === key && p.set && p.set.kind === ex && p.track && p.track.length > 5);
  const rows = [];
  for (const p of all) {
    let a = histCache.get(p.id + ':' + p.updated);
    if (a === undefined) { try { a = analyzeProj(p); } catch (_) { a = null; } histCache.set(p.id + ':' + p.updated, a); }
    if (a) rows.push({ p, a, kg: +(p.set.barkg) || 0, date: p.created || p.updated });
  }
  const cur = { cur: 1, a: { res: S.res, bres: S.bres }, kg: +$('barkg').value || 0, date: S.proj ? S.proj.created : Date.now(), p: S.proj };
  const k = S.res.m.kind, speed = r => { const m = r.a.res.m; return k === 'A' || k === 'B' ? m.vmax : m.reps && m.reps.length ? m.repBest : m.vup; };
  const sp = k === 'A' || k === 'B' ? 'Vmax' : 'Priem. hore';
  box.hidden = false;
  if (!rows.length) { box.innerHTML = `<div class="bhead">História: ${esc(client)} · ${esc(KIND_NAME[ex])}</div><p class="ver bnote">Toto je prvá uložená analýza tohto cviku u klienta. Ďalšie sa s ňou budú porovnávať.</p>`; return; }
  rows.sort((x, y) => x.date - y.date);
  const last = rows[rows.length - 1], maxKg = Math.max(...rows.map(r => r.kg)), best = rows.reduce((b, r) => !b || r.kg > b.kg || r.kg === b.kg && speed(r) > speed(b) ? r : b, null);
  const pr = cur.kg > 0 && cur.kg > maxKg;
  const same = rows.filter(r => Math.abs(r.kg - cur.kg) <= 2.5 && cur.kg > 0).pop();
  const d = (x, y, dd, u) => x == null || y == null ? '–' : ((x - y) > 0 ? '+' : (x - y) < 0 ? '−' : '') + fmt(Math.abs(x - y), dd) + ' ' + u;
  let h = `<div class="bhead">História: ${esc(client)} · ${esc(KIND_NAME[ex])} <span class="ver">· ${rows.length} ${rows.length === 1 ? 'predošlá analýza' : rows.length < 5 ? 'predošlé analýzy' : 'predošlých analýz'}</span></div>`;
  const lines = [];
  if (pr) lines.push(`<b class="pr">Osobný rekord v analýzach: ${fkg(cur.kg)} kg</b> (doteraz ${fkg(maxKg)} kg)`);
  if (same) {
    const dv = speed(cur) - speed(same);
    lines.push(`Pri rovnakej váhe (${fkg(same.kg)} kg, ${esc(fdate(same.date))}): ${sp} ${d(speed(cur), speed(same), 2, 'm/s')} – ${Math.abs(dv) < 0.03 ? 'rovnako (rozdiel v rámci presnosti merania)' : dv > 0 ? 'rýchlejšie, zlepšenie' : 'pomalšie'}`);
  }
  lines.push(`Oproti poslednej (${esc(fdate(last.date))}, ${fkg(last.kg)} kg): ${sp} ${d(speed(cur), speed(last), 2, 'm/s')}`);
  if (best && best !== last) lines.push(`Najlepší pokus (${fkg(best.kg)} kg, ${esc(fdate(best.date))}): ${sp} ${fmt(speed(best))} m/s`);
  if (rows.length >= 2) {
    const kgs = rows.slice(-3).map(r => r.kg).concat(cur.kg), up = kgs[kgs.length - 1] - kgs[0];
    lines.push('Trend váhy za posledné analýzy: ' + (up > 2.5 ? 'stúpa' : up < -2.5 ? 'klesá' : 'stagnuje') + ' (' + kgs.map(x => fmt(x, 0)).join(' → ') + ' kg)');
  }
  h += '<ul class="hist">' + lines.map(l => `<li>${l}</li>`).join('') + '</ul>';
  const show = rows.slice(-6).concat(cur).reverse(), mm = r => r.a.res.m;
  h += `<div class="tscroll"><table class="btab"><thead><tr><th>Dátum</th><th>kg</th><th>${sp}</th>${k === 'A' ? '<th>Pokles</th><th>X2</th>' : k === 'B' ? '<th>X2</th>' : '<th>Pokles v sérii</th>'}</tr></thead><tbody>` +
    show.map(r => `<tr${r.cur ? ' class="curr"' : ''}${r.p && !r.cur ? ` data-id="${esc(r.p.id)}"` : ''}><td>${r.cur ? 'teraz' : esc(fdate(r.date))}${r.cur && pr ? ' <span class="pr">OR</span>' : ''}</td><td>${r.kg ? fkg(r.kg) : '–'}</td><td>${speed(r) != null ? fmt(speed(r)) : '–'}</td>${k === 'A' ? `<td>${mm(r).drop != null ? fmt(mm(r).drop * 100, 1) : '–'}</td><td>${mm(r).x2 != null ? fmt(mm(r).x2 * 100, 1) : '–'}</td>` : k === 'B' ? `<td>${mm(r).x2 != null ? fmt(mm(r).x2 * 100, 1) : '–'}</td>` : `<td>${mm(r).vl != null && mm(r).reps && mm(r).reps.length > 1 ? fmt(mm(r).vl, 0) + ' %' : '–'}</td>`}</tr>`).join('') + '</tbody></table></div>';
  h += '<p class="ver bnote">Porovnáva uložené analýzy toho istého klienta a cviku (meno klienta pri uložení). OR = najvyššia váha medzi analýzami.</p>';
  box.innerHTML = h;
}

/* ---------- dve videá vedľa seba: spoločné prehrávanie, krokovanie a zarovnanie ---------- */
const Duo = (() => {
  const STEP = 1 / 60;
  const sides = ['dA', 'dB'].map(id => { const el = $(id); return { el, v: el.querySelector('video'), cv: el.querySelector('canvas'), lab: el.querySelector('.dlab'), url: null, off: 0, a: null, name: '', file: null, tin: null, tout: null, busy: false }; });
  let tau = 0, playing = false, raf = 0;
  const ready = () => sides.filter(d => d.v.src && d.v.readyState >= 1);
  const range = () => { const R = ready(); if (!R.length) return [0, 1]; return [Math.min(...R.map(d => -d.off)), Math.max(...R.map(d => d.v.duration - d.off))]; };
  const clampV = (d, t) => Math.max(0, Math.min((d.v.duration || 0) - 0.001, t));
  function seekAll(t) { tau = t; for (const d of ready()) d.v.currentTime = clampV(d, d.off + tau); ui(); }
  function ui() {
    const [a, b] = range(); const sk = $('dSeek'); sk.min = a; sk.max = b; if (!playing) sk.value = tau;
    const tm = fmt(tau, 3) + ' s', pl = playing ? '❚❚' : '▶︎';
    if ($('dTm').textContent !== tm) $('dTm').textContent = tm;
    if ($('dPlay').textContent !== pl) $('dPlay').textContent = pl;
    sides.forEach(d => { drawSide(d); const p = d.el.querySelector('.dpos'); if (d.v.duration) { p.max = d.v.duration; p.value = d.v.currentTime; } });
  }
  function fitCv(d) { const r = d.v.getBoundingClientRect(), D = dpr(); const w = Math.round(r.width * D), h = Math.round(r.height * D); if (d.cv.width !== w || d.cv.height !== h) { d.cv.width = w; d.cv.height = h; } }
  function drawSide(d) {
    if (!d.v.videoWidth) return;
    fitCv(d); const c = d.cv.getContext('2d'), D = dpr(); c.clearRect(0, 0, d.cv.width, d.cv.height);
    if (!d.a || !$('dOver').checked) return;
    // video je „contain“ v prvku: prepočet pixelov videa na plátno
    const vw = d.v.videoWidth, vh = d.v.videoHeight, k = Math.min(d.cv.width / vw, d.cv.height / vh), ox = (d.cv.width - vw * k) / 2, oy = (d.cv.height - vh * k) / 2;
    c.save(); c.translate(ox, oy);
    const tr = d.a.track, R = d.a.res, vm = Math.max(0.4, R.m.vmax), sp = t => R.sp[Math.max(0, Math.min(R.T.length - 1, Math.round((t - R.T[0]) / R.m.dt)))];
    c.lineCap = 'round'; c.lineWidth = 3 * D;
    for (let i = 1; i < tr.length; i++) { c.strokeStyle = col(sp(tr[i].t) / vm); c.beginPath(); c.moveTo(tr[i - 1].x * k, tr[i - 1].y * k); c.lineTo(tr[i].x * k, tr[i].y * k); c.stroke(); }
    const ct = d.v.currentTime; let q = null, best = 0.06; for (const p of tr) { const e = Math.abs(p.t - ct); if (e < best) { best = e; q = p; } }
    if (q) { c.fillStyle = '#fff'; c.beginPath(); c.arc(q.x * k, q.y * k, 5 * D, 0, 7); c.fill(); }
    if (d.a.bres) skeletonAt(c, k, D, d.a.bres, ct, d.cv.width / D < 320);
    c.restore();
  }
  function loop() {
    if (!playing) return;
    const R = ready(); if (!R.length) { stop(); return; }
    const m = R[0]; tau = m.v.currentTime - m.off;
    for (const d of R.slice(1)) { const want = d.off + tau; if (want > 0 && want < d.v.duration && Math.abs(d.v.currentTime - want) > 0.05) d.v.currentTime = want; }
    const [, b] = range(); if (tau >= b - 0.01 || R.every(d => d.v.ended || d.v.currentTime >= d.v.duration - 0.02)) { stop(); return; }
    $('dSeek').value = tau; ui(); raf = requestAnimationFrame(loop);
  }
  function play() {
    const R = ready(); if (!R.length) return;
    const [a, b] = range(); if (tau >= b - 0.02) seekAll(a);
    playing = true; const rate = +$('dRate').value;
    for (const d of R) { d.v.playbackRate = rate; d.v.currentTime = clampV(d, d.off + tau); d.v.play().catch(() => {}); }
    loop();
  }
  function stop() { playing = false; cancelAnimationFrame(raf); for (const d of sides) d.v.pause(); const R = ready(); if (R.length) seekAll(R[0].v.currentTime - R[0].off); else ui(); }
  function step(dir) { if (playing) stop(); const [a, b] = range(); seekAll(Math.max(a, Math.min(b, tau + dir * STEP))); }
  function nudge(i, dir) { if (playing) stop(); const d = sides[i]; if (!d.v.src) return; d.off = clampV(d, d.off + dir * STEP) ; d.v.currentTime = clampV(d, d.off + tau); ui(); }
  function sync() { if (playing) stop(); for (const d of ready()) d.off = d.v.currentTime; tau = 0; ui(); log('duoSync', {}); $('dHint').textContent = 'Zarovnané: obe videá teraz začínajú v rovnakom momente.'; }
  function setVideo(i, blob, a, name, after) {
    const d = sides[i];
    d.file = blob; d.tin = d.tout = null; d.clipStart = 0;
    d.el.querySelector('[data-a="trim"]').hidden = !!a; d.el.querySelector('[data-a="ana"]').hidden = !!a;
    if (d.url) URL.revokeObjectURL(d.url);
    d.url = URL.createObjectURL(blob); d.a = a; d.name = name || blob.name || '';
    d.el.querySelector('.dst').classList.add('has');
    d.v.src = d.url; d.v.load();
    d.v.onloadedmetadata = () => {
      // analýza: zarovnať na odlep činky; inak začiatok videa (alebo začiatok strihu)
      d.off = a ? a.res.T[a.res.m.iStart] : 0;
      label(i); seekAll(0); trimLabel(i); cmpUI2();
      if (after) after();
      scheduleAlign();
      if (sides.every(x => x.v.src) && /^Vyber|^Vpravo/.test($('dHint').textContent)) $('dHint').textContent = sides.every(x => x.a) ? 'Obe analýzy sú zarovnané na odlep činky.' : 'Posuň video bez analýzy na odlep činky (◀︎ ▶︎ pod ním) a stlač Zarovnať.';
    };
    d.v.onseeked = () => drawSide(d);
  }
  const seekV = (ve, t) => new Promise(res => { let done = false; const end = () => { if (done) return; done = true; ve.removeEventListener('seeked', end); res(); }; ve.addEventListener('seeked', end); setTimeout(end, 1500); ve.currentTime = t; });
  function showTrim(i, on) { const d = sides[i]; d.el.querySelector('.dtrim').hidden = !on; if (on) trimLabel(i); }
  function trimLabel(i) {
    const d = sides[i], el = d.el.querySelector('.dtl'); if (!d.v.duration) return;
    const a = d.tin != null ? d.tin : 0, b = d.tout != null ? d.tout : d.v.duration;
    el.textContent = d.tin == null && d.tout == null ? 'Posuvníkom nájdi začiatok a koniec, potom Strihať.' : `Úsek ${fmt(a, 2)}–${fmt(b, 2)} s (${fmt(b - a, 2)} s)`;
  }
  async function cut(i) {
    const d = sides[i]; if (!d.file || d.busy) return;
    const tin = d.tin != null ? d.tin : 0, tout = d.tout != null ? d.tout : d.v.duration;
    if (tout - tin < 0.2) { d.el.querySelector('.dtl').textContent = 'Koniec musí byť aspoň 0,2 s za začiatkom.'; return; }
    if (tin <= 0.05 && tout >= d.v.duration - 0.05) { showTrim(i, false); return; }
    if (playing) stop();
    const btns = [...d.el.querySelectorAll('.dtrim button, .dctl button')]; btns.forEach(b => b.disabled = true); d.busy = true;
    const side = i ? 'pravé' : 'ľavé', status = t => { $('dHint').textContent = t; }, want = tout - tin, name = d.name;
    try {
      if (d.file.size > 600 * 1048576) throw new Error('video je príliš veľké na strih v zariadení');
      await seekV(d.v, tin + 0.001); const ref = grabThumb(d.v);
      const ff = await getFF(status);
      status('Strihám ' + side + ' video…');
      const clip = await ffCut(ff, d.file, tin, tout);
      await new Promise(res => setVideo(i, clip, null, name + ' (strih)', res));
      // začiatok strihu je na kľúčovej snímke pred zvoleným začiatkom: nájdi presnú snímku
      const est = Math.max(0, d.v.duration - want); let best = est, bs = Infinity;
      for (let k = -14; k <= 3; k++) {
        const t = est + k / 60; if (t < 0 || t > d.v.duration - 0.02) continue;
        await seekV(d.v, t); const g = grabThumb(d.v); if (g.length !== ref.length) break;
        let sad = 0; for (let j = 0; j < g.length; j++) sad += Math.abs(g[j] - ref[j]);
        if (sad < bs) { bs = sad; best = t; }
      }
      d.off = best; d.clipStart = best; seekAll(0); showTrim(i, false); scheduleAlign();
      status(`Vystrihnuté ${side} video: ${fmt(want, 2)} s (${fmt(clip.size / 1048576, 1)} MB). ` + (sides.every(x => x.v.src) ? 'Posuň videá na odlep (◀︎ ▶︎) a stlač Zarovnať.' : ''));
      log('duoCut', { i, want, mb: clip.size / 1048576 });
    } catch (e) {
      log('duoCutErr', { msg: String(e && e.message || e) });
      status(/^script/.test(e && e.message || '') ? 'Strih je dostupný v aplikácii na performanceforsport.github.io/wl-analyzer.' : 'Video sa nepodarilo vystrihnúť (' + (e && e.message || 'chyba') + ').');
    } finally { d.busy = false; btns.forEach(b => b.disabled = false); }
  }
  // analýza videa z jednej strany: prejde do bežnej analýzy, potom sa vráti vedľa seba s výsledkom
  function analyzeAll() {
    const q = sides.map((d, k) => d.file && !d.a ? k : -1).filter(k => k >= 0);
    if (!q.length) return;
    S.duoAuto = { queue: q.slice(1) }; analyze(q[0]);
  }
  function analyze(i) {
    const d = sides[i]; if (!d.file || d.busy) return;
    if (playing) stop();
    S.duoState = { i, tau, st: sides.map(x => ({ file: x.file, a: x.a, name: x.name, off: x.off, clipStart: x.clipStart })) };
    const f = d.file, tin = d.clipStart || 0, fromApp = S.duoFromApp;
    close(); S.duoState.fromApp = fromApp;
    $('duoRet').hidden = false;
    loadFile(f, null, { skipTrim: true, trim: { tin, tout: null } });
    $('hint').textContent = 'Analýza videa pre porovnanie vedľa seba. Po analýze stlač hore ← Späť vedľa seba.';
    log('duoAna', { i });
  }
  function restore(a) {
    const D = S.duoState; if (!D) return;
    S.duoState = null; $('duoRet').hidden = true;
    $('pick').hidden = true; $('app').hidden = true; $('duo').hidden = false; $('backBtn').hidden = false; S.duo = true; S.duoFromApp = false; $('duoBack').hidden = true;
    v.pause();
    D.st.forEach((x, k) => {
      if (!x.file) return;
      const aa = k === D.i ? a : x.a, nm = k === D.i && a ? x.name.replace(/ \(strih\)$/, '') + ' · analyzované' : x.name;
      setVideo(k, k === D.i ? S.file : x.file, aa, nm, () => { if (!(k === D.i && aa)) { sides[k].off = x.off; sides[k].clipStart = x.clipStart || 0; } seekAll(0); });
      showTrim(k, false);
    });
    $('dHint').textContent = a ? 'Analýza je pri videu. ' + (sides.some(x => x.file && !x.a) ? 'Druhé video môžeš analyzovať tlačidlom Analyzovať pod ním.' : 'Obe videá sú zarovnané na odlep činky.') : 'Video nebolo analyzované.';
    window.scrollTo(0, 0);
    const Q = S.duoAuto;
    if (Q && Q.queue.length && a) { const nx = Q.queue.shift(); setTimeout(() => { if (S.duo && sides[nx].v.readyState >= 1) analyze(nx); else { const w = () => { sides[nx].v.removeEventListener('loadedmetadata', w); analyze(nx); }; sides[nx].v.addEventListener('loadedmetadata', w); } }, 400); $('dHint').textContent = 'Analyzujem druhé video…'; }
    else { if (Q && a) $('dHint').textContent = 'Obe videá sú analyzované a zarovnané na odlep činky. Porovnanie je pod videami.'; S.duoAuto = null; }
  }
  // automatické zarovnanie: odlep činky (analýza = presne z dráhy; video = nájdi kotúč a prvý pohyb hore)
  const lc = document.createElement('canvas'), lx = lc.getContext('2d', { willReadFrequently: true });
  function grayV(ve, k) { const w = Math.max(16, Math.round(ve.videoWidth * k)), h = Math.max(16, Math.round(ve.videoHeight * k)); lc.width = w; lc.height = h; lx.drawImage(ve, 0, 0, w, h); const d = lx.getImageData(0, 0, w, h).data, g = new Float32Array(w * h); for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = d[j] + d[j + 1] + d[j + 2]; return { g, w, h }; }
  function ncc(F, T, th, cx, cy) {
    let sa = 0, sb = 0, sab = 0, saa = 0, sbb = 0, n = 0;
    for (let y = -th; y <= th; y++) for (let x = -th; x <= th; x++) {
      const X = cx + x, Y = cy + y; if (X < 0 || Y < 0 || X >= F.w || Y >= F.h) return -1;
      const a = F.g[Y * F.w + X], b = T[n++]; sa += a; sb += b; sab += a * b; saa += a * a; sbb += b * b;
    }
    const cv = sab - sa * sb / n, va = saa - sa * sa / n, vb = sbb - sb * sb / n; return va > 0 && vb > 0 ? cv / Math.sqrt(va * vb) : -1;
  }
  async function liftOff(d) {
    const ve = d.v, t0 = d.clipStart || 0, end = Math.min(ve.duration - 0.05, t0 + 20);
    await seekV(ve, t0 + 0.001);
    const c = detectPlates(1, ve)[0]; if (!c || !(c.r > 4)) return null;
    const k = Math.min(1, 22 / c.r), r = c.r * k, th = Math.max(4, Math.round(r * 0.6));
    let F = grayV(ve, k), px = Math.round(c.x * k), py = Math.round(c.y * k);
    const T = new Float32Array((2 * th + 1) ** 2); { let n = 0; for (let y = -th; y <= th; y++) for (let x = -th; x <= th; x++) T[n++] = F.g[Math.min(F.h - 1, Math.max(0, py + y)) * F.w + Math.min(F.w - 1, Math.max(0, px + x))]; }
    const y0 = py, find = () => { let best = -2, bx = px, by = py; const sy = Math.round(r * 1.2), sx = Math.round(r * 0.5); for (let dy = -sy; dy <= Math.round(r * 0.3); dy++) for (let dx = -sx; dx <= sx; dx++) { const q = ncc(F, T, th, px + dx, py + dy); if (q > best) { best = q; bx = px + dx; by = py + dy; } } return { x: bx, y: by, q: best }; };
    const up = t => seekV(ve, t).then(() => { F = grayV(ve, k); const f = find(); return f; });
    let prev = t0, hit = null;
    for (let t = t0 + 0.1; t <= end; t += 0.1) {
      const f = await up(t); if (f.q < 0.3) continue;
      if (y0 - f.y > 0.12 * r) { hit = t; break; }
      px = f.x; py = f.y; prev = t;
    }
    if (hit == null) return null;
    // spresnenie po 1/60 s medzi poslednou snímkou v pokoji a prvou v pohybe
    for (let t = prev + 1 / 60; t < hit; t += 1 / 60) { const f = await up(t); if (f.q >= 0.3 && y0 - f.y > 0.04 * r) return t - 1 / 60; }
    return hit - 1 / 60;
  }
  let aligning = false, alignT = 0;
  function scheduleAlign() { clearTimeout(alignT); alignT = setTimeout(autoAlign, 350); }
  async function autoAlign() {
    if (aligning || playing || !sides.every(d => d.v.src && d.v.readyState >= 1) || sides.some(d => d.busy)) return;
    aligning = true; const was = $('dHint').textContent;
    try {
      if (sides.some(d => !d.a)) $('dHint').textContent = 'Zarovnávam videá na odlep činky…';
      const t = [];
      for (const d of sides) t.push(d.a ? d.a.res.T[d.a.res.m.iStart] : await liftOff(d));
      if (t.every(x => x != null)) {
        sides.forEach((d, i) => { d.off = t[i]; }); seekAll(0);
        $('dHint').textContent = sides.every(d => d.a) ? (/Obe videá sú analyzované/.test(was) ? was : 'Obe videá sú zarovnané na odlep činky.') : `Zarovnané automaticky na odlep činky (ľavé ${fmt(t[0], 2)} s, pravé ${fmt(t[1], 2)} s). Ak nesedí, dolaď ◀︎ ▶︎ a stlač Zarovnať.`;
        log('duoAlign', { t });
      } else {
        $('dHint').textContent = 'Odlep činky sa nepodarilo nájsť' + (t[0] == null && t[1] == null ? ' v žiadnom videu' : t[0] == null ? ' v ľavom videu' : ' v pravom videu') + '. Posuň videá ručne (◀︎ ▶︎) a stlač Zarovnať.';
        seekAll(0);
      }
    } catch (e) { log('duoAlignErr', { msg: String(e && e.message || e) }); }
    aligning = false;
  }
  function cmpUI2() {
    const A = sides[0].a, B = sides[1].a, box = $('dCmp');
    $('dAnaAll').hidden = !sides.some(d => d.file && !d.a) || !sides.every(d => d.file);
    if (!A || !B) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    box.innerHTML = `<div class="bhead">Porovnanie <span class="ver">· ľavé vs. <b style="color:#d63cbd">pravé</b> · rozdiel = ľavé − pravé</span></div>` + cmpTable(A.res, A.bres, B.res, B.bres, 'Ľavé', 'Pravé');
  }
  function label(i) {
    const d = sides[i], a = d.a;
    if (!a) { d.lab.innerHTML = `<b>${esc(d.name)}</b><br>len video, bez analýzy`; return; }
    const m = a.res.m, b = a.bres && a.bres.m;
    const parts = [m.vmax != null ? 'Vmax ' + fmt(m.vmax) + ' m/s' : '', m.ymax != null ? 'Ymax ' + fmt(m.ymax) + ' m' : '', m.drop != null ? 'pokles ' + fmt(m.drop * 100, 1) + ' cm' : '', b && b.vHipDown != null ? 'presun ' + fmt(b.vHipDown) + ' m/s' : ''].filter(Boolean);
    d.lab.innerHTML = `<b>${esc(d.name)}</b><br>${parts.join(' · ')}`;
  }
  function open(files, fromApp) {
    $('pick').hidden = true; $('app').hidden = true; $('duo').hidden = false; $('backBtn').hidden = false; S.duo = true;
    S.duoFromApp = !!fromApp; $('duoBack').hidden = !fromApp;
    if (fromApp) {
      v.pause();
      const a = S.res ? { track: S.track.slice().sort((x, y) => x.t - y.t), res: S.res, bres: S.bres } : null;
      setVideo(0, S.file, a, S.proj ? S.proj.name + (S.proj.client ? ' · ' + S.proj.client : '') : (S.file.name || 'Aktuálna analýza'));
      $('dHint').textContent = 'Vpravo vyber ďalšie video (Video) alebo uloženú analýzu (Uložená).';
      log('duo', { fromApp: 1 }); window.scrollTo(0, 0); return;
    }
    const fs = [...(files || [])].filter(f => /^video\//.test(f.type) || /\.(mov|mp4|m4v|webm)$/i.test(f.name));
    fs.slice(0, 2).forEach((f, i) => { setVideo(i, f, null, f.name); showTrim(i, true); });
    $('dHint').textContent = fs.length >= 2 ? 'Videá zarovnám na odlep činky automaticky. Ak chceš, najprv každé zostrihaj (posuvník pod videom, Začiatok, Koniec, Strihať).' : fs.length === 1 ? 'Vyber ešte pravé video (Video pod ním) alebo uloženú analýzu (Uložená).' : 'Vyber dve videá alebo dve uložené analýzy.';
    log('duo', { n: fs.length }); window.scrollTo(0, 0);
  }
  function close() {
    stop();
    for (const d of sides) { d.el.querySelector('.dtrim').hidden = true; d.file = null; d.v.pause(); d.v.removeAttribute('src'); d.v.load(); if (d.url) URL.revokeObjectURL(d.url); d.url = null; d.a = null; d.name = ''; d.lab.innerHTML = ''; d.el.querySelector('.dst').classList.remove('has'); d.cv.getContext('2d').clearRect(0, 0, d.cv.width, d.cv.height); }
    $('duo').hidden = true; S.duo = false; S.duoFromApp = false; $('duoBack').hidden = true; $('dCmp').hidden = true; $('dAnaAll').hidden = true;
  }
  function backToApp() { close(); $('app').hidden = false; fit(); seekTo(v.currentTime).then(refresh); window.scrollTo(0, 0); }
  async function pickProj(i, id) {
    try {
      const p = await DB.get('projects', id); if (!p) return;
      const blob = await projVideo(p, 'duo'); if (!blob) return;
      const a = analyzeProj(p);
      $('projDlg').hidden = true;
      setVideo(i, blob, a ? Object.assign({ track: p.track.slice().sort((x, y) => x.t - y.t) }, a) : null, p.name + (p.client ? ' · ' + p.client : '')); showTrim(i, false);
      log('duoProj', { i, id });
    } catch (e) { log('duoErr', { msg: String(e && e.message || e) }); }
  }
  sides.forEach((d, i) => {
    d.el.querySelector('input[data-a="file"]').addEventListener('change', e => { const f = e.target.files && e.target.files[0]; if (f) { setVideo(i, f, null, f.name); showTrim(i, true); } e.target.value = ''; });
    d.el.querySelector('[data-a="proj"]').addEventListener('click', () => openList(i ? 'duoB' : 'duoA'));
    d.el.querySelector('[data-a="trim"]').addEventListener('click', () => showTrim(i, d.el.querySelector('.dtrim').hidden));
    d.el.querySelector('[data-a="nocut"]').addEventListener('click', () => { d.tin = d.tout = null; showTrim(i, false); });
    d.el.querySelector('[data-a="tin"]').addEventListener('click', () => { d.tin = d.v.currentTime; if (d.tout != null && d.tout <= d.tin) d.tout = null; trimLabel(i); });
    d.el.querySelector('[data-a="tout"]').addEventListener('click', () => { d.tout = d.v.currentTime; if (d.tin != null && d.tin >= d.tout) d.tin = null; trimLabel(i); });
    d.el.querySelector('[data-a="cut"]').addEventListener('click', () => cut(i));
    d.el.querySelector('[data-a="ana"]').addEventListener('click', () => analyze(i));
    d.el.querySelector('.dpos').addEventListener('input', e => { if (playing) stop(); const t = +e.target.value; d.v.currentTime = t; d.off = t - tau; drawSide(d); });
    d.el.querySelector('[data-a="back"]').addEventListener('click', () => nudge(i, -1));
    d.el.querySelector('[data-a="fwd"]').addEventListener('click', () => nudge(i, 1));
  });
  $('dPlay').addEventListener('click', () => playing ? stop() : play());
  $('dPrev').addEventListener('click', () => step(-1));
  $('dNext').addEventListener('click', () => step(1));
  $('dSeek').addEventListener('input', e => { if (playing) stop(); seekAll(+e.target.value); });
  $('dSync').addEventListener('click', sync);
  $('dOver').addEventListener('change', ui);
  $('dRate').addEventListener('change', () => { for (const d of sides) d.v.playbackRate = +$('dRate').value; });
  window.addEventListener('resize', () => { if (S.duo) ui(); });
  document.addEventListener('keydown', e => {
    if (!S.duo || $('duo').hidden) return;
    const t = e.target, tag = t && t.tagName; if (tag === 'INPUT' && t.type !== 'range' && t.type !== 'checkbox' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (e.key === ' ') { if (tag === 'BUTTON') t.blur(); playing ? stop() : play(); e.preventDefault(); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { for (let k = 0; k < (e.shiftKey ? 10 : 1); k++) step(e.key === 'ArrowLeft' ? -1 : 1); e.preventDefault(); }
  });
  $('duoBack').addEventListener('click', backToApp);
  $('dAnaAll').addEventListener('click', analyzeAll);
  $('dAuto').addEventListener('click', () => autoAlign());
  return { open, close, pickProj, restore };
})();
// automatická analýza pre „Analyzovať obe“: kotúč → činka → telo → späť vedľa seba
async function duoAutoRun() {
  if (!(S.cal && calR() >= minR())) { S.duoAuto = null; $('hint').textContent = 'Kotúč sa nenašiel automaticky. Označ ho, stlač 2. Analyzovať a potom hore ← Späť vedľa seba.'; return; }
  S.track = []; S.body = null; S.bres = null;
  await analyzeFrom(S.cal.t, { x: S.cal.cx, y: S.cal.cy });
  if (!S.duoAuto) return;
  if (!S.res || S.stop) { S.duoAuto = null; $('hint').textContent = 'Analýza sa nedokončila. Skontroluj ju a stlač hore ← Späť vedľa seba.'; return; }
  if ($('bodyOn').checked) await trackBody();
  if (!S.duoAuto) return;
  $('duoRet').click();
}
$('duoRet').addEventListener('click', () => {
  if (S.busy) return;
  const a = S.res ? { track: S.track.slice().sort((x, y) => x.t - y.t), res: S.res, bres: S.bres } : null;
  Duo.restore(a);
});
$('duoAdd').addEventListener('click', () => { if (S.file && !S.busy) Duo.open(null, true); });
$('duoFiles').addEventListener('change', e => { const f = e.target.files; if (f && f.length) Duo.open(f); e.target.value = ''; });

setMode('idle'); metrics();
}

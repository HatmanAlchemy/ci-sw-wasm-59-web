// 22 Dec 2026 - CI_Wasm_59 diagnostic. Safari's GPU process dies during play while the page's own tally (PAGE GPU_MEM) stays
// near 163 MB, so this counts what that tally can't: compiled pipelines, shader code, bind groups and buffer turnover.
// One PAGE GPU_GROW line every 5 s while playing, and one PAGE FPS line with the real frame rate (29 Dec 2026). The counting changes nothing. DON'T REMOVE this file: it also
// holds the clean-up nudge that stops the iPad crash (below).
(() => {
  if (typeof GPUDevice !== 'function') return;
  const c = { rp: 0, cp: 0, rpFail: 0, mod: 0, wgsl: 0, bg: 0, layout: 0, buf: 0, bufBytes: 0, bufDestroyed: 0, mapped: 0, tex: 0, texDestroyed: 0,
    enc: 0, submit: 0, write: 0, writeBytes: 0, sampler: 0, view: 0 };
  let prev = { ...c }, prevT = performance.now(), last = '', lines = 0;
  const wrap = (P, name, after) => {
    const f = P && P[name];
    if (typeof f !== 'function') return;
    P[name] = function (...a) { const r = f.apply(this, a); try { after(a, r, this); } catch (e) { /* never break the call */ } return r; };
  };
  const D = GPUDevice.prototype;
  const async = (key) => (a, r) => { if (r && r.then) r.then(() => { c[key]++; }, () => { c.rpFail++; }); else c[key]++; };
  wrap(D, 'createRenderPipeline', async('rp'));
  wrap(D, 'createRenderPipelineAsync', async('rp'));
  wrap(D, 'createComputePipeline', async('cp'));
  wrap(D, 'createComputePipelineAsync', async('cp'));
  wrap(D, 'createShaderModule', (a) => { c.mod++; c.wgsl += a[0] && a[0].code ? a[0].code.length : 0; });
  // 25 Dec 2026: how many of the game's graphics objects Safari still holds. There is no destroy() for bind groups and encoders: they go
  // only when JavaScript's clean-up finds them. One in 20 is watched (weakly, so watching doesn't keep it), and counted when it's gone.
  const kept = { bg: [0, 0], enc: [0, 0] };
  const gone = typeof FinalizationRegistry === 'function' ? new FinalizationRegistry((k) => { kept[k][1]++; }) : null;
  const watch = (k, n, r) => { if (gone && r && n % 20 === 0) { kept[k][0]++; gone.register(r, k); } };
  wrap(D, 'createBindGroup', (a, r) => { c.bg++; watch('bg', c.bg, r); });
  wrap(D, 'createBindGroupLayout', () => { c.layout++; });
  wrap(D, 'createSampler', () => { c.sampler++; });
  // 24 Dec 2026: which buffers are made most (label, use, size), listed in PAGE GPU_BUFS lines
  const kinds = new Map();
  const use = (u) => [[1, 'mapread'], [2, 'mapwrite'], [4, 'copysrc'], [8, 'copydst'], [16, 'index'], [32, 'vertex'], [64, 'uniform'], [128, 'storage'], [256, 'indirect'], [512, 'query']].filter((x) => u & x[0]).map((x) => x[1]).join(',');   // commas: the log's masking hides long words joined with +
  const note = (d) => { const k = (d.label || 'no name') + ' ' + use(d.usage) + ' ' + d.size + ' B' + (d.mappedAtCreation ? ' mapped' : ''); if (kinds.size < 4000 || kinds.has(k)) kinds.set(k, (kinds.get(k) || 0) + 1); };
  wrap(D, 'createBuffer', (a) => { c.buf++; note(a[0]); c.bufBytes += Number(a[0].size) || 0; if (a[0].mappedAtCreation) c.mapped++; });
  wrap(D, 'createTexture', () => { c.tex++; });
  wrap(D, 'createCommandEncoder', (a, r) => { c.enc++; watch('enc', c.enc, r); });
  wrap(GPUBuffer.prototype, 'destroy', () => { c.bufDestroyed++; });
  wrap(GPUTexture.prototype, 'destroy', () => { c.texDestroyed++; });
  wrap(GPUTexture.prototype, 'createView', () => { c.view++; });
  wrap(GPUQueue.prototype, 'submit', () => { c.submit++; });
  wrap(GPUQueue.prototype, 'writeBuffer', (a) => { c.write++; const d = a[2]; c.writeBytes += Number(a[4] !== undefined ? a[4] : d && d.byteLength) || 0; });
  // THE FIX for the iPad crash (25 Dec 2026, agreed with Sean). KEEP. Safari frees finished bind groups and encoders only when JavaScript's
  // clean-up runs, and with this game that is too rare: they pile up until its graphics process reaches 300 MB and iPadOS kills it. So every
  // 5 s this makes 256 MB of empty arrays and drops them at once: JavaScript sees rubbish and cleans up. They are never written to, so they
  // should take little real memory. On by itself in Safari; ?gc=0 off, ?gc=N every N seconds (any browser), ?gcmb= the size.
  // 26 Dec 2026: shooting makes 1,700 bind groups a second, so 5 s lets about 8,000 pile up (log 25, crashed after 11 s of it). So it also nudges
  // whenever ?gcbg= more have been made since the last one (1,000; 0 = only the clock), never more than once a second.
  let nudges = 0, floods = 0;
  const q = new URLSearchParams(location.search), safari = /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Edg/.test(navigator.userAgent),
    gc = q.get('gc') === null || q.get('gc') === '' ? (safari ? 5 : 0) : Number(q.get('gc')), gcMB = Number(q.get('gcmb')) || 256, gcBG = q.get('gcbg') === null || q.get('gcbg') === '' ? 1000 : Number(q.get('gcbg'));
  if (gc > 0) window.addEventListener('ue-ready', () => {
    console.log('PAGE GPU_KEPT clean-up nudge on: every ' + gc + ' s, ' + gcMB + ' MB' + (gcBG > 0 ? ', and every ' + gcBG + ' bind groups' : ''));
    let when = performance.now(), made = c.bg;
    const id = setInterval(() => {
      const t = performance.now(), flood = gcBG > 0 && c.bg - made >= gcBG;
      if (t - when < (flood ? 1000 : gc * 1000)) return;
      if (flood && t - when < gc * 1000) floods++;
      when = t; made = c.bg;
      try { for (let i = 0; i < gcMB; i += 32) new ArrayBuffer(32 * 1048576); nudges++; } catch (e) { console.log('PAGE GPU_KEPT nudge failed: ' + e); }
    }, 250);
    window.addEventListener('ue-stop', () => clearInterval(id), { once: true });
  }, { once: true });
  const MB = (b) => (b / 1048576).toFixed(1);
  // 29 Dec 2026, agreed with Sean: the real frame rate. Dividing submits by 4 gave false low readings, so this counts the pictures the game sends
  // to the screen: a refresh in which it asked for the canvas's next picture is one frame. The time with the page hidden is left out, and a gap
  // of 2 s or more is a pause, not a slow frame. window.ueWhere (place and view, text) comes from the game's WebWhereSubsystem: older builds don't have it.
  let drew = false, lastFrame = 0, away = 0;
  const F0 = () => ({ n: 0, ms: 0, slow: 0, bad: 0, worst: 0, worstAt: 0, worstWhere: '', pauses: 0, pauseMs: 0 });
  let F = F0();
  const where = () => (typeof window.ueWhere === 'string' ? window.ueWhere.slice(0, 120) : '');
  if (typeof GPUCanvasContext === 'function') wrap(GPUCanvasContext.prototype, 'getCurrentTexture', () => { drew = true; });
  const tick = (t) => {
    requestAnimationFrame(tick);
    if (!drew) return;
    drew = false;
    if (lastFrame) {
      const gap = t - lastFrame;
      if (gap >= 2000) { F.pauses++; F.pauseMs += gap; } else {
        F.n++; F.ms += gap;
        if (gap > 25) F.slow++;
        if (gap > 50) F.bad++;
        if (gap > F.worst) { F.worst = gap; F.worstAt = t; F.worstWhere = where(); }
      }
    }
    lastFrame = t;
  };
  requestAnimationFrame(tick);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { away = performance.now(); lastFrame = 0; } else if (away) { F.pauses++; F.pauseMs += performance.now() - away; away = 0; lastFrame = 0; }
  });
  const fps = () => (F.ms > 0 ? F.n * 1000 / F.ms : 0);
  const reportFrames = (why) => {
    const at = where();
    console.log('PAGE FPS ' + why + ': ' + (F.n ? fps().toFixed(1) + ' fps (' + F.n + ' frames), slowest ' + F.worst.toFixed(0) + ' ms at ' + (F.worstAt / 1000).toFixed(1) + ' s, over 25 ms ' + F.slow + ', over 50 ms ' + F.bad
      + '; submits ' + ((c.submit - prev.submit) / F.n).toFixed(1) + ' and writes ' + ((c.write - prev.write) / F.n).toFixed(0) + ' a frame' : 'no frames drawn')
      + (F.pauses ? '; paused ' + (F.pauseMs / 1000).toFixed(0) + ' s' : '') + (at ? '; now ' + at : '') + (F.worstWhere && F.worst > 25 ? '; slowest was ' + F.worstWhere : ''));
  };
  const report = (why, all) => {
    reportFrames(why);
    const t = performance.now(), s = Math.max(0.001, (t - prevT) / 1000), per = (k) => ((c[k] - prev[k]) / s).toFixed(0);
    last = why + ': pipelines render ' + c.rp + ' (+' + (c.rp - prev.rp) + ') compute ' + c.cp + ' (+' + (c.cp - prev.cp) + ') failed ' + c.rpFail
      + '; shaders ' + c.mod + ' (+' + (c.mod - prev.mod) + ') ' + MB(c.wgsl) + ' MB of code; bind groups ' + c.bg + ' (' + per('bg') + '/s) layouts ' + c.layout
      + '; buffers made ' + c.buf + ' (' + per('buf') + '/s, ' + MB((c.bufBytes - prev.bufBytes) / s) + ' MB/s) destroyed ' + c.bufDestroyed + ' mapped ' + c.mapped + ' (' + per('mapped') + '/s)'
      + '; textures made ' + c.tex + ' destroyed ' + c.texDestroyed + ' views ' + c.view + ' (' + per('view') + '/s)'
      + '; writes ' + per('write') + '/s ' + MB((c.writeBytes - prev.writeBytes) / s) + ' MB/s; submits ' + per('submit') + '/s; samplers ' + c.sampler
      + '; tally ' + (typeof gpuMem !== 'undefined' && gpuMem.summary ? gpuMem.summary() : 'n/a');
    console.log('PAGE GPU_GROW ' + last);
    // 29 Dec 2026: the list only when it can tell us something (at ready, at Save log, many buffers being made, or under 50 fps): it was filling the log,
    // and the page keeps only the last 1,000 lines. All of them: ?bufs=1
    const busy = all || q.get('bufs') === '1' || (c.buf - prev.buf) / s >= 40 || (c.bufBytes - prev.bufBytes) / s >= 3 * 1048576 || (F.n >= 30 && fps() < 50);
    const top = !busy ? [] : [...kinds].sort((x, y) => y[1] - x[1]).slice(0, 14).map((x) => (x[1] / s).toFixed(0) + '/s ' + x[0]);
    // four to a line: the page's log keeps only the first 500 characters of each line
    for (let i = 0; i < top.length; i += 4) console.log('PAGE GPU_BUFS ' + kinds.size + ' kinds, ' + (i + 1) + '-' + Math.min(i + 4, top.length) + ': ' + top.slice(i, i + 4).join('; '));
    if (gone) console.log('PAGE GPU_KEPT about ' + (kept.bg[0] - kept.bg[1]) * 20 + ' bind groups and ' + (kept.enc[0] - kept.enc[1]) * 20 + ' encoders not cleaned up yet (of ' + c.bg + ' and ' + c.enc + '); nudges ' + nudges + ', ' + floods + ' of them early');
    kinds.clear();
    prev = { ...c }; prevT = t; lines++; F = F0();
  };
  window.ueGpuGrow = { counts: c, report };
  const start = () => {
    report('at ready', true);
    const id = setInterval(() => { if (lines > 200) clearInterval(id); else report('at ' + (performance.now() / 1000).toFixed(0) + ' s'); }, 5000);
    window.addEventListener('ue-stop', () => clearInterval(id), { once: true });
  };
  window.addEventListener('ue-ready', start, { once: true });
})();

// 24 Dec 2026: a "Save log" button at the top middle, with ?log=1 (the button alone, 26 Dec 2026) or ?debug=1 (with the debug panel), so a log can be saved while the game is still running.
// It presses the crash card's own "Download the log" button, which makes the same file.
(() => {
  const q = new URLSearchParams(location.search);
  if (q.get('log') !== '1' && q.get('debug') !== '1') return;
  const make = () => {
    const log = document.getElementById('log');
    if (!log || !document.body) return;
    const b = document.createElement('button');
    b.id = 'save-log';
    b.type = 'button';
    b.textContent = 'Save log';
    b.style.cssText = 'position:fixed;left:50%;top:8px;transform:translateX(-50%);z-index:10;font:14px system-ui;padding:10px 16px;border-radius:6px;border:0;background:#26a;color:#fff;touch-action:manipulation';
    // the game must not see touches on the button
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend']) b.addEventListener(type, (e) => e.stopPropagation());
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      console.log('PAGE SAVE_LOG pressed: the game was still running (the "game stopped" line at the top of the file does not apply)');
      if (window.ueGpuGrow) window.ueGpuGrow.report('at Save log', true);
      log.click();
      b.textContent = 'Log saved';
      setTimeout(() => { b.textContent = 'Save log'; }, 2000);
      const canvas = document.getElementById('canvas');
      if (canvas) canvas.focus();
    });
    document.body.appendChild(b);
    setInterval(() => { b.hidden = typeof failed !== 'undefined' && !!failed; }, 500);   // the crash card has its own button (failed: wasm-play.js)
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', make, { once: true }); else make();
})();

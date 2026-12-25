// The page's debug overlay, loaded only with ?debug=1 (index.html). A panel at the bottom right: frame rate and
// the worst frame of the last second, the cover's state, the load marks (LOADTIME), the wasm memory, the last engine lines,
// and the service worker's state (/__sw). Ctrl+Alt+D hides and shows it. Nothing here runs on a normal load.
(() => {
  const panel = document.createElement('div');
  panel.id = 'ue-debug';
  panel.setAttribute('aria-hidden', 'true');
  panel.style.cssText = 'position:fixed;left:8px;top:8px;z-index:9;max-width:min(360px,calc(100vw - 16px));max-height:45vh;overflow:auto;'
    + 'background:#000c;color:#d8f0d8;font:10px/1.35 ui-monospace,Consolas,monospace;padding:8px 10px;border-radius:6px;white-space:pre-wrap;pointer-events:none';
  document.body.appendChild(panel);
  const frames = [];
  let last = 0;
  const tick = (t) => {
    if (last) frames.push(t - last);
    last = t;
    while (frames.length > 240) frames.shift();
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  let sw = '';
  const refreshSw = async () => {
    try { sw = JSON.stringify(await (await fetch('__sw', { cache: 'no-store' })).json()).slice(0, 400); } catch (e) { sw = 'no worker (' + e + ')'; }
  };
  // An ASSERTIONS build puts an aborting getter on Module for each unexported runtime symbol, so read data properties only
  const own = (m, name) => { const d = m && Object.getOwnPropertyDescriptor(m, name); return d && 'value' in d ? d.value : undefined; };
  const memory = () => {
    const m = window.Module;
    const heap = own(m, 'HEAPU8'), wasmMemory = own(m, 'wasmMemory');
    const bytes = heap ? heap.length : (wasmMemory && wasmMemory.buffer ? wasmMemory.buffer.byteLength : 0);
    return bytes ? (bytes / 1048576).toFixed(0) + ' MiB' : 'n/a';
  };
  const render = () => {
    const recent = [];
    let sum = 0;
    for (let i = frames.length - 1; i >= 0 && sum < 1000; i--) { recent.push(frames[i]); sum += frames[i]; }
    const fps = sum ? (recent.length * 1000 / sum).toFixed(1) : '-';
    const worst = recent.length ? Math.max(...recent).toFixed(1) : '-';
    const marks = Object.entries((window.__harness && window.__harness.timings) || {}).map(([k, v]) => k + ' ' + v).join('  ');
    const lines = (typeof engineLines !== 'undefined' ? engineLines : []).slice(-3).join('\n');
    panel.textContent = `UE debug (Ctrl+Alt+D)\nfps ${fps}  worst ${worst} ms  cover ${typeof coverState !== 'undefined' ? coverState : '?'}  wasm ${memory()}\n`
      + `gpu ${typeof gpuMem !== 'undefined' && gpuMem.summary ? gpuMem.summary() : 'n/a'}\n`
      + `tier ${typeof runningTier === 'function' ? runningTier() : '?'}  canvas ${(document.querySelector('canvas') || {}).width || '?'}x${(document.querySelector('canvas') || {}).height || '?'}  scene dpr ${(document.querySelector('meta[name="ue-max-dpr"]') || {}).content || '?'}  screen dpr ${(document.querySelector('meta[name="ue-touch-dpr"]') || {}).content || '?'}\n`
      + `--- engine\n${lines}`;
  };
  setInterval(render, 500);
  setInterval(refreshSw, 5000);
  refreshSw();
  render();
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.altKey && (e.key === 'd' || e.key === 'D')) panel.hidden = !panel.hidden;
  }, { capture: true });
  console.log('PAGE DEBUG overlay on');
  window.ueDebug = { panel, render };
})();

;(() => {
  const keep = window.ueShaderErrors = [];
  const grab = (args) => { try { for (const a of args) { const t = typeof a === 'string' ? a : (a && a.message) || ''; if (/pipeline failed|Failed to compile/i.test(t) && keep.length < 40 && !keep.includes(t)) keep.push(t); } } catch (e) {} };
  for (const k of ['log', 'warn', 'error', 'info']) { const o = console[k]; console[k] = function (...a) { grab(a); return o.apply(this, a); }; }
  if (typeof window.rememberLine === 'function') { const r = window.rememberLine; window.rememberLine = function (t) { grab([t]); return r.apply(this, arguments); }; }
  const summary = () => keep.map((t) => {
    const out = [t.slice(0, 200) + ' ...  [' + t.length + ' chars]'];
    const re = /program_source:\d+:\d+: (?:fatal )?error:|(?:^|[^-\w])error:|unsupported|exceed|too many|limit/gi;
    let m, n = 0, lastEnd = -1;
    re.lastIndex = Math.max(0, t.indexOf('program_source:'));
    while ((m = re.exec(t)) && n < 12) {
      if (m.index < lastEnd) continue;
      const a = Math.max(0, m.index - 250), b = Math.min(t.length, m.index + 600);
      out.push('  >> ' + t.slice(a, b)); lastEnd = b; n++;
    }
    if (n === 0) out.push('  (no error text found) first 1500 after the source:', '  ' + t.slice(Math.max(0, t.indexOf('program_source') - 200), t.indexOf('program_source') + 1300));
    return out.join('\n');
  }).join('\n\n') || 'no shader errors caught yet';
  const b = document.createElement('button');
  b.textContent = 'Copy shader errors';
  b.style.cssText = 'position:fixed;right:8px;top:8px;z-index:10;font:14px system-ui;padding:8px 12px;border-radius:6px;border:0;background:#2a6;color:#fff';
  b.onclick = async () => {
    const text = summary();
    try { await navigator.clipboard.writeText(text); b.textContent = 'Copied ' + keep.length + ' - paste it to Claude'; }
    catch (e) { const ta = document.createElement('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;inset:10% 5%;z-index:11;width:90%;height:70%'; document.body.appendChild(ta); ta.focus(); ta.select(); b.textContent = 'Select all + copy the box'; }
  };
  b.hidden = true; document.body.appendChild(b);
  setInterval(() => { b.hidden = keep.length === 0; }, 1000);
})();

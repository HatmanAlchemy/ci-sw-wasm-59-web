// 28 Dec 2026, for CI_SW_Wasm_59 and any UE 5.9 web build on the iPad. Works round two WebKit bugs that fill Safari's graphics process until it
// reaches 300 MB and iPadOS closes it (after about 10 minutes of play). Both are in Safari 27.2 and 27.3; WebKit fixed them on 3 and 4 Nov 2026.
// Take this file out once the iPad's Safari has both fixes. index.html loads it BEFORE gpu-growth.js and the engine's scripts.
//
// 1. Texture views (WebKit bug 329399): each view keeps a list of every command encoder it was ever used in, so the list doubles at 4,096, 8,192,
//    16,384... frames. Here every view the game uses, and every bind group that holds one, is quietly made again after a set number of encoders,
//    a few at a time, so the lists stay short. The engine keeps its own handles and never knows.        ?viewfix=0 off, ?viewfix=N every N encoders
// 2. Shaders (WebKit bug 329781): a shader module keeps a large worked-out copy of its code for as long as the page holds it, and the engine holds
//    every one for good. Here the engine gets a stand-in, and the real module is made only while a pipeline is being made from it.  ?shaderfix=0 off
//
// On by itself in Safari and on the iPad only; ?viewfix=1 or ?shaderfix=1 turns one on in another browser (for testing).
(() => {
  'use strict';
  if (typeof GPUDevice !== 'function') return;
  const q = new URLSearchParams(location.search), ua = navigator.userAgent || '';
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const webkit = ios || (/AppleWebKit\//.test(ua) && !/(Chrome|Chromium|Edg|OPR|Firefox)\//.test(ua));
  const asked = (k) => { const v = q.get(k); return v === null || v === '' || !isFinite(Number(v)) ? (webkit ? 1 : 0) : Math.max(0, Number(v)); };
  const view = asked('viewfix'), shader = asked('shaderfix');
  // Encoders between renewals: the game makes about 240 a second, so 2,400 is about every 10 s
  const EVERY = view > 1 ? Math.max(8, Math.floor(view)) : 2400;
  const c = { encoders: 0, views: 0, groups: 0, viewsNew: 0, groupsNew: 0, failed: 0, shaders: 0, shadersReal: 0 };
  window.ueSafariFix = c;
  const D = GPUDevice.prototype;

  if (view) {
    const REC = Symbol('ueRenew'), DEAD = Symbol('ueDestroyed');
    // The first renewal is spread over the second half of the interval, so things made together (at load) are not all renewed in one frame
    let turn = 0;
    const first = () => c.encoders + EVERY / 2 + ((turn = (turn + 0.6180339887) % 1) * EVERY / 2);

    const makeEncoder = D.createCommandEncoder;
    D.createCommandEncoder = function (d) { c.encoders++; return makeEncoder.call(this, d); };

    const destroy = GPUTexture.prototype.destroy;
    GPUTexture.prototype.destroy = function () { this[DEAD] = true; return destroy.call(this); };

    const makeView = GPUTexture.prototype.createView;
    GPUTexture.prototype.createView = function (d) {
      const v = makeView.call(this, d);
      if (v) { v[REC] = { texture: this, desc: d ? Object.assign({}, d) : undefined, now: v, next: first() }; c.views++; }
      return v;
    };
    // The view to use now in place of the engine's
    const viewNow = (v) => {
      const r = v && v[REC];
      if (!r) return v;
      if (c.encoders >= r.next) {
        r.next = c.encoders + EVERY;
        if (!r.texture[DEAD]) {   // a destroyed texture only gives an invalid view: keep the old one, as without this file
          try { r.now = makeView.call(r.texture, r.desc); c.viewsNew++; } catch (e) { c.failed++; }
        }
      }
      return r.now;
    };

    const makeGroup = D.createBindGroup;
    D.createBindGroup = function (d) {
      const entries = d && Array.isArray(d.entries) ? d.entries : null;
      if (!entries || !entries.some((e) => e.resource && e.resource[REC])) return makeGroup.call(this, d);
      const kept = { label: d.label, layout: d.layout, entries: entries.map((e) => ({ binding: e.binding, resource: e.resource })) };
      const g = makeGroup.call(this, filled(kept));
      if (g) { g[REC] = { device: this, desc: kept, now: g, next: first() }; c.groups++; }
      return g;
    };
    const filled = (d) => ({ label: d.label, layout: d.layout, entries: d.entries.map((e) => (e.resource && e.resource[REC] ? { binding: e.binding, resource: viewNow(e.resource) } : e)) });
    const groupNow = (g) => {
      const r = g[REC];
      if (r === undefined) return g;
      if (c.encoders >= r.next) {
        r.next = c.encoders + EVERY;
        if (!r.desc.entries.some((e) => e.resource && e.resource[REC] && e.resource[REC].texture[DEAD])) {
          try { r.now = makeGroup.call(r.device, filled(r.desc)); c.groupsNew++; } catch (e) { c.failed++; }
        }
      }
      return r.now;
    };
    for (const P of [GPURenderPassEncoder.prototype, GPUComputePassEncoder.prototype]) {
      const set = P.setBindGroup;
      P.setBindGroup = function (index, group, offsets, start, length) {
        const g = group ? groupNow(group) : group;
        if (arguments.length <= 2) return set.call(this, index, g);
        if (arguments.length === 3) return set.call(this, index, g, offsets);
        return set.call(this, index, g, offsets, start, length);
      };
    }

    const begin = GPUCommandEncoder.prototype.beginRenderPass;
    GPUCommandEncoder.prototype.beginRenderPass = function (d) {
      if (!d) return begin.call(this, d);
      const out = Object.assign({}, d);
      if (d.colorAttachments) {
        out.colorAttachments = Array.from(d.colorAttachments, (a) => {
          if (!a) return a;
          const b = Object.assign({}, a, { view: viewNow(a.view) });
          if (a.resolveTarget) b.resolveTarget = viewNow(a.resolveTarget);
          return b;
        });
      }
      if (d.depthStencilAttachment) out.depthStencilAttachment = Object.assign({}, d.depthStencilAttachment, { view: viewNow(d.depthStencilAttachment.view) });
      return begin.call(this, out);
    };
  }

  if (shader) {
    const makeModule = D.createShaderModule;
    const SRC = Symbol('ueShader');
    D.createShaderModule = function (d) {
      if (!d || typeof d.code !== 'string') return makeModule.call(this, d);
      c.shaders++;
      const device = this, desc = Object.assign({}, d);
      return { label: d.label || '', [SRC]: desc, getCompilationInfo() { return makeModule.call(device, desc).getCompilationInfo(); } };
    };
    const stage = (device, s) => {
      const desc = s && s.module && s.module[SRC];
      if (!desc) return s;
      c.shadersReal++;
      return Object.assign({}, s, { module: makeModule.call(device, desc) });
    };
    const wrap = (name, keys) => {
      const f = D[name];
      if (typeof f !== 'function') return;
      D[name] = function (d) {
        if (!d) return f.call(this, d);
        const out = Object.assign({}, d);
        for (const k of keys) if (d[k]) out[k] = stage(this, d[k]);
        return f.call(this, out);
      };
    };
    wrap('createRenderPipeline', ['vertex', 'fragment']);
    wrap('createRenderPipelineAsync', ['vertex', 'fragment']);
    wrap('createComputePipeline', ['compute']);
    wrap('createComputePipelineAsync', ['compute']);
  }

  console.log('PAGE SAFARI_FIX views ' + (view ? 'on, every ' + EVERY + ' encoders' : 'off') + '; shaders ' + (shader ? 'on' : 'off'));
  if (view || shader) {
    window.addEventListener('ue-ready', () => {
      const id = setInterval(() => console.log('PAGE SAFARI_FIX at ' + (performance.now() / 1000).toFixed(0) + ' s: encoders ' + c.encoders + '; views ' + c.views + ', renewed '
        + c.viewsNew + '; bind groups with views ' + c.groups + ', renewed ' + c.groupsNew + '; failed ' + c.failed + '; shaders ' + c.shaders + ', made for pipelines ' + c.shadersReal), 30000);
      window.addEventListener('ue-stop', () => clearInterval(id), { once: true });
    }, { once: true });
  }
})();

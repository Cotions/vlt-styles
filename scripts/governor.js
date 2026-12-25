// The frame governor: a small runtime that `npm run build` puts at the start of
// every background / profile effect script (see "Performance Budget" in AGENTS.md).
//
// Every frame a page shows costs CPU, however small the change: about 0.4% of a
// core per fps with a GPU, far more without one. Left alone, a CSS animation
// makes the browser show 60 (or 144) frames a second even when it moves a pixel
// a second, and a canvas loop beside it lands on frames of its own.
//
// The governor puts everything on one slow clock:
//  - CSS animations (all but short one-shots) keep their motion but advance in steps on that clock.
//    The browser's compositor does the stepping, so no script runs per frame.
//    Animations too slow for anyone to see every step advance less often still.
//  - requestAnimationFrame callbacks run once per tick and sleep in between.
//    While the cursor plays with a profile effect they run at double rate.
//  - the clock is wall time, so a background and a profile effect, which live in
//    separate iframes, change on the same frames.
//  - without a GPU, where every frame is painted by the CPU, it slows to 15 fps,
//    and slow drifts take steps twice as large.
//
// Packs do not call it. The clock is 30 fps, or whatever the pack's
// `/*vlt-governor fps=N*/` header says. Written in ES5 for old embedded engines;
// where a browser lacks something, the pack runs as it would without it.

export const DEFAULT_FPS = 30;
const BLOCK = /^\/\*vlt-governor fps=(\d+)\*\/[\s\S]*?\/\*\/vlt-governor\*\/\n?/;

function governor(ctx, FPS, bare) {
  // A pack with no script of its own never needs a reload on resize or theme change.
  if (bare) {
    if (ctx.onResize) ctx.onResize(function () {});
    if (ctx.onTheme) ctx.onTheme(function () {});
  }
  if (window.__vltGov || ctx.reducedMotion || !window.performance) return;
  window.__vltGov = FPS;
  var SOFT = 15, TICK = 1000 / FPS;
  var org = performance.timeOrigin || Date.now() - performance.now();

  // Canvas loops.
  var RAF = window.requestAnimationFrame.bind(window);
  var jobs = [], batch = [], id = 0, armed = false, last = 0, hot = 0, small = ctx.w * ctx.h < 4e5;
  function tick() { return performance.now() < hot ? TICK / 2 : TICK; }
  function run(ts) {
    var k = tick(), at = Math.floor((org + ts + 2) / k) * k;
    if (at < last + 1) { RAF(run); return; }
    last = at;
    armed = false;
    batch = jobs;
    jobs = [];
    // The tick's exact time, so a pack's own frame cap never skips one by a hair.
    var t = at - org;
    batch.forEach(function (j) {
      if (j.f) try { j.f.call(window, t); } catch (e) { setTimeout(function () { throw e; }, 0); }
    });
    batch = [];
  }
  window.requestAnimationFrame = function (f) {
    jobs.push({ i: ++id, f: f });
    if (!armed) {
      armed = true;
      // Sleep until just before the next tick instead of waking on every refresh.
      var wait = last + tick() - org - performance.now() - 9;
      if (wait > 4) setTimeout(function () { RAF(run); }, wait); else RAF(run);
    }
    return id;
  };
  window.cancelAnimationFrame = function (x) {
    jobs.concat(batch).forEach(function (j) { if (j.i === x) j.f = null; });
  };
  // A profile effect someone is touching runs at double rate until it has settled.
  var listen = ctx.onPointer;
  if (small && listen) ctx.onPointer = function (f) {
    return listen.call(ctx, function (p) {
      if (FPS > SOFT) hot = performance.now() + 2500;
      f(p);
    });
  };

  // CSS animations.
  var css = document.getAnimations && window.WeakMap && window.DOMMatrix && window.KeyframeEffect;
  var seen = window.WeakMap && new WeakMap(), queued = false;
  var KNOWN = /^(offset|computedOffset|easing|composite|transform|opacity)$/;
  // Steps per second needed to look continuous: one step per 0.6 px of movement
  // or 5 (of 255) levels of opacity, at the fastest point. null if unknown.
  function need(a, dur) {
    var e = a.effect, ps = e.pseudoElement || null, kf = e.getKeyframes(), i, j, p;
    for (i = 0; i < kf.length; i++) for (p in kf[i]) if (!KNOWN.test(p)) return null;
    var cs = getComputedStyle(e.target, ps);
    var probe = new Animation(new KeyframeEffect(e.target, kf, { duration: 1000, fill: "both", pseudoElement: ps }), document.timeline);
    probe.pause();
    var K = Math.min(40, Math.max(12, Math.round(dur / 250))), dt = dur / K / 1000;
    var w = parseFloat(cs.width) || 0, h = parseFloat(cs.height) || 0;
    var o = cs.transformOrigin.split(" ").map(parseFloat), prev = null, px = 0, lv = 0;
    for (i = 0; i <= K; i++) {
      probe.currentTime = 1000 * i / K;
      var m = new DOMMatrix(cs.transform === "none" ? "" : cs.transform), cur = [+cs.opacity];
      for (j = 0; j < 4; j++) {
        var x = (j & 1 ? w : 0) - o[0], y = (j & 2 ? h : 0) - o[1];
        cur.push(m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f);
      }
      if (prev) {
        lv = Math.max(lv, Math.abs(cur[0] - prev[0]) * 255 / dt);
        for (j = 1; j < 9; j += 2) px = Math.max(px, Math.hypot(cur[j] - prev[j], cur[j + 1] - prev[j + 1]) / dt);
      }
      prev = cur;
    }
    probe.cancel();
    return Math.max(px / 0.6, lv / 5);
  }
  // Stepping takes the place of an easing given for the whole effect (as in
  // element.animate(), not CSS). With two keyframes it can move to the first one.
  function plain(e, easing) {
    if (easing === "linear") return true;
    var kf = e.getKeyframes();
    if (kf.length !== 2 || kf[0].easing !== "linear") return false;
    kf[0].easing = easing;
    e.setKeyframes(kf);
    return true;
  }
  function govern(a) {
    var s = seen.get(a), t;
    if (s ? s.off || s.fps === FPS : a.playState !== "running" || !a.effect || !a.effect.target) return;
    t = a.effect.getComputedTiming();
    if (!s) {
      s = { dur: t.duration, delay: t.delay, off: !(t.duration >= (t.iterations === Infinity ? 300 : 600)) || !plain(a.effect, t.easing) };
      seen.set(a, s);
      if (s.off) return;
      s.need = need(a, s.dur);
    }
    s.fps = FPS;
    var tick = TICK * (s.need === null ? 1 : Math.max(1, Math.min(Math.floor(FPS / s.need * (FPS > SOFT ? 1 : 2)) || 1, Math.floor(FPS / 7.5))));
    var n = Math.max(1, Math.round(s.dur / tick)), k = n * tick / s.dur, at = a.currentTime * n * tick / t.duration;
    a.effect.updateTiming({ duration: n * tick, delay: Math.round(s.delay * k / tick) * tick, easing: "steps(" + n + ")" });
    a.startTime = Math.round((org + document.timeline.currentTime - at) / tick) * tick - org - 2;
  }
  function scan() {
    queued = false;
    var list = document.getAnimations();
    Promise.all(list.map(function (a) { return a.ready.catch(function () {}); })).then(function () {
      list.forEach(function (a) { try { govern(a); } catch (e) { /* leave it as it was */ } });
    });
  }
  function soon() { if (css && !queued) { queued = true; setTimeout(scan, 50); } }
  document.addEventListener("animationstart", soon, true);
  soon();

  // No GPU? Ask WebGPU first, which costs nothing, and start a WebGL context
  // only when that has no answer. A browser with WebGL merely switched off
  // counts as unknown, except Chrome, where it means software rendering.
  function webgl(strict) {
    var g = null;
    try { g = document.createElement("canvas").getContext("webgl", { failIfMajorPerformanceCaveat: strict }); } catch (e) { /* none */ }
    var x = g && g.getExtension("WEBGL_lose_context");
    if (x) x.loseContext();
    return !!g;
  }
  setTimeout(function () {
    var gpu = navigator.gpu && navigator.gpu.requestAdapter;
    (gpu ? navigator.gpu.requestAdapter().catch(function () {}) : Promise.resolve()).then(function (d) {
      if (d && !d.isFallbackAdapter && !(d.info && d.info.isFallbackAdapter)) return;
      if (webgl(true) || !(window.chrome || webgl(false))) return;
      window.__vltGov = FPS = Math.min(FPS, SOFT);
      TICK = 1000 / FPS;
      hot = last = 0;
      soon();
    });
  }, 1000);
}

// Good enough a minifier for the function above: it has no trailing comments and no strings with "//" or a line break.
const SOURCE = governor.toString()
  .replace(/\/\*.*?\*\//g, "")
  .replace(/^\s*\/\/.*$/gm, "")
  .replace(/\s*\n\s*/g, "\n")
  .replace(/ ?([=+\-*/<>|&?:,;{}()!]+) ?/g, (m, op) => (/[+\-]/.test(op) ? m : op))
  .replace(/([;{},])\n/g, "$1");

// A pack effect's script without its governor block, and the clock that block asked for.
export function strip(js) {
  const m = BLOCK.exec(js || "");
  return { js: m ? js.slice(m[0].length) : js || "", fps: m ? Number(m[1]) : DEFAULT_FPS };
}

const hasMotion = e => /requestAnimationFrame|\.animate\(/.test(e.js || "") || /@keyframes/.test(`${e.css || ""}${e.html || ""}${e.js || ""}`);

// The effect's script with an up-to-date governor block in front.
export function govern(effect) {
  const { js, fps } = strip(effect.js);
  if (!hasMotion({ ...effect, js })) return js;
  return `/*vlt-governor fps=${fps}*/(${SOURCE})(ctx,${fps},${!js.trim()});/*/vlt-governor*/\n${js}`;
}

// Every part of a pack that carries html / css / js.
export function effectsOf(pack) {
  if (pack.kind === "background") return { background: pack.payload };
  if (pack.kind === "profile-effect") return { profileEffect: pack.payload };
  const { background, profileEffect } = pack.kind === "bundle" ? pack.payload : {};
  return { ...(background && { background }), ...(profileEffect && { profileEffect }) };
}

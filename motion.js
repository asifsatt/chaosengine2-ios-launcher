// Smooth motion. The game redraws a level 25 times a second. This moves both views
// of it, and everything in them, a little further for each picture the phone shows between.
//
// Nothing is guessed: the game shows a redraw two redraws after working it out, so
// while redraw k is on the screen its memory already says where each thing will be in
// redraw k + 1. That is also why this adds no delay.
"use strict";
const Motion = (() => {
  const W = 320, H = 265, SIZE = 2048, IN = SIZE - 1;          // SIZE: of the map kept, which wraps round
  const VIEWS = [{ top: 0, high: 128 }, { top: 139, high: 126 }];   // player 1 above, player 2 below, the scores between
  const LEFT = 32, RADAR = [118, 149];                         // the panels lie over the left of the views, the radar between them
  // Of those columns, what the panels really cover: faces and weapons, energy, the radar.
  const covered = (x, y) => x < 18 || x < 30 && (y < 49 || y >= 149 && y < 200) || y >= RADAR[0] - 1 && y < RADAR[1];
  const TEXT = [26, 46];                                       // a message's rows in a view
  const FAR = 40, GROUND = 0xff000000, THING = 0x80000000, PANEL = 0x40000000;
  // The game's variables, from $31bec.
  const VARS = 0x31bec, PLAYER = [VARS + 0x2f5c, VARS + 0x2f60], DRAWN = VARS + 0x2f70, FRAMES = VARS + 0x2fa8, MOST = VARS + 0x3084, COUNT = VARS + 0x41f8, ALONE = VARS + 0x76b;
  const PARTS = 0xed22, END = 0x200000;

  // read(address): a byte of the Amiga's memory.
  function create(read) {
    const word = (a) => (read(a) << 8 | read(a + 1)) << 16 >> 16;
    const long = (a) => (read(a) << 24 | read(a + 1) << 16 | read(a + 2) << 8 | read(a + 3)) >>> 0;
    const fine = (a) => a >= 0x400 && a < END - 0x240 && !(a & 1);
    const map = new Uint32Array(SIZE * SIZE);                  // the level with nothing on it, as far as it has been seen
    const picture = new Uint32Array(W * H), ground = new Uint32Array(W * H), out = new Uint32Array(W * H);
    const owner = new Uint8Array(W * H);                       // which thing a pixel belongs to; 0: the level, 255: a panel or a message
    const shadow = new Uint8Array(W * H);                      // 1: not the thing itself but the shadow drawn under it
    let states = [], now = null, then = null, misses = 0, idle = 0, odd = 0, rested = false;

    // What the game last worked out: each view's place in the level, and what it draws there, in order.
    function state() {
      const s = { count: word(COUNT) & 0xffff, views: [] };
      let at = long(DRAWN);
      const frames = long(FRAMES), most = word(MOST);
      if (!fine(at) || !fine(frames) || read(ALONE)) return null;
      for (const p of PLAYER) {
        const player = long(p);
        if (!fine(player)) return null;
        const view = { x: word(player + 0x1be), y: word(player + 0x1c0), text: word(player + 0x1d8) > 0, list: [] };
        const add = (o, frame, dx, dy, part) => {
          frame += word(o + 0x4a);
          if (frame < 0 || frame > most) return;
          const f = frames + frame * 14, w = word(f + 8) * 16, h = word(f + 10);
          if (w > 0 && h > 0 && w <= 64 && h <= 128 && view.list.length < 250) view.list.push({ a: o * 16 + part, x: word(o) + dx + word(f + 4), y: word(o + 2) + dy + word(f + 6), w, h });
        };
        for (let n = 0; ; ++n) {
          const o = long(at);
          at += 4;
          if (!o) break;
          if (n > 250 || !fine(at)) return null;
          if (o >= 0x80000000) continue;
          if (!fine(o)) return null;
          const f = word(o + 0x46);
          if (!(f & 0x4000)) { add(o, f & 0x3fff, 0, 0, 0); continue; }
          for (let q = PARTS + (f & 0x3fff) * 2, k = 0; k < 15; ++k) {      // made of parts
            const d = word(q);
            q += 2;
            if (!d) break;
            if (d < 0) { q += 8; continue; }
            add(o, d, read(q) << 24 >> 24, read(q + 1) << 24 >> 24, k);
            q += 2;
          }
        }
        s.views.push(view);
      }
      return s;
    }

    // Once for every frame of the Amiga.
    function watch() {
      const s = state(), last = states[states.length - 1];
      if (!s) { states = []; now = null; return false; }
      idle = last && last.count === s.count ? idle + 1 : 0;
      if (last && last.count === s.count) states[states.length - 1] = s;
      else {
        if (last && (s.count - last.count & 0xffff) > 2) states = [];
        states.push(s);
        if (states.length > 5) states.shift();
      }
      return idle === 8 && states.length < 3;
    }

    // How much of the picture is where a state says it is, on the map: 0 to 1, and out of how much.
    function match(s) {
      let same = 0, all = 0;
      s.views.forEach((v, n) => {
        const { top, high } = VIEWS[n];
        for (let y = 4; y < high; y += 7) for (let x = LEFT + 2; x < W; x += 5) {
          const p = map[(y + v.y & IN) * SIZE + (x + v.x & IN)];
          if (!p) continue;
          ++all;
          if (p === picture[(y + top) * W + x]) ++same;
        }
      });
      return { all, part: all ? same / all : 0 };
    }

    // What is new in a picture: 0 nothing, 1 only the panels (their lights blink on their own), 2 the views.
    function news(pixels) {
      let some = 0;
      for (let y = 0; y < H; ++y) {
        const view = y < VIEWS[0].high || y >= VIEWS[1].top;
        for (let x = 0, i = y * W; x < W; ++x, ++i) if ((pixels[i] ^ picture[i]) & 0xffffff) {
          if (view && x >= LEFT) return 2;
          some = 1;
        }
      }
      return some;
    }
    function panels(pixels) {
      for (let y = 0; y < H; ++y) for (let i = y * W, to = i + (y < VIEWS[0].high || y >= VIEWS[1].top ? LEFT : W); i < to; ++i) picture[i] = pixels[i] | GROUND;
    }

    const hold = (pixels) => { for (let i = 0; i < W * H; ++i) picture[i] = pixels[i] | GROUND; now = null; };

    // The ground's own colour, only darker?
    function dimmer(c, g) {
      const r = c & 255, b = c >> 16 & 255, n = c >> 8 & 255, R = g & 255, B = g >> 16 & 255, N = g >> 8 & 255, sum = r + n + b, all = R + N + B;
      return r <= R + 8 && n <= N && b <= B && sum < all * 0.95 && sum > all * 0.3 && Math.abs(r * all - R * sum) + Math.abs(n * all - N * sum) + Math.abs(b * all - B * sum) < 0.16 * all * sum;
    }

    // Takes a new picture (RGBA, 320 x 265). False: not a level, show it as it is.
    function take(pixels) {
      hold(pixels);
      const n = states.length;
      if (!n) return false;
      // Nothing has moved yet (GET READY, say): the picture is of what is there now.
      const still = n < 3 && idle > 7;
      if (still) rested = true; else if (n > 2) rested = false;
      if (n < 3 && !rested) return false;
      // Two redraws ago, mostly; the picture itself says when it is another.
      let from = Math.max(0, n - 3), good = match(states[from]);
      if (good.all >= 150 && good.part < 0.9) for (const k of [n - 2, n - 4, n - 1]) {
        if (!states[k]) continue;
        const m = match(states[k]);
        if (m.part > good.part) { good = m; from = k; }
      }
      if (good.all >= 150 && good.part < 0.72) {
        // Another level, or its colours changed: begin its map again.
        if (still) map.fill(0); else { if (++misses > 2) { map.fill(0); misses = 0; } return false; }
      }
      misses = 0;
      // Always another redraw than it should be: the map itself is out of place.
      if (n > 2 && from !== n - 3) { if (++odd > 3) { odd = 0; map.fill(0); return false; } } else odd = 0;
      const s = states[from], next = !still && states[from + 1] || s;
      owner.fill(0);
      s.moves = [];
      s.views.forEach((v, n) => {
        const { top, high } = VIEWS[n], to = new Map(next.views[n].list.map((o) => [o.a, o]));
        s.moves.push(v.list.map((o) => {
          const t = to.get(o.a);
          return t && Math.abs(t.x - o.x) <= FAR && Math.abs(t.y - o.y) <= FAR ? [t.x - o.x, t.y - o.y] : [0, 0];
        }));
        v.list.forEach((o, i) => {
          const x0 = Math.max(0, o.x - v.x), x1 = Math.min(W, o.x - v.x + o.w), y0 = Math.max(0, o.y - v.y), y1 = Math.min(high, o.y - v.y + o.h);
          for (let y = y0; y < y1; ++y) owner.fill(i + 1, (y + top) * W + x0, Math.max((y + top) * W + x0, (y + top) * W + x1));
        });
        for (let y = 0; y < high; ++y) {
          const row = (y + v.y & IN) * SIZE, words = v.text && y >= TEXT[0] && y < TEXT[1];
          let i = (y + top) * W, side = 0, right = 0, until = -1;
          for (let x = 0; x < W; ++x, ++i) {
            const c = picture[i], q = row + (x + v.x & IN), p = map[q];
            if (x < LEFT && covered(x, y + top)) {
              if (p && p === c) { ground[i] = c; owner[i] = 0; } else { ground[i] = p; owner[i] = 255; }
              continue;
            }
            if (!owner[i]) {
              if (words && p && p !== c) { ground[i] = p; owner[i] = 255; continue; }
              if (!words) map[q] = c;
              ground[i] = side = c;
              continue;
            }
            if (p) { ground[i] = side = p; if (p === c) owner[i] = 0; continue; }
            // Not seen without something on it yet: most likely as it is on either side.
            if (x > until) { until = x; while (until < W && owner[(y + top) * W + until]) ++until; right = until < W ? picture[(y + top) * W + until] : 0; }
            if (c === side || c === right) { ground[i] = c; owner[i] = 0; } else ground[i] = side || right || c;
          }
          for (let x = 0, i = (y + top) * W; x < W; ++x, ++i) shadow[i] = owner[i] && owner[i] < 255 && map[row + (x + v.x & IN)] && dimmer(picture[i], ground[i]) ? 1 : 0;
          // Under the panels, where the map knows nothing: what is beside them.
          for (let x = LEFT - 1, i = (y + top) * W + x; x >= 0; --x, --i) if (!ground[i]) ground[i] = ground[i + 1];
        }
      });
      now = s;
      then = next;
      now.from = from;
      return true;
    }

    // The picture `phase` (0 to 1) of the way to the next redraw. The alpha byte says what a
    // pixel is, for the Enhanced look: 255 the level, 128 a thing in it, 64 a panel.
    function compose(phase) {
      if (!now) return picture;
      for (let i = VIEWS[0].high * W; i < VIEWS[1].top * W; ++i) out[i] = picture[i] & 0xffffff | PANEL;
      now.views.forEach((v, n) => {
        const { top, high } = VIEWS[n], t = then.views[n], jump = Math.abs(t.x - v.x) > FAR || Math.abs(t.y - v.y) > FAR;
        const mx = jump ? 0 : t.x - v.x, my = jump ? 0 : t.y - v.y, cx = Math.round(mx * phase), cy = Math.round(my * phase);
        for (let y = 0; y < high; ++y) {
          const sy = y + cy, inside = sy >= 0 && sy < high, row = (top + Math.max(0, Math.min(high - 1, sy))) * W, q = (sy + v.y & IN) * SIZE;
          let i = (y + top) * W;
          if (inside && !cx) { out.set(ground.subarray(row, row + W), i); continue; }
          for (let x = 0; x < W; ++x, ++i) {
            const sx = x + cx;
            out[i] = inside && sx >= 0 && sx < W ? ground[row + sx] : map[q + (sx + v.x & IN)] || ground[row + Math.max(0, Math.min(W - 1, sx))];
          }
        }
        for (let k = 0; k < v.list.length; ++k) {
          const o = v.list[k], m = now.moves[n][k], dx = Math.round((m[0] - mx) * phase), dy = Math.round((m[1] - my) * phase);
          const left = o.x - v.x, up = o.y - v.y, x0 = Math.max(0, left), x1 = Math.min(W, left + o.w), y0 = Math.max(0, up), y1 = Math.min(high, up + o.h);
          for (let y = y0; y < y1; ++y) {
            const ty = y + dy;
            if (ty < 0 || ty >= high) continue;
            for (let x = x0, s = (y + top) * W + x; x < x1; ++x, ++s) {
              const tx = x + dx;
              if (owner[s] === k + 1 && tx >= 0 && tx < W) out[(ty + top) * W + tx] = picture[s] & 0xffffff | (shadow[s] ? GROUND : THING);
            }
          }
        }
        // The panels and messages stay where they are.
        for (let y = 0; y < high; ++y) {
          const row = (y + top) * W, to = v.text && y >= TEXT[0] && y < TEXT[1] ? W : LEFT;
          for (let i = row; i < row + to; ++i) if (owner[i] === 255) out[i] = picture[i] & 0xffffff | PANEL;
        }
      });
      for (let y = RADAR[0]; y < RADAR[1]; ++y) for (let i = y * W; i < y * W + LEFT; ++i) out[i] = picture[i] & 0xffffff | PANEL;
      return out;
    }
    // Where each view is in the level, `phase` of the way.
    const camera = (phase) => now.views.flatMap((v, n) => [v.x + Math.round((then.views[n].x - v.x) * phase), v.y + Math.round((then.views[n].y - v.y) * phase)]);
    return { watch, news, panels, hold, take, compose, camera, match, active: () => !!now, lag: () => now ? states.length - 1 - now.from : -1,
      lost: () => { states = []; rested = false; now = null; }, forget: () => { states = []; rested = false; now = null; map.fill(0); }, states: () => states, now: () => now, W, H };
  }
  return { create, W, H, VIEWS };
})();
if (typeof module !== "undefined") module.exports = Motion;

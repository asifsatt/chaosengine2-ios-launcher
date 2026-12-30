// The page: the player's game, the emulator, the picture, the controls and the menu.
"use strict";
const App = (() => {
  // Some private modes throw on any storage access. Treat that as "no storage" so the game still runs.
  for (const k of ["localStorage", "indexedDB"]) { let ok = false; try { ok = !!window[k]; } catch {} if (!ok) try { Object.defineProperty(window, k, { value: undefined, configurable: true }); } catch {} }
  const $ = (id) => document.getElementById(id);
  const app = { emu: null, ready: false, paused: false, stats: { drawn: 0, redraws: 0, moved: 0 } };
  const setting = (k, v) => { try { if (v === undefined) return localStorage.getItem("chaosengine2-" + k); localStorage.setItem("chaosengine2-" + k, v); } catch {} return null; };

  // ---- what is kept on this device
  const db = () => new Promise((yes, no) => { const r = indexedDB.open("chaosengine2", 1); r.onupgradeneeded = () => r.result.createObjectStore("f"); r.onsuccess = () => yes(r.result); r.onerror = () => no(r.error); });
  const store = async (mode, f) => { const d = await db(); return new Promise((yes, no) => { const t = d.transaction("f", mode), q = f(t.objectStore("f")); t.oncomplete = () => yes(q && q.result); t.onerror = t.onabort = () => no(t.error); }); };
  const keep = (k, v) => store("readwrite", (s) => s.put(v, k));
  const kept = (k) => store("readonly", (s) => s.get(k)).catch(() => null);
  const drop = (k) => store("readwrite", (s) => s.delete(k)).catch(() => {});
  let game = null, place = null;

  // ---- the three looks
  const LOOKS = ["classic", "hd", "enhanced"], NAMES = { classic: "Classic", hd: "HD", enhanced: "Enhanced" };
  const NOTES = {
    classic: "The Amiga’s own pixels, colours and 25 frames a second.",
    hd: "Smooth edges at four times the detail, original colours, up to 60 frames a second.",
    enhanced: "HD with richer colours, lamplight, shadows and glowing shots, up to 60 frames a second.",
  };
  let look = LOOKS.includes(setting("look")) ? setting("look") : "enhanced";
  let smooth = setting("motion") !== "off", fill = setting("fill") === "on", sound = setting("sound") !== "off", mine = setting("view") === "mine";
  let lives = setting("lives") !== "off", shield = setting("shield") === "on", ammo = setting("ammo") === "on", auto = setting("auto") !== "off";
  function labels() {
    for (const b of document.querySelectorAll("[data-look]")) b.setAttribute("aria-pressed", b.dataset.look === look);
    for (const p of document.querySelectorAll(".lookNote")) p.textContent = NOTES[look];
    $("look").textContent = NAMES[look];
    $("motion").textContent = "Smooth motion: " + (look === "classic" ? "not in Classic" : smooth ? "on" : "off");
    $("motion").disabled = look === "classic";
    $("fill").textContent = "Picture: " + (fill ? "stretched to fill" : "true shape");
    $("lives").textContent = "Lives: " + (lives ? "infinite" : "normal");
    $("shield").textContent = "Invincible: " + (shield ? "on" : "off");
    $("ammo").textContent = "Ammo: " + (ammo ? "unlimited" : "normal");
    $("auto").textContent = "Hold to fire: " + (auto ? "rapid" : "as made");
    $("view").textContent = "View: " + (mine ? "player 1 only" : "both players");
    $("sound").textContent = "Sound: " + (sound ? "on" : "off");
  }
  function setLook(l) { look = l; setting("look", l); lighter = false; pace.done = false; pace.ticks = pace.trial = 0; motion.lost(); dirty = true; labels(); show(performance.now()); }

  // ---- the Amiga's memory, inside the emulator's
  const heap = () => (app.emu.gameManager.Module || app.emu.Module).HEAPU8;
  let base = -1, looked = 0, before = [], install = -1;
  const read = (a) => heap()[base + a];
  const long = (h, a) => (h[a] << 24 | h[a + 1] << 16 | h[a + 2] << 8 | h[a + 3]) >>> 0;
  const VARS = 0x31bec, TICKS = VARS + 0x30, LATCH = VARS + 0x3d94, GAME = 0xa70, ONE = GAME + 0x4e3e0, TWO = GAME + 0x4e618;
  // The game's code for reading the joysticks ($15f92) and for drawing a level ($1e2be).
  const CODE = [[0x15f92, [0x74, 0, 8, 0x39, 0, 7, 0, 0xbf, 0xe0, 1]], [0x1e2be, [0x4e, 0xb9, 0, 0, 0x2a, 0xfc]]];
  const here = (h, b) => CODE.every(([a, v]) => v.every((x, i) => h[b + a + i] === x));
  function places(first, next, test) {
    const h = heap(), list = [];
    for (let i = h.indexOf(first); i >= 0; i = h.indexOf(first, i + 1)) if (h[i + 1] === next && test(h, i)) list.push(i);
    return list;
  }
  // A saved place is a copy of all this, and may still lie about: the running game is the one whose clock runs.
  function locate(now) {
    const h = heap();
    if (base >= 0) return here(h, base);
    if (now - looked < 400) return false;
    looked = now;
    for (const [b, ticks] of before) if (here(h, b) && long(h, b + TICKS) !== ticks) { base = app.base = b; before = []; return true; }
    before = places(0x74, 0, (h, i) => here(h, i - 0x15f92)).map((i) => [i - 0x15f92, long(h, i - 0x15f92 + TICKS)]);
    return false;
  }
  // The WHDLoad install has switches of its own, from $acd: which it applies to the game's code
  // once a frame. That also tells the running copy of it from any other.
  const SIGN = [..."NuWHDLOADS"].map((c) => c.charCodeAt(0));
  let trying = null;
  function findInstall() {
    const h = heap(), code = base + GAME + 0x20276;
    if (!trying) trying = { list: places(0x4e, 0x75, (h, i) => SIGN.every((c, j) => h[i + j] === c)).map((i) => i - 2).filter((s) => long(h, s + 0xac2) === GAME), at: -1, wait: 0 };
    const t = trying;
    if (t.at >= 0) {
      if (h[code] === 0x4a) { h[t.list[t.at] + 0xacd] = 0; install = app.install = t.list[t.at]; trying = null; return; }
      if (++t.wait < 4) return;
      h[t.list[t.at] + 0xacd] = 0;
    }
    t.wait = 0;
    if (++t.at < t.list.length) h[t.list[t.at] + 0xacd] = 1; else { trying = null; install = -2; }
  }
  const two = () => !(read(TWO + 0x78) & 0x80);                 // player 2 is a person, not the computer
  function change() {
    if (install === -1) return findInstall();
    const h = heap();
    for (const p of two() ? [ONE, TWO] : [ONE]) if (lives) { const n = h[base + p + 0x191]; if (n > 0 && n < 3) h[base + p + 0x191] = 3; }
    if (install < 0) return;
    const set = (a, on) => { const v = on ? 1 : 0; if (h[install + a] !== v) h[install + a] = v; };
    set(0xacf, shield); set(0xad0, shield && two());
    set(0xad1, ammo); set(0xad2, ammo && two()); set(0xad3, ammo); set(0xad4, ammo && two());
  }

  // ---- the picture
  const { W, H } = Motion, LEFT = 20, TOP = 14, FW = 360, FH = 288;      // the game's 320 x 265, inside the Amiga's screen
  let canvas = $("screen"), dirty = true, lighter = false;
  const gpu = Screen.create(canvas, true, () => { dirty = true; });
  if (!gpu) { const plain = canvas.cloneNode(); canvas.replaceWith(plain); canvas = plain; }
  const paint = gpu ? null : canvas.getContext("2d", { alpha: false });
  const motion = Motion.create(read);
  const raw = new Uint8Array(W * H * 4), rows = new Uint32Array(raw.buffer), picture = new Uint32Array(W * H);
  let gl = null, seen = -1, period = 2, last = 0, began = 0, moving = false;
  function grab() {
    const bound = gl.getParameter(gl.FRAMEBUFFER_BINDING), pack = gl.getParameter(gl.PACK_ALIGNMENT);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 4);
    gl.readPixels(LEFT, FH - TOP - H, W, H, gl.RGBA, gl.UNSIGNED_BYTE, raw);
    gl.bindFramebuffer(gl.FRAMEBUFFER, bound);
    gl.pixelStorei(gl.PACK_ALIGNMENT, pack);
    for (let y = 0; y < H; ++y) picture.set(rows.subarray((H - 1 - y) * W, (H - y) * W), y * W);
  }
  // What of the picture is used: a level is taller than the menus, and in a level it can be player 1's view alone.
  const SHAPES = { menu: [16, 200], level: [0, 265], mine: [0, 128] };
  let shape = "menu", black = 0, waited = 0;
  function measure() {
    let above = 0, inside = 0;
    for (let x = 0; x < W; x += 2) for (const y of [1, 5, 9, 222, 236, 250, 260]) if (picture[y * W + x] & 0xffffff) ++above;
    if (!above) for (let y = 20; y < 210; y += 6) for (let x = 0; x < W; x += 5) if (picture[y * W + x] & 0xffffff) ++inside;
    black = above || !inside ? 0 : black + 1;
    const now = above ? (mine && motion.states().length ? "mine" : "level") : black > 1 ? "menu" : shape;
    if (now !== shape) { shape = app.shape = now; $("game").classList.toggle("level", now !== "menu"); fit(); }
  }
  // After each step of the emulator, however many there are to one picture of the phone's.
  function step(now) {
    if (!app.ready) return;
    const n = app.emu.gameManager.getFrameNum();
    if (n === seen) return;
    const skipped = n - seen;
    seen = n;
    if (locate(now)) change();
    if (skipped > 2 || skipped < 0) motion.lost();
    const settled = base >= 0 && motion.watch();         // nothing moves yet, as at GET READY
    grab();
    const news = motion.news(picture);
    if (!news && !settled) { if (black === 1 && ++waited > 4) measure(); return; }   // a menu that stands still
    waited = 0;
    dirty = true;
    if (news === 1) return motion.panels(picture);
    measure();
    if (look === "classic" || base < 0 || !smooth && look === "hd" || !motion.take(picture)) { moving = false; return motion.hold(picture); }
    ++app.stats.redraws;
    if (moving && n - last < 7) period += (n - last - period) * 0.2;
    // The redraw may come a little early or late: keep the pace even.
    const due = began + (n - last) * 20;
    began = moving && Math.abs(now - due) < 12 ? due + (now - due) * 0.2 : now;
    last = n;
    moving = true;
  }
  let shown = -1;
  function show(now) {
    if (!app.ready) return;
    const k = look === "classic" ? 1 : gpu ? 4 : 1;
    canvas.style.imageRendering = look === "classic" ? "pixelated" : "";
    if (canvas.width !== W * k) { canvas.width = W * k; canvas.height = H * k; dirty = true; }
    let pixels = picture, camera = null;
    if (moving && motion.active()) {
      // Where things would be on this picture, between this redraw and the next.
      const phase = smooth ? Math.max(0, Math.min(1, (now - began) / (period * 20))) : 0;
      const step = Math.round(phase * 24);
      if (!dirty && step === shown) return;
      shown = step;
      pixels = motion.compose(phase);
      camera = motion.camera(phase);
      ++app.stats.moved;
    } else if (!dirty) return;
    dirty = false;
    ++app.stats.drawn;
    if (gpu) gpu.draw(new Uint8Array(pixels.buffer, pixels.byteOffset, W * H * 4), H, k, look === "enhanced" && !lighter ? { camera } : null);
    else {
      const plain = new Uint32Array(W * H);
      for (let i = 0; i < W * H; ++i) plain[i] = pixels[i] | 0xff000000;
      paint.putImageData(new ImageData(new Uint8ClampedArray(plain.buffer), W, H), 0, 0);
    }
  }
  // Enhanced slowing the game down gives way to HD, if that turns out to help.
  const pace = { ticks: 0, from: 0, trial: 0, done: false };
  function watchPace(now) {
    if (pace.done || look !== "enhanced" || !app.ready || app.paused) { pace.ticks = 0; return; }
    if (!pace.ticks++) { pace.from = now; return; }
    if (pace.ticks <= 120) return;
    const each = (now - pace.from) / (pace.ticks - 1);
    pace.ticks = 0;
    if (pace.trial) { pace.done = true; if (each > pace.trial * 0.8) lighter = false; } else if (each > 26) { pace.trial = each; lighter = true; }
  }

  // The emulator's loop. The game keeps time by the clock, not by the screen: a phone that is hot or saving
  // power gives a page 30 pictures a second, and the steps missed are taken before the next picture.
  {
    const raf = window.requestAnimationFrame.bind(window), STEP = 1000 / 60;
    let inside = false, again = null, before = 0, owed = 0, cost = 8;
    window.requestAnimationFrame = (f) => {
      if (f.name !== "MainLoop_runner") return raf(f);
      if (inside) { again = f; return 0; }
      return raf((t) => {
        owed = Math.min(3, owed + (before ? Math.min(200, t - before) : STEP) / STEP);
        before = t;
        const from = performance.now();
        let next = f;
        inside = true;
        try {
          for (let n = 0; next && (n < 1 || owed >= 0.9 && n < 3 && performance.now() - from + cost < 22); ++n) {
            again = null;
            const g = next, at = performance.now();
            --owed;
            g(t);
            next = again;
            step(t);
            cost += (performance.now() - at - cost) * 0.1;
          }
        } finally { inside = false; }
        owed = Math.max(-1, Math.min(owed, 1));
        again = null;
        show(t);
        watchPace(t);
        if (next) window.requestAnimationFrame(next);
      });
    };
  }

  // ---- as big as it goes: what can be seen of the window, bars and notch allowed for
  let fitted = "";
  function fit() {
    const g = $("game"), v = window.visualViewport;
    if (g.hidden) return;
    if (scrollX || scrollY) scrollTo(0, 0);
    let x = 0, y = 0, w = innerWidth, h = innerHeight;
    if (v) { x = Math.max(0, v.offsetLeft); y = Math.max(0, v.offsetTop); w = v.width; h = v.height; }
    // On its side, Safari can lay its bar over the top without saying so. What is left is the least height a page can have.
    const least = $("least").offsetHeight, room = h - least;
    if ((!v || Math.abs(v.scale - 1) < 0.02) && innerWidth > innerHeight && matchMedia("(pointer:coarse)").matches && !document.fullscreenElement && !standalone() && room > 4 && room < 140) { y += room; h = least; }
    const now = [x, y, w, h, fill, shape].join();
    if (now === fitted) return;
    fitted = now;
    Object.assign(g.style, { left: x + "px", top: y + "px", right: "auto", bottom: "auto", width: w + "px", height: h + "px" });
    // A PAL television's pixels are 16/15 as wide as they are high.
    const [from, high] = SHAPES[shape], SHAPE = W * 16 / 15 / high, wide = w > h;
    let cw = Math.min(w, h * SHAPE), ch = cw / SHAPE;
    if (fill && wide) { cw = w; ch = h; }
    const pad = parseFloat(getComputedStyle($("menu")).paddingTop), top = wide ? (h - ch) / 2 : pad > 20 ? pad : 0;
    Object.assign($("frame").style, { width: cw + "px", height: ch + "px", left: (w - cw) / 2 + "px", top: top + "px" });
    Object.assign(canvas.style, { width: "100%", height: ch * H / high + "px", top: -ch * from / high + "px" });
    g.style.setProperty("--under", top + ch + "px");
  }
  const standalone = () => navigator.standalone || matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches;
  for (const o of [window, window.visualViewport]) if (o) for (const e of ["resize", "scroll", "orientationchange", "pageshow"]) o.addEventListener(e, () => { fit(); setTimeout(fit, 150); setTimeout(fit, 700); });
  setInterval(fit, 500);                                       // Safari doesn't always say when its bars move

  // ---- the controls: bits in, the emulator's joystick out
  const UP = 1, DOWN = 2, LEFTWARD = 4, RIGHT = 8, FIRE = 16, SPECIAL = 32, SWAP = 64, INPUTS = [[FIRE, 0], [UP, 4], [DOWN, 5], [LEFTWARD, 6], [RIGHT, 7]];
  const held = { stick: 0, a: 0, b: 0, keys: 0 }, pads = [0, 0], sent = [0, 0], since = [{}, {}], asked = [0, 0], burst = [0, 0];
  const KEYS = { ArrowUp: UP, ArrowDown: DOWN, ArrowLeft: LEFTWARD, ArrowRight: RIGHT, KeyW: UP, KeyS: DOWN, KeyA: LEFTWARD, KeyD: RIGHT, KeyZ: FIRE, KeyX: SPECIAL, KeyC: SWAP, Space: FIRE, Enter: FIRE };
  function send() {
    if (!app.ready || app.paused) return;
    const now = performance.now();
    [held.stick | held.a | held.b | held.keys | pads[0], pads[1]].forEach((want, port) => {
      const level = base >= 0 && shape !== "menu";
      // The game has keys for its special weapons, and takes them from these bits.
      const fresh = want & ~asked[port];
      asked[port] = want & (SPECIAL | SWAP);
      if (level && fresh & SPECIAL) heap()[base + LATCH] |= 4 << port;
      if (level && fresh & SWAP) heap()[base + LATCH] |= 1 << port;
      // It fires once for each press, so holding the button presses it again and again.
      if (!(want & FIRE)) burst[port] = 0;
      else if (level && auto) { burst[port] ||= now; if ((now - burst[port]) % 160 >= 90) want &= ~FIRE; }
      if ((want & 3) === 3) want &= ~3;
      if ((want & 12) === 12) want &= ~12;
      for (const [bit, input] of INPUTS) {
        const on = !!(want & bit), was = !!(sent[port] & bit);
        if (on === was || was && now - since[port][bit] < 70) continue;      // the game looks every other frame: a quick tap still counts
        sent[port] ^= bit;
        since[port][bit] = now;
        app.emu.gameManager.simulateInput(port, input, on ? 1 : 0);
      }
    });
  }
  const letGo = () => { held.stick = held.a = held.b = held.keys = 0; };
  function ways(x, y, dead) {
    if (Math.hypot(x, y) < dead) return 0;
    return [RIGHT, RIGHT | DOWN, DOWN, DOWN | LEFTWARD, LEFTWARD, LEFTWARD | UP, UP, UP | RIGHT][Math.round(Math.atan2(y, x) / (Math.PI / 4)) & 7];
  }
  setInterval(() => {
    let i = 0;
    pads[0] = pads[1] = 0;
    for (const p of navigator.getGamepads?.() ?? []) {
      if (!p || i > 1) continue;
      const b = (n) => p.buttons[n]?.pressed;
      pads[i++] = ways(p.axes[0] || 0, p.axes[1] || 0, 0.4) | (b(12) && UP) | (b(13) && DOWN) | (b(14) && LEFTWARD) | (b(15) && RIGHT) | ((b(0) || b(7)) && FIRE) | ((b(1) || b(2) || b(6)) && SPECIAL) | ((b(3) || b(4) || b(5)) && SWAP);
      if (pads[0]) $("game").classList.add("keys");
      if (b(9) && !app.start) { app.start = true; if (app.paused) resume(); else pause(); } else if (!b(9)) app.start = false;
    }
    send();
  }, 8);
  {
    const zone = $("stick"), ring = $("ring"), REACH = 40, DEAD = 9;
    let finger = null, cx = 0, cy = 0;
    $("steer").hidden = setting("steered") === "yes";
    const move = (e) => {
      let x = e.clientX - cx, y = e.clientY - cy;
      const d = Math.hypot(x, y);
      // Pushed past its reach, the stick comes along, so turning back is quick.
      if (d > REACH) { cx += x * (1 - REACH / d); cy += y * (1 - REACH / d); x *= REACH / d; y *= REACH / d; }
      const b = zone.getBoundingClientRect();
      Object.assign(ring.style, { left: cx - b.left + "px", top: cy - b.top + "px" });
      ring.style.setProperty("--x", x + "px");
      ring.style.setProperty("--y", y + "px");
      held.stick = ways(x, y, DEAD);
      if (held.stick && !$("steer").hidden) { $("steer").hidden = true; setting("steered", "yes"); }
      send();
    };
    const drop = () => { finger = null; held.stick = 0; ring.hidden = true; send(); };
    zone.addEventListener("pointerdown", (e) => {
      $("game").classList.remove("keys");
      finger = e.pointerId; cx = e.clientX; cy = e.clientY; ring.hidden = false;
      try { zone.setPointerCapture(finger); } catch {}
      move(e);
    });
    zone.addEventListener("pointermove", (e) => { if (e.pointerId === finger) move(e); });
    for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) zone.addEventListener(t, (e) => { if (e.pointerId === finger) drop(); });
    const right = $("fire"), fingers = new Set();
    const fire = () => { held.a = fingers.size ? FIRE : 0; $("a").classList.toggle("on", !!fingers.size); send(); };
    right.addEventListener("pointerdown", (e) => { $("game").classList.remove("keys"); fingers.add(e.pointerId); try { right.setPointerCapture(e.pointerId); } catch {} fire(); });
    for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) right.addEventListener(t, (e) => { fingers.delete(e.pointerId); fire(); });
    for (const [id, bit] of [["b", SPECIAL], ["c", SWAP]]) {
      const el = $(id), up = () => { held.b &= ~bit; el.classList.remove("on"); send(); };
      el.addEventListener("pointerdown", (e) => { e.preventDefault(); e.stopPropagation(); held.b |= bit; el.classList.add("on"); send(); });
      for (const t of ["pointerup", "pointercancel", "pointerleave"]) el.addEventListener(t, up);
      for (const t of ["touchstart", "touchmove"]) el.addEventListener(t, (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
    }
    // iOS doesn't always say that a finger has gone: every touch is checked against the fingers really there.
    const check = (e) => {
      const on = (z) => [...e.touches].filter((t) => z.contains(t.target)).length;
      if (finger !== null && !on(zone)) drop();
      if (fingers.size && !on(right)) { fingers.clear(); fire(); }
    };
    for (const t of ["touchstart", "touchend", "touchcancel"]) document.addEventListener(t, check, { capture: true, passive: true });
    for (const z of [zone, right]) for (const t of ["touchstart", "touchmove"]) z.addEventListener(t, (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
    for (const t of ["blur", "pagehide", "orientationchange"]) addEventListener(t, () => { fingers.clear(); fire(); drop(); letGo(); });
  }
  for (const type of ["keydown", "keyup"]) window.addEventListener(type, (e) => {
    if ($("game").hidden) return;
    if (type === "keydown" && e.code === "Escape" && !e.repeat) { if (app.paused) resume(); else pause(); return; }
    const bit = KEYS[e.code];
    if (!bit || app.paused) return;
    e.preventDefault();
    $("game").classList.add("keys");
    if (type === "keydown") held.keys |= bit; else held.keys &= ~bit;
    send();
  });

  // ---- sound
  const wake = () => { try { const c = (app.emu.gameManager.Module || app.emu.Module).AL?.currentCtx?.audioCtx; if (c && c.state !== "running") c.resume().catch(() => {}); } catch {} };
  const tellSound = (on) => { app.emu.muted = !on; app.emu.setVolume(on ? 0.7 : 0); };
  for (const t of ["pointerdown", "touchend"]) document.addEventListener(t, () => { if (app.emu) wake(); }, { capture: true, passive: true });

  // ---- the menu
  function pause() {
    if (!app.ready || app.paused) return;
    letGo(); pads[0] = pads[1] = 0; send();
    for (const [bit, input] of INPUTS) for (const port of [0, 1]) if (sent[port] & bit) app.emu.gameManager.simulateInput(port, input, 0);
    sent[0] = sent[1] = 0;
    app.paused = true;
    app.emu.gameManager.toggleMainLoop(0);
    if (sound) tellSound(false);
    $("note").textContent = "";
    $("load").disabled = !place;
    $("menu").hidden = false;
    $("resume").focus({ preventScroll: true });
  }
  function resume() {
    if (!app.paused) return;
    app.paused = false;
    $("menu").hidden = true;
    motion.lost(); seen = -1;
    wake();
    if (sound) tellSound(true);
    app.emu.gameManager.toggleMainLoop(1);
  }
  const goTo = (state) => { motion.forget(); app.emu.gameManager.loadState(state); };
  const toggle = (id, f) => $(id).addEventListener("click", () => { f(); labels(); });
  for (const b of document.querySelectorAll("[data-look]")) b.addEventListener("click", () => setLook(b.dataset.look));
  $("look").addEventListener("click", () => setLook(LOOKS[(LOOKS.indexOf(look) + 1) % 3]));
  toggle("motion", () => { smooth = !smooth; setting("motion", smooth ? "on" : "off"); });
  toggle("fill", () => { fill = !fill; setting("fill", fill ? "on" : "off"); fit(); });
  toggle("lives", () => { lives = !lives; setting("lives", lives ? "on" : "off"); });
  toggle("shield", () => { shield = !shield; setting("shield", shield ? "on" : "off"); });
  toggle("ammo", () => { ammo = !ammo; setting("ammo", ammo ? "on" : "off"); });
  toggle("auto", () => { auto = !auto; setting("auto", auto ? "on" : "off"); });
  toggle("view", () => { mine = !mine; setting("view", mine ? "mine" : "both"); if (shape !== "menu") { shape = app.shape = mine ? "mine" : "level"; fit(); } });
  toggle("sound", () => { sound = !sound; setting("sound", sound ? "on" : "off"); });
  $("pause").addEventListener("click", pause);
  $("resume").addEventListener("click", resume);
  $("save").addEventListener("click", async () => {
    place = app.emu.gameManager.getState().slice();
    $("load").disabled = false;
    try { await keep("place", place); $("note").textContent = "Saved on this device"; } catch { $("note").textContent = "Saved until you close this page: the browser would not store it"; }
  });
  $("load").addEventListener("click", () => { goTo(place); resume(); });
  $("restart").addEventListener("click", () => { goTo(app.menu); resume(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });

  // ---- the player's file
  const problem = (t) => { $("problem").hidden = !t; $("problem").textContent = t || ""; };
  function ready() {
    $("play").textContent = game ? "Start" : "Choose game file";
    $("hint").hidden = !!game;
    $("gameState").textContent = game ? game.name : "";
  }
  $("gameFile").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    problem(); $("gameState").textContent = "Reading the file";
    try {
      game = await Files.find(file.name, new Uint8Array(await file.arrayBuffer()));
      await drop("menu");
      ready();
      keep("game", game).catch(() => { $("gameState").textContent += ". The browser would not store it, so choose it again next time."; });
      navigator.storage?.persist?.().catch(() => {});
    } catch (x) { ready(); problem(x.message); }
    e.target.value = "";
  });
  $("change").addEventListener("click", () => $("gameFile").click());
  $("play").addEventListener("click", () => { if (game) launch(); else $("gameFile").click(); });

  // ---- the emulator
  const script = (src) => new Promise((yes, no) => { const s = document.createElement("script"); s.src = src; s.onload = yes; s.onerror = () => no(new Error("Could not load " + src)); document.head.append(s); });
  const done = (part, text) => { $("done").style.setProperty("--done", part); if (text) $("waitText").textContent = text; };
  async function bytes(url, total) {
    const r = await fetch(url);
    if (!r.ok) throw new Error("Could not load " + url);
    if (!r.body) return new Uint8Array(await r.arrayBuffer());
    const from = r.body.getReader(), parts = [];
    let n = 0;
    for (;;) { const { done: end, value } = await from.read(); if (end) break; parts.push(value); n += value.length; done(0.5 * Math.min(1, n / total)); }
    const out = new Uint8Array(n);
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }
  const CORE = "puae-1";                                       // a saved place only fits the core that made it
  async function launch() {
    problem();
    $("play").disabled = true;
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch {}     // heard with the ring switch on silent
    if (!standalone() && matchMedia("(pointer:coarse)").matches) document.documentElement.requestFullscreen?.({ navigationUI: "hide" }).catch(() => {});
    $("setup").hidden = true;
    $("game").hidden = false;
    document.documentElement.style.overflow = "hidden";
    document.body.style.background = "#000";
    fit();
    try {
      const options = { puae_kickstart: "aros", puae_model: "A1200", puae_crop: "disabled", puae_video_resolution: "lores", puae_video_vresolution: "single", puae_video_aspect: "1:1" };
      const [wasm, menu, kept2] = await Promise.all([bytes("core/puae_libretro.wasm", 29117837), kept("menu"), kept("place")]);
      place = kept2 || null;
      const css = document.createElement("link");
      css.rel = "stylesheet"; css.href = "ejs/emulator.css";
      document.head.append(css);
      for (const f of ["emulator", "nipplejs", "shaders", "storage", "gamepad", "GameManager", "compression"]) await script("ejs/src/" + f + ".js");
      await script("core/puae_libretro.js");
      const runtime = window.EJS_Runtime, P = EmulatorJS.prototype;
      window.EJS_Runtime = (o) => { o.wasmBinary = wasm; return runtime(o); };
      P.downloadGameCore = function () {
        this.defaultCoreOpts = { supportsMouse: true, file: "PUAE/PUAE.opt", settings: options };
        this.extensions = ["lha"]; this.coreName = "puae"; this.saveFileExt = "nvr"; this.repository = "https://github.com/EmulatorJS/libretro-uae"; this.enableMouseLock = false;
        this.initModule(wasm);
      };
      P.checkForUpdates = () => {};
      if (!window.indexedDB) EJS_GameManager.prototype.mountFileSystems = async function () { this.mkdir("/data"); this.mkdir("/data/saves"); };
      P.checkCompression = async (d, m, each) => { if (each) { each("!!notCompressedData", d); return {}; } return { "!!notCompressedData": d }; };
      // Keep each drawn frame readable.
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (t, o) { return getContext.call(this, t, /webgl/.test(t) && this !== canvas ? { ...o, preserveDrawingBuffer: true } : o); };
      done(0.5, "Starting the Amiga");
      const emu = app.emu = window.EJS_emulator = new EmulatorJS("#gamebox", {
        gameUrl: new File([game.data], "ChaosEngine2_AGA.lha"), gameName: "ChaosEngine2", dataPath: "ejs/", system: "puae", startOnLoad: true, threads: false,
        disableLocalStorage: true, disableDatabases: true, color: "#e08a1e", backgroundColor: "#000", defaultControllers: { 0: {}, 1: {}, 2: {}, 3: {} },
        defaultOptions: { ...options, "save-state-location": "browser" },
        buttonOpts: { netplay: false, cheat: false, cacheManager: false, screenshot: false, screenRecord: false, saveSavFiles: false, loadSavFiles: false }, shaders: {},
      });
      emu.on("start", () => {
        emu.canvas.width = FW; emu.canvas.height = FH;
        gl = emu.canvas.getContext("webgl2") || emu.canvas.getContext("webgl");
        emu.setVolume(0);
        boot(menu && menu.core === CORE ? menu.state : null);
      });
    } catch (e) { console.error(e); failed(e.message); }
  }
  function failed(text) {
    $("waitText").textContent = text + " Reload the page to try again.";
    $("done").hidden = true;
  }

  // From power on to the game's own menu, as fast as it goes: once. After that the menu is kept, and comes at once.
  // The menu is known by the words SELECT GAME at its top.
  const LIMIT = 6000, BOOT = 1350;
  function top() { grab(); let h = 0; for (let y = 38; y < 62; ++y) for (let x = 90; x < 230; ++x) h = h * 31 + (picture[y * W + x] & 0xffffff) | 0; return h; }
  const MENU = -2044825240;
  function boot(menu) {
    const gm = app.emu.gameManager;
    if (menu) {
      gm.loadState(menu);
      const from = gm.getFrameNum();
      let tries = 0;
      const t = setInterval(() => { if (Math.abs(gm.getFrameNum() - from) < 6) return; if (locate(1e9 * ++tries)) { clearInterval(t); play(menu); } else if (tries > 60) { clearInterval(t); drop("menu"); boot(null); } }, 50);
      return;
    }
    gm.setFastForwardRatio(0);
    gm.toggleFastForward(1);
    let was = 0, still = 0;
    const t = setInterval(() => {
      const n = gm.getFrameNum();
      done(0.5 + 0.5 * Math.min(1, n / BOOT), "Loading The Chaos Engine 2");
      if (n < 1100) return;                                    // the credits: too soon to look
      const h = top(), there = locate(performance.now());
      if (h !== was) { was = h; still = n; }
      if (there && h === MENU) {
        gm.toggleFastForward(0);
        if (n - still < 6) return;
        clearInterval(t);
        const state = gm.getState().slice();
        keep("menu", { core: CORE, state }).catch(() => {});
        return play(state);
      }
      if (n > LIMIT) { clearInterval(t); gm.toggleFastForward(0); gm.toggleMainLoop(0); return failed("The game did not reach its menu."); }
    }, 120);
  }
  function play(menu) {
    app.menu = menu;
    app.ready = true;
    tellSound(sound);
    $("wait").hidden = true;
    motion.forget();
    fit();
  }

  labels();
  $("home").hidden = !!standalone();
  kept("game").then((d) => { if (d && !game) { game = d; ready(); } });
  if ("serviceWorker" in navigator && /^http/.test(location.protocol) && !/claude/.test(location.hostname)) navigator.serviceWorker.register("sw.js").catch(() => {});
  return Object.assign(app, { locate, setLook, grab, picture, top, motion, gpu, read, heap, held });
})();
window.App = App;

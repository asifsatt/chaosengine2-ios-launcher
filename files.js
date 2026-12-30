// Finds the game in what the player picked: a WHDLoad .lha, or a .zip with one inside.
// Everything happens on the player's own device.
"use strict";
const Files = (() => {
  async function inflate(data) {
    if (!window.DecompressionStream) throw new Error("This browser can't open .zip files. Unzip it in the Files app and choose the .lha inside.");
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const isZip = (d) => d.length > 22 && d[0] === 0x50 && d[1] === 0x4b && d[2] === 3 && d[3] === 4;
  function entries(d) {
    const v = new DataView(d.buffer, d.byteOffset, d.length), list = [];
    let end = d.length - 22;
    while (end >= 0 && end > d.length - 65600 && v.getUint32(end, true) !== 0x06054b50) --end;
    if (end < 0 || v.getUint32(end, true) !== 0x06054b50) throw new Error("That .zip file is damaged.");
    let at = v.getUint32(end + 16, true);
    for (let n = v.getUint16(end + 10, true); n > 0 && at + 46 <= d.length && v.getUint32(at, true) === 0x02014b50; --n) {
      const name = v.getUint16(at + 28, true), local = v.getUint32(at + 42, true), size = v.getUint32(at + 20, true), full = v.getUint32(at + 24, true);
      list.push({
        name: new TextDecoder().decode(d.subarray(at + 46, at + 46 + name)), full,
        read: async () => {
          const from = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true), data = d.subarray(from, from + size);
          return v.getUint16(at0 + 10, true) === 0 ? data : inflate(data);
        },
      });
      const at0 = at;
      at += 46 + name + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    }
    return list;
  }
  // LhA archives keep their files' names in plain text, "-lh5-" and the like in front.
  const isLha = (d) => d.length > 1000 && d[2] === 45 && d[3] === 108 && d[4] === 104 && d[6] === 45;
  const holds = (d, text) => { const c = [...text].map((x) => x.charCodeAt(0)); for (let i = d.indexOf(c[0]); i >= 0; i = d.indexOf(c[0], i + 1)) if (c.every((x, j) => d[i + j] === x)) return true; return false; };

  // One file's bytes to { name, data }, the game to play.
  async function find(name, data, depth = 0) {
    if (isLha(data)) {
      if (holds(data, "ChaosEngine2AGA.slave")) return { name: name.replace(/^.*\//, ""), data: data.slice() };
      if (holds(data, "ChaosEngine2")) throw new Error("That is another version of the game. This page plays the AGA one: ChaosEngine2 … AGA .lha.");
      throw new Error("That .lha holds something else. Choose ChaosEngine2 … AGA .lha, the WHDLoad version.");
    }
    if (!isZip(data) || depth > 2) throw new Error("Choose the WHDLoad version of the game: a file named like ChaosEngine2 … AGA .lha.");
    let problem = new Error("There is no .lha file in that .zip.");
    for (const e of entries(data).filter((e) => /\.(lha|zip)$/i.test(e.name) && !/__MACOSX/.test(e.name) && e.full < 64e6)) try { return await find(e.name, await e.read(), depth + 1); } catch (x) { problem = x; }
    throw problem;
  }
  return { find };
})();

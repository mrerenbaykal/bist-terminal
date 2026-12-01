// Çalışma Masası hesapları ve ortak istek testleri:  node --test tests/test_masa.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const norm = (s) => s.toLocaleUpperCase("tr-TR").replace(/İ/g, "I").replace(/Ş/g, "S").replace(/Ğ/g, "G").replace(/Ü/g, "U").replace(/Ö/g, "O").replace(/Ç/g, "C");
const ctx = { norm, setTimeout, FX_CMD: { USD: "DOLAR", "gram-altin": "ALTIN" }, document: { addEventListener() {} }, window: { addEventListener() {} } };
vm.createContext(ctx);
const NAMES = ["DESK_SHAPES", "DESK_TYPES", "DESK_PANELS", "deskGeometry", "deskFits", "deskSetRatio", "deskNeighbor", "deskSplitFor", "defaultDesk", "normDesk", "deskKind", "deskSymbol", "deskFilter", "deskBatcher", "deskShared"];
vm.runInContext(fs.readFileSync(path.join(__dirname, "../static/masa.js"), "utf8") + `\nObject.assign(this, { ${NAMES.join(", ")} });`, ctx);
const plain = (x) => JSON.parse(JSON.stringify(x)); // vm nesneleri başka ortamdan geldiği için
const shapes = Object.keys(ctx.DESK_SHAPES);

test("her şekilde 5 panel ekranı boşluksuz ve üst üste binmeden doldurur", () => {
  for (const s of shapes) {
    const { rects, splits } = ctx.deskGeometry(s, ctx.DESK_SHAPES[s].ratios);
    assert.equal(rects.length, 5, s);
    assert.equal(splits.length, 4, s);
    assert.ok(Math.abs(rects.reduce((t, r) => t + r.w * r.h, 0) - 1) < 1e-9, s);
    for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) {
      const a = rects[i], b = rects[j];
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      assert.ok(ox < 1e-9 || oy < 1e-9, `${s} ${i}-${j}`);
    }
    assert.ok(ctx.deskFits(s, ctx.DESK_SHAPES[s].ratios), s);
  }
});

test("klasik düzende yön tuşları doğru panele gider", () => {
  const { rects } = ctx.deskGeometry("klasik", ctx.DESK_SHAPES.klasik.ratios);
  const go = (i, k) => ctx.deskNeighbor(rects, i, "Arrow" + k);
  assert.equal(go(0, "Right"), 1);
  assert.equal(go(1, "Left"), 0);
  assert.equal(go(1, "Right"), 2);
  assert.equal(go(2, "Down"), 3);
  assert.equal(go(1, "Down"), 4);
  assert.equal(go(3, "Down"), 4);
  assert.equal(go(4, "Up"), 1);
  assert.equal(go(0, "Left"), -1);
  assert.equal(go(0, "Up"), -1);
});

test("her panele yön tuşlarıyla ulaşılır", () => {
  for (const s of shapes) {
    const { rects } = ctx.deskGeometry(s, ctx.DESK_SHAPES[s].ratios);
    for (let from = 0; from < 5; from++) {
      const seen = new Set([from]), q = [from];
      while (q.length) {
        const i = q.pop();
        for (const k of ["Left", "Right", "Up", "Down"]) {
          const n = ctx.deskNeighbor(rects, i, "Arrow" + k);
          if (n >= 0 && !seen.has(n)) { seen.add(n); q.push(n); }
        }
      }
      assert.equal(seen.size, 5, `${s} ${from}`);
    }
  }
});

test("boyutlandırma panele en yakın bölmeyi seçer", () => {
  assert.equal(ctx.deskSplitFor("klasik", 0, "x"), 0);
  assert.equal(ctx.deskSplitFor("klasik", 0, "y"), -1);
  assert.equal(ctx.deskSplitFor("klasik", 1, "x"), 2);
  assert.equal(ctx.deskSplitFor("klasik", 1, "y"), 1);
  assert.equal(ctx.deskSplitFor("klasik", 2, "y"), 3);
  assert.equal(ctx.deskSplitFor("klasik", 4, "x"), 0);
  assert.equal(ctx.deskSplitFor("sutun", 2, "y"), -1);
});

test("hiçbir panel kullanılamayacak kadar küçülmez", () => {
  for (const s of shapes) {
    for (let i = 0; i < 4; i++) for (const v of [-5, 0, 1, 5]) {
      const r = ctx.deskSetRatio(s, ctx.DESK_SHAPES[s].ratios, i, v);
      assert.ok(ctx.deskFits(s, r), `${s} ${i} ${v}`);
    }
    assert.equal(ctx.deskSetRatio(s, ctx.DESK_SHAPES[s].ratios, 0, NaN), ctx.DESK_SHAPES[s].ratios);
  }
});

test("varsayılan düzenler düzeltmeden değişmeden geçer, her panel türü tanımlıdır", () => {
  const d = plain(ctx.defaultDesk());
  assert.deepEqual(plain(ctx.normDesk(d)), d);
  assert.equal(JSON.stringify(ctx.normDesk(d)), JSON.stringify(d)); // alan sırası da aynı: gereksiz yeniden çizim olmaz
  for (const l of d.layouts) assert.equal(l.panels.length, 5);
  assert.deepEqual(Object.keys(ctx.DESK_PANELS).sort(), plain(ctx.DESK_TYPES).sort());
});

test("bozuk kayıt sunucunun kabul edeceği düzene çevrilir", () => {
  for (const bad of [null, undefined, 5, "x", {}, { layouts: [] }, { layouts: [null] }, { layouts: [{}] }]) assert.equal(ctx.normDesk(bad).layouts.length, 3);
  const d = plain(ctx.normDesk({ active: 99, layouts: Array.from({ length: 12 }, () => ({
    name: " ".repeat(5) + "😀".repeat(40), shape: "constructor", symbol: "", ratios: [0.1, 0.1, 0.1, 0.1],
    panels: [{ type: "yok", linked: "x", symbol: 5, period: "10y" }, null, {}, { type: "kur", linked: false, symbol: "USD" }, {}, {}, {}],
  })) }));
  assert.deepEqual([d.layouts.length, d.active], [8, 7]);
  const l = d.layouts[0];
  assert.equal(Array.from(l.name).length, 24); // emoji ortadan bölünmez
  assert.equal(l.shape, "klasik");
  assert.equal(l.symbol, "THYAO");
  assert.deepEqual(l.ratios, plain(ctx.DESK_SHAPES.klasik.ratios));
  assert.equal(l.panels.length, 5);
  assert.deepEqual(l.panels[3], { type: "kur", linked: false, symbol: "USD", period: "6mo" });
});

test("yazılan metin doğru sembole çevrilir", () => {
  const cases = { thyao: "THYAO", " thyao.is ": "THYAO", dolar: "USD", altın: "gram-altin", "GRAM-ALTIN": "gram-altin", brent: "BRENT", xu100: "XU100", "a b": "", "<b>": "", "": "" };
  for (const [k, v] of Object.entries(cases)) assert.equal(ctx.deskSymbol(k), v, k);
  assert.deepEqual(["USD", "XU100", "XBANK", "THYAO", "gram-altin"].map(ctx.deskKind), ["fx", "index", "index", "stock", "fx"]);
});

test("aramada adı uyan, açıklaması uyandan önce gelir", () => {
  const items = Object.entries(ctx.DESK_PANELS).map(([value, p]) => ({ value, label: p.name, desc: p.desc }));
  const first = (q) => ctx.deskFilter(items, q)[0]?.value;
  assert.deepEqual([first("kur"), first("özet"), first("portföy"), first("yükselen")], ["kur", "ozet", "portfoy", "piyasa"]);
  assert.equal(ctx.deskFilter(items, "").length, items.length);
  assert.equal(ctx.deskFilter(items, "qqq").length, 0);
});

test("aynı anda istenen fiyatlar tek istekte toplanır ve süresi dolana kadar saklanır", async () => {
  const calls = [];
  let t = 0;
  const b = ctx.deskBatcher(async (s) => { calls.push([...s]); return s.map((symbol) => ({ symbol, last: 1 })); }, { wait: 1, ttl: 100, now: () => t });
  const [x, y] = await Promise.all([b.get(["A", "B"]), b.get(["B", "C"])]);
  assert.deepEqual(calls, [["A", "B", "C"]]);
  assert.deepEqual([x[1].symbol, y[0].symbol, y[1].symbol], ["B", "B", "C"]);
  await b.get(["A"]);
  assert.equal(calls.length, 1);
  t = 101;
  await b.get(["A"]);
  assert.deepEqual(calls[1], ["A"]);
  assert.equal((await b.get([])).length, 0);
});

test("60'tan çok sembol ayrı isteklere bölünür", async () => {
  const sizes = [];
  const b = ctx.deskBatcher(async (s) => { sizes.push(s.length); return s.map((symbol) => ({ symbol, last: 1 })); }, { wait: 1 });
  const all = Array.from({ length: 130 }, (_, i) => "S" + i);
  const rows = await b.get(all);
  assert.deepEqual(sizes, [60, 60, 10]);
  assert.deepEqual(plain(rows.map((r) => r.symbol)), all);
});

test("alınamayan veri saklanmaz ve uydurulmaz", async () => {
  let n = 0;
  const b = ctx.deskBatcher(async () => { n++; if (n === 1) throw new Error("kesildi"); return n === 2 ? [] : [{ symbol: "A", last: 5 }]; }, { wait: 1 });
  await assert.rejects(b.get(["A"]), /kesildi/);
  const miss = (await b.get(["A"]))[0];
  assert.deepEqual([miss.last, miss.error], [undefined, "Veri alınamadı"]);
  assert.equal((await b.get(["A"]))[0].last, 5);

  let k = 0;
  const s = ctx.deskShared(async (u) => { k++; if (k === 1) throw new Error("hata"); return u + k; });
  const both = await Promise.allSettled([s.get("/x"), s.get("/x")]);
  assert.deepEqual([k, both[0].status, both[1].status], [1, "rejected", "rejected"]);
  assert.equal(await s.get("/x"), "/x2");
  assert.equal(await s.get("/x"), "/x2");
});

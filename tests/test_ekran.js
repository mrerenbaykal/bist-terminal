// Ekran yardımcıları testleri:  node --test tests/test_ekran.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ctx = { fmt: (v, d) => v.toFixed(d).replace(".", ","), document: { addEventListener() {} }, window: { addEventListener() {} }, esc, COUNTRY: { TR: "Türkiye", US: "ABD", EU: "Euro Bölgesi", DE: "Almanya", GB: "İngiltere", CN: "Çin", JP: "Japonya" } };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, "../static/ekran.js"), "utf8") + "\nthis.countryCode = countryCode; this.flashCls = flashCls; this.dailySummary = dailySummary; this.watchSummary = watchSummary; Object.assign(this, { symbolProblems, symbolRows, checkSymbols, requireSymbol, openTyped });", ctx);

test("ülke hem kod hem ad olarak tanınır", () => {
  const cases = { TR: "TR", "Türkiye": "TR", ABD: "US", "Birleşik Krallık": "GB", "İngiltere": "GB", "Çin": "CN", Japonya: "JP", Almanya: "DE", "Euro Bölgesi": "EU" };
  for (const [k, v] of Object.entries(cases)) assert.equal(ctx.countryCode(k), v, k);
  for (const k of Object.values(cases)) assert.match(ctx.countryHtml(k), /<svg class="flag"/);
  assert.doesNotMatch(ctx.countryHtml("<b>Mars</b>"), /<svg|<b>/);
});

test("önem etiketleri", () => {
  assert.match(ctx.importanceHtml("low"), /Az değerli/);
  assert.match(ctx.importanceHtml("mid"), /Orta değerli/);
  assert.match(ctx.importanceHtml("HIGH"), /Yüksek değerli/);
  assert.doesNotMatch(ctx.importanceHtml("bilinmeyen"), /değerli/);
});

test("parlama: ilk değer ve aynı değer parlamaz, artış yeşil, düşüş kırmızı", () => {
  const seq = [10, 10, 11, 10.5, null, 10.5, 12].map((v) => ctx.priceMove("t", "THYAO", v));
  assert.deepEqual(seq, [0, 0, 1, -1, 0, 0, 1]);
  assert.equal(ctx.priceMove("baska", "THYAO", 99), 0);
  assert.equal(ctx.flashCls(1), " fl-up");
  assert.equal(ctx.flashCls(-1), " fl-dn");
  assert.equal(ctx.flashCls(0), "");
});

test("AI metni HTML çalıştıramaz, yalnızca izinli biçim uygulanır", () => {
  const html = ctx.aiHtml("## Özet\n**kalın** <script>x</script>\n- <img src=x onerror=alert(1)>\n- iki\nson");
  assert.equal(html, "<h3 class=\"h3\">Özet</h3><p><b>kalın</b> &lt;script&gt;x&lt;/script&gt;</p><ul><li>&lt;img src=x onerror=alert(1)&gt;</li><li>iki</li></ul><p>son</p>");
});

test("logo: geçersiz sembol için istek atılmaz", () => {
  assert.match(ctx.logoHtml("THYAO"), /src="\/api\/logo\/THYAO"/);
  assert.doesNotMatch(ctx.logoHtml('"><img'), /<img/);
});

test("performans: çizgi aç/kapat, en az biri açık kalır", () => {
  const all = ["portfolio", "xu100", "usd", "gold", "inflation"], same = (a, b) => assert.deepEqual([...a], b);
  same(ctx.togglePerf(all, ["portfolio", "xu100"], "xu100"), ["portfolio"]);
  same(ctx.togglePerf(all, ["portfolio"], "portfolio"), ["portfolio"]);
  same(ctx.togglePerf(all, ["gold"], "portfolio"), ["portfolio", "gold"]);
  const store = (v) => { ctx.localStorage = { getItem: () => v }; };
  store(null); same(ctx.perfSelection(all), ["portfolio", "xu100"]);
  store('["usd","gold","yok"]'); same(ctx.perfSelection(all), ["usd", "gold"]);
  store("bozuk{"); same(ctx.perfSelection(all), ["portfolio", "xu100"]);
  store('["gold"]'); same(ctx.perfSelection(["portfolio", "xu100"]), ["portfolio"]);
});

test("performans: ikili kıyas metni", () => {
  const names = { portfolio: "Portföy", xu100: "BIST 100", usd: "USD/TRY" }, v = { portfolio: 14.1, xu100: -1.5, usd: 19.7 }, f = (k) => v[k];
  assert.equal(ctx.perfPairText(["portfolio", "xu100"], names, f), "Portföy, BIST 100 karşısında 15,6 puan önde");
  assert.equal(ctx.perfPairText(["portfolio", "usd"], names, f), "Portföy, USD/TRY karşısında 5,6 puan geride");
  assert.equal(ctx.perfPairText(["portfolio"], names, f), "");
  assert.equal(ctx.perfPairText(["portfolio", "xu100", "usd"], names, f), "");
  assert.equal(ctx.perfPairText(["portfolio", "xu100"], names, () => null), "");
});

test("günlük özet: fiyatı olmayan pozisyon toplama katılmaz", () => {
  const pf = [{ symbol: "A", qty: 10, cost: 900 }, { symbol: "B", qty: 5, cost: 500 }, { symbol: "A", qty: 100, cost: 150, type: "fund" }, { symbol: "C", qty: 1, cost: 40 }];
  const s = ctx.dailySummary(pf, { A: { last: 110, change: 10 }, B: { last: null, change: 3 }, "F:A": { last: 2, pct: 100 }, C: { last: 50 } });
  assert.deepEqual([s.count, s.priced, s.dayKnown], [4, 3, 2]);
  assert.deepEqual([s.value, s.cost, s.day, s.dayBase], [1350, 1090, 200, 1100]); // C'nin günlük değişimi yok: yalnızca değere girer
  assert.ok(Math.abs(s.dayPct - 200 / 11) < 1e-9);
  assert.equal(ctx.dailySummary([], {}).dayPct, null);
});

test("izleme özeti: veri olmayan hisse sayılmaz, en büyük hareket yönünden bağımsız seçilir", () => {
  const w = ctx.watchSummary([{ symbol: "A", last: 1, pct: 2 }, { symbol: "B", last: 1, pct: -5 }, { symbol: "C", last: 1, pct: 0 }, { symbol: "D", error: "yok" }, undefined]);
  assert.deepEqual([w.known, w.up, w.down, w.top.symbol], [3, 1, 1, "B"]);
  assert.equal(ctx.watchSummary([]).top, null);
});

const plain = (x) => JSON.parse(JSON.stringify(x)); // vm nesneleri başka ortamdan gelir
const fakeCheck = (status) => async (url) => {
  const q = new URL(url, "http://x").searchParams, kind = q.get("kind");
  return q.get("symbols").split(",").map((symbol) => ({ symbol, kind: kind === "auto" ? "stock" : kind, status: status(symbol, kind) }));
};

test("olmayan sembol elenir, geçerli olanlar kalır, mesaj açık olur", async () => {
  ctx.api = fakeCheck((s) => ({ THYAO: "ok", KESIK: "unknown" })[s] || "missing");
  const r = plain(await ctx.checkSymbols(["THYAO", "YOKBO", "ASDFG", "KESIK"]));
  assert.deepEqual(r.ok, ["THYAO"]);
  assert.equal(r.error, "YOKBO, ASDFG: böyle kağıtlar yok, eklenmedi\nKESIK şu an kontrol edilemedi, eklenmedi. Birazdan tekrar dene.");
  assert.equal((await ctx.checkSymbols(["YOKBO"])).error, "YOKBO: böyle bir kağıt yok, eklenmedi");
  await assert.rejects(ctx.requireSymbol("YOKBO"), (e) => e.symbol === "YOKBO" && /böyle bir kağıt yok/.test(e.message));
  await assert.rejects(ctx.requireSymbol("AFA", (s) => ({ kind: "stock", sym: s })), /FONAL/);
  await ctx.requireSymbol("THYAO");
});

test("bağlantı yoksa ya da yanıt eksikse sembole yok denmez ama eklenmez", async () => {
  for (const api of [async () => { throw new Error("kesik"); }, async () => []]) {
    ctx.api = api;
    const r = plain(await ctx.checkSymbols(["THYAO"]));
    assert.deepEqual([r.ok.length, r.rows[0].status], [0, "unknown"]);
    assert.ok(!/böyle bir/.test(r.error));
  }
});

test("türler ayrı sorulur, takma ad kullanıcının yazdığı gibi döner, uzun liste bölünür", async () => {
  const urls = [];
  const check = fakeCheck(() => "ok");
  ctx.api = (u) => { urls.push(u); return check(u); };
  const r = plain(await ctx.checkSymbols(["ALTIN", "THYAO"], (s) => (s === "ALTIN" ? { kind: "fx", sym: "gram-altin" } : { kind: "stock", sym: s })));
  assert.deepEqual(r.ok, ["ALTIN", "THYAO"]);
  assert.equal(urls.length, 2);
  urls.length = 0;
  assert.equal((await ctx.checkSymbols(Array.from({ length: 250 }, (_, i) => "S" + i))).ok.length, 250);
  assert.equal(urls.length, 3);
});

test("olmayan hisse sayfası açılmaz; kontrol edilemeyen açılır; bu arada başka sayfaya geçilmişse dokunulmaz", async () => {
  const opened = [];
  ctx.current = { view: "ana", symbol: null };
  ctx.go = (v, s) => opened.push(s);
  ctx.api = fakeCheck((s) => (s === "YOKBO" ? "missing" : s === "KESIK" ? "unknown" : "ok"));
  await assert.rejects(ctx.openTyped("YOKBO"), /böyle bir kağıt yok, açılmadı/);
  await ctx.openTyped("THYAO", "mali");
  await ctx.openTyped("KESIK");
  const late = ctx.openTyped("GARAN");
  ctx.current.view = "portfoy";
  await late;
  assert.deepEqual(opened, ["THYAO", "KESIK"]);
  assert.equal(ctx.current.stockTab, "mali");
});

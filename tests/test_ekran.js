// Ekran yardımcıları testleri:  node --test tests/test_ekran.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ctx = { fmt: (v, d) => v.toFixed(d).replace(".", ","), document: { addEventListener() {} }, esc, COUNTRY: { TR: "Türkiye", US: "ABD", EU: "Euro Bölgesi", DE: "Almanya", GB: "İngiltere", CN: "Çin", JP: "Japonya" } };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, "../static/ekran.js"), "utf8") + "\nthis.countryCode = countryCode; this.flashCls = flashCls;", ctx);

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

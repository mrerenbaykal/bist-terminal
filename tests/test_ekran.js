// Ekran yardımcıları testleri:  node --test tests/test_ekran.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ctx = { document: { addEventListener() {} }, esc, COUNTRY: { TR: "Türkiye", US: "ABD", EU: "Euro Bölgesi", DE: "Almanya", GB: "İngiltere", CN: "Çin", JP: "Japonya" } };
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

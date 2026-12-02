// Dağılım halkası testleri:  node --test tests/test_dagilim.js
const test = require("node:test");
const assert = require("node:assert/strict");
const { dilimler, halkaYolu, halkaHtml } = require("../static/dagilim.js");

test("yüzdeler grubun kendi toplamına göre hesaplanır", () => {
  const ds = dilimler([{ symbol: "BIMAS", value: 145 }, { symbol: "TUPRS", value: 855 }, { symbol: "X", value: null }]);
  assert.deepEqual(ds.map((d) => [d.label, +d.pct.toFixed(1), d.color]), [["TUPRS", 85.5, "var(--d1)"], ["BIMAS", 14.5, "var(--d2)"]]);
});

test("beşten fazla varlık Diğer diliminde toplanır, toplam %100 kalır", () => {
  const ds = dilimler([1, 2, 3, 4, 5, 6, 7].map((v) => ({ symbol: "S" + v, value: v })));
  assert.equal(ds.length, 6);
  assert.equal(ds[5].label, "Diğer (2)");
  assert.equal(ds[5].value, 3);
  assert.equal(ds[5].color, "var(--gray)");
  assert.ok(Math.abs(ds.reduce((s, d) => s + d.pct, 0) - 100) < 1e-9);
  assert.equal(new Set(ds.map((d) => d.color)).size, 6);
});

test("boş ya da değersiz grup dilim üretmez", () => {
  assert.deepEqual(dilimler([]), []);
  assert.deepEqual(dilimler([{ symbol: "A", value: 0 }]), []);
});

test("yarım halkadan büyük dilim büyük yay bayrağıyla çizilir", () => {
  assert.match(halkaYolu(56, 54, 36, 0, 4), /A54 54 0 1 1/);
  assert.match(halkaYolu(56, 54, 36, 0, 1), /A54 54 0 0 1/);
});

test("tek varlık tam halka olur ve sembol kaçışlanır", () => {
  const html = halkaHtml("Fon", 20, dilimler([{ symbol: "<A>", value: 5 }]), (v) => v.toFixed(1), (s) => String(s).replace(/</g, "&lt;").replace(/>/g, "&gt;"));
  assert.equal((html.match(/<path /g) || []).length, 1);
  assert.equal((html.match(/M/g) || []).length >= 2, true);
  assert.ok(!html.includes("<A>"));
  assert.match(html, /%100\.0/);
});

// İçe aktarma testleri:  node --test tests/test_veri.js
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseTrNum, parseTrDate, parsePortfolioCsv, mergePositions, findListName, cleanListName } = require("../static/veri.js");

test("sayılar: adet ve fiyat", () => {
  assert.equal(parseTrNum("1.000", { qty: true }), 1000); // eski hata: 1
  assert.equal(parseTrNum("1.000"), null); // fiyatta belirsiz: tahmin edilmez
  assert.equal(parseTrNum("1.285,50"), 1285.5);
  assert.equal(parseTrNum("1,285.50"), 1285.5);
  assert.equal(parseTrNum("285.50"), 285.5);
  assert.equal(parseTrNum("0.123", { qty: true }), 0.123);
  assert.equal(parseTrNum("1.234", { dotDecimal: true }), 1.234);
  for (const bad of ["", "abc", "12abc", "-5", "1..2", "1,2,3", null, undefined, "1e5"]) assert.equal(parseTrNum(bad), null, String(bad));
});

test("uygulamanın kendi CSV'si aynı portföyü verir", () => {
  const csv = '\uFEFFSembol;Tur;Miktar;BirimMaliyet;ToplamMaliyet;SonFiyat\n"TUPRS";"stock";100;250,0000;25000,00;332,0000\n"AFA";"fund";1000;1,2000;1200,00;1,2378';
  const { rows, errors } = parsePortfolioCsv(csv);
  assert.deepEqual(errors, []);
  assert.deepEqual(rows, [{ symbol: "TUPRS", qty: 100, cost: 25000, type: "stock" }, { symbol: "AFA", qty: 1000, cost: 1200, type: "fund" }]);
});

test("FONET ve KODAL başlık sanılmaz, gerçek başlık atlanır", () => {
  assert.equal(parsePortfolioCsv("FONET;100;3,50").rows[0].symbol, "FONET");
  assert.deepEqual(parsePortfolioCsv("Sembol;Adet;Maliyet\nFONET;100;3,50\nKODAL;5;2,00").rows.map((r) => r.symbol), ["FONET", "KODAL"]);
});

test("okunamayan satır sessizce geçilmez", () => {
  const { rows, errors } = parsePortfolioCsv("THYAO;100;285,50\nASELS;x;10\nAFA;10;1.234;fund\nGARAN;5;100;opsiyon");
  assert.deepEqual(rows.map((r) => r.symbol), ["THYAO"]);
  assert.equal(errors.length, 3);
  assert.match(errors[0], /^2\. satır/);
});

test("virgüllü dosya, tırnaklı alanlar", () => {
  assert.deepEqual(parsePortfolioCsv('THYAO,"1,000",285.50').rows, [{ symbol: "THYAO", qty: 1000, cost: 285500, type: "stock" }]);
});

test("birleştirme girdileri değiştirmez", () => {
  const base = [{ symbol: "THYAO", qty: 10, cost: 100 }];
  assert.deepEqual(mergePositions(base, [{ symbol: "THYAO", qty: 5, cost: 80, type: "stock" }])[0], { symbol: "THYAO", qty: 15, cost: 180 });
  assert.equal(base[0].qty, 10);
});

test("liste adları", () => {
  assert.equal(findListName({ "Temettü": [], "İştirak": [] }, "temettü"), "Temettü");
  assert.equal(findListName({ "İştirak": [] }, "iştirak"), "İştirak");
  assert.equal(findListName({}, "constructor"), null);
  for (const bad of ["constructor", "__proto__", "Prototype", "  "]) assert.equal(cleanListName(bad), null);
  assert.equal(cleanListName("  Uzun   vade "), "Uzun vade");
});

test("tarih: gün.ay.yıl okunur, takvimde olmayan ya da belirsiz tarih okunmaz", () => {
  const ok = { "5.11.2026": "2026-11-05", "05/11/2026": "2026-11-05", " 2026-11-05 ": "2026-11-05", "29.02.2024": "2024-02-29" };
  for (const [k, v] of Object.entries(ok)) assert.equal(parseTrDate(k), v, k);
  for (const bad of ["31.02.2026", "29.02.2026", "13.13.2026", "00.01.2026", "5.11.26", "11.2026", "bugün", "", null, "2026-2-5", "0026-01-01"]) assert.equal(parseTrDate(bad), null, String(bad));
});

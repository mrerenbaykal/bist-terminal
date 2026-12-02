// İşlem formu ve komut testleri:  node --test tests/test_islem.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { parseTrNum, parseTrDate } = require("../static/veri.js");

const norm = (s) => s.toLocaleUpperCase("tr-TR").replace(/İ/g, "I");
const ctx = { parseTrNum, parseTrDate, norm, fmt: String, state: {}, current: { view: "ana" }, window: { dispatchEvent() {} }, Event: class {}, toast() {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, "../static/islem.js"), "utf8")
  + "\nObject.assign(this, { readTrade, cmdBuy, cmdSell, todayIso }); this.setDialog = (f) => { tradeDialog = f; };", ctx);
const plain = (x) => JSON.parse(JSON.stringify(x));
const base = { type: "al", kind: "stock", symbol: "thyao.is", qty: "1.000", price: "1.285,50", fee: "", date: "05.11.2026" };

test("işlem metinleri doğru okunur", () => {
  ctx.Date = class extends Date { toLocaleDateString() { return "2026-12-01"; } };
  assert.deepEqual(plain(ctx.readTrade(base)), { type: "al", kind: "stock", symbol: "THYAO", qty: 1000, price: 1285.5, fee: 0, date: "2026-11-05" });
  assert.deepEqual(plain(ctx.readTrade({ ...base, type: "bedelsiz", price: "abc", fee: "9" })), { type: "bedelsiz", kind: "stock", symbol: "THYAO", qty: 1000, price: 0, fee: 0, date: "2026-11-05" });
  assert.equal(ctx.readTrade({ ...base, type: "acilis", date: "", price: "0" }).date, null);
});

test("belirsiz ya da eksik bilgi kaydedilmez", () => {
  const bad = [{ price: "1.234" }, { price: "" }, { price: "0" }, { qty: "" }, { qty: "0" }, { qty: "-5" }, { fee: "x" }, { date: "" }, { date: "31.02.2026" }, { date: "02.12.2026" }, { symbol: " " }];
  for (const b of bad) assert.throws(() => ctx.readTrade({ ...base, ...b }), undefined, JSON.stringify(b));
});

test("SAT: fiyat yazılmadıysa uydurulmaz, pencerede sorulur", async () => {
  const sent = [], asked = [];
  ctx.api = async (url, o) => { sent.push([url, JSON.parse(o.body)]); return { portfolio: ctx.state.portfolio, transactions: [] }; };
  ctx.go = () => {};
  ctx.setDialog(async (v) => { asked.push(plain(v)); return false; });
  ctx.state.portfolio = [{ symbol: "THYAO", qty: 100, cost: 1, type: "stock" }, { symbol: "AFA", qty: 7, cost: 1, type: "fund" }];
  await ctx.cmdSell(false, ["thyao", "40"]);
  await ctx.cmdSell(false, ["THYAO"]);
  await ctx.cmdSell(false, ["AFA"]);
  assert.deepEqual([sent.length, asked.map((x) => [x.symbol, x.kind, x.qty])], [0, [["THYAO", "stock", 40], ["THYAO", "stock", 100], ["AFA", "fund", 7]]]);
  await ctx.cmdSell(false, ["THYAO", "40", "330,50", "01.11.2026"]);
  assert.deepEqual(sent[0], ["/api/trades", { type: "sat", kind: "stock", symbol: "THYAO", qty: 40, price: 330.5, fee: 0, date: "2026-11-01" }]);
  await assert.rejects(ctx.cmdSell(false, ["YOK", "1", "1"]), /portföyde yok/);
  await assert.rejects(ctx.cmdSell(true, ["THYAO", "1", "1"]), /portföyde yok/); // FONSAT hisse satmaz
  assert.equal(sent.length, 1);
});

test("AL: yeni sembol önce kontrol edilir, eldeki edilmez, tarih yoksa bugün", async () => {
  const sent = [], checked = [];
  ctx.api = async (url, o) => { sent.push(JSON.parse(o.body)); return { portfolio: [], transactions: [{ symbol: "THYAO", kind: "stock" }] }; };
  ctx.requireSymbol = async (s) => { checked.push(s); if (s === "YOKBO") throw new Error("yok"); };
  ctx.state.transactions = [{ symbol: "THYAO", kind: "stock" }];
  await ctx.cmdBuy(false, ["thyao", "10", "300"]);
  await ctx.cmdBuy(true, ["afa", "1000", "1,23", "5.11.2026"]);
  await assert.rejects(ctx.cmdBuy(false, ["YOKBO", "1", "1"]));
  await assert.rejects(ctx.cmdBuy(false, ["THYAO", "10"]), /Örnek/);
  assert.deepEqual(checked, ["AFA", "YOKBO"]);
  assert.deepEqual(sent.map((t) => [t.symbol, t.kind, t.date]), [["THYAO", "stock", "2026-12-01"], ["AFA", "fund", "2026-11-05"]]);
});

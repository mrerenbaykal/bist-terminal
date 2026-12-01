// EB Terminal - Çalışma Masası: 5 panelli, klavyeyle kullanılabilen, düzenleri kaydedilen sayfa
// 1) Düzen hesapları (ekrandan bağımsız, tests/test_masa.js ile test edilir)
// 2) Ortak veri istekleri   3) Panel türleri   4) Ekran   5) Seçim penceresi   6) Klavye ve fare

// ============================================================ 1. DÜZEN HESAPLARI
// Ağaç: yaprak = panel yeri (0-4), bölme = [oran sırası, yön, ilk, ikinci]. "x": yan yana, "y": alt alta
const DESK_SHAPES = {
  klasik: { name: "Klasik", desc: "Solda liste, ortada büyük panel", ratios: [0.24, 0.66, 0.68, 0.5], tree: [0, "x", 0, [1, "y", [2, "x", 1, [3, "y", 2, 3]], 4]] },
  buyuk: { name: "Büyük + 4", desc: "Solda büyük panel, sağda 2×2", ratios: [0.5, 0.5, 0.5, 0.5], tree: [0, "x", 0, [1, "x", [2, "y", 1, 2], [3, "y", 3, 4]]] },
  ikiuc: { name: "2 + 3", desc: "Üstte 2, altta 3 panel", ratios: [0.5, 0.5, 1 / 3, 0.5], tree: [0, "y", [1, "x", 0, 1], [2, "x", 2, [3, "x", 3, 4]]] },
  sutun: { name: "5 sütun", desc: "Yan yana 5 panel", ratios: [0.2, 0.25, 1 / 3, 0.5], tree: [0, "x", 0, [1, "x", 1, [2, "x", 2, [3, "x", 3, 4]]]] },
};
const DESK_TYPES = ["grafik", "izleme", "ozet", "mali", "kap", "portfoy", "alarm", "kur", "piyasa", "takvim"];
const DESK_PERIODS = ["1d", "5d", "1mo", "3mo", "6mo", "1y", "5y"];
const DESK_FX_NAMES = { USD: "USD/TRY", EUR: "EUR/TRY", GBP: "GBP/TRY", "gram-altin": "Gram Altın", "ceyrek-altin": "Çeyrek Altın", "ons-altin": "Ons Altın", "gram-gumus": "Gram Gümüş", BRENT: "Brent Petrol", WTI: "WTI Petrol" };
const DESK_FX = Object.keys(DESK_FX_NAMES);
const DESK_MAX = 8, DESK_MIN_W = 0.1, DESK_MIN_H = 0.15;

function deskGeometry(shape, ratios) {
  const rects = [], splits = [];
  (function walk(node, x, y, w, h) {
    if (typeof node === "number") { rects[node] = { x, y, w, h }; return; }
    const [i, dir, a, b] = node, r = ratios[i];
    splits[i] = { i, dir, x, y, w, h };
    if (dir === "x") { walk(a, x, y, w * r, h); walk(b, x + w * r, y, w * (1 - r), h); }
    else { walk(a, x, y, w, h * r); walk(b, x, y + h * r, w, h * (1 - r)); }
  })(DESK_SHAPES[shape].tree, 0, 0, 1, 1);
  return { rects, splits };
}
const deskFits = (shape, ratios) => ratios.every((r) => r >= 0.1 && r <= 0.9)
  && deskGeometry(shape, ratios).rects.every((r) => r.w >= DESK_MIN_W - 1e-9 && r.h >= DESK_MIN_H - 1e-9);

// Bölmeyi istenen orana taşır; panel çok küçülecekse sığan en yakın yerde durur
function deskSetRatio(shape, ratios, i, value) {
  const at = (v) => ratios.map((r, j) => (j === i ? v : r));
  const want = Math.max(0.1, Math.min(0.9, value));
  if (!Number.isFinite(want)) return ratios;
  if (deskFits(shape, at(want))) return at(want);
  let ok = ratios[i], bad = want;
  for (let k = 0; k < 14; k++) { const mid = (ok + bad) / 2; if (deskFits(shape, at(mid))) ok = mid; else bad = mid; }
  return at(ok);
}

// Ok yönündeki en yakın komşu (eşit uzaklıkta ortak kenarı en uzun olan); yoksa -1
function deskNeighbor(rects, from, key) {
  const horiz = key === "ArrowLeft" || key === "ArrowRight", fwd = key === "ArrowRight" || key === "ArrowDown";
  const P = horiz ? ["x", "w", "y", "h"] : ["y", "h", "x", "w"], a = rects[from];
  let best = -1, bestD = Infinity, bestO = 0;
  rects.forEach((b, i) => {
    if (i === from) return;
    const d = fwd ? b[P[0]] - (a[P[0]] + a[P[1]]) : a[P[0]] - (b[P[0]] + b[P[1]]);
    const o = Math.min(a[P[2]] + a[P[3]], b[P[2]] + b[P[3]]) - Math.max(a[P[2]], b[P[2]]);
    if (d < -1e-6 || o < 1e-6) return;
    if (d < bestD - 1e-6 || (Math.abs(d - bestD) <= 1e-6 && o > bestO + 1e-6)) { best = i; bestD = d; bestO = o; }
  });
  return best;
}

// Panele en yakın, verilen eksendeki bölme; yoksa -1
function deskSplitFor(shape, slot, dir) {
  const path = (node) => {
    if (typeof node === "number") return node === slot ? [] : null;
    const p = path(node[2]) || path(node[3]);
    return p && [node, ...p];
  };
  const hit = path(DESK_SHAPES[shape].tree).filter((n) => n[1] === dir).pop();
  return hit ? hit[0] : -1;
}

const deskPanel = (type, o = {}) => ({ type, linked: true, symbol: "THYAO", period: "6mo", ...o });
function defaultDesk() {
  const L = (name, shape, panels) => ({ name, shape, symbol: "THYAO", ratios: DESK_SHAPES[shape].ratios.slice(), panels });
  const fixed = (symbol) => deskPanel("grafik", { linked: false, symbol });
  return { active: 0, layouts: [
    L("Günlük", "klasik", ["izleme", "grafik", "ozet", "kap", "portfoy"].map((t) => deskPanel(t))),
    L("Analiz", "buyuk", ["grafik", "ozet", "mali", "kap", "piyasa"].map((t) => deskPanel(t))),
    L("Grafikler", "ikiuc", [deskPanel("grafik"), fixed("XU100"), fixed("USD"), fixed("XBANK"), fixed("gram-altin")]),
  ] };
}

// Kayıtlı düzeni düzeltir. Sınırlar server.py'deki Desk ile aynı olmalı: geçersiz tek alan bütün kaydı durdurur.
function normDesk(raw) {
  const def = defaultDesk();
  if (!raw || !Array.isArray(raw.layouts)) return def;
  const sym = (s) => (typeof s === "string" && s.length >= 1 && s.length <= 20 ? s : "THYAO");
  const layouts = raw.layouts.filter((l) => l && Array.isArray(l.panels)).slice(0, DESK_MAX).map((l) => {
    const shape = Object.hasOwn(DESK_SHAPES, l.shape) ? l.shape : "klasik";
    const ok = Array.isArray(l.ratios) && l.ratios.length === 4 && l.ratios.every((r) => typeof r === "number" && Number.isFinite(r)) && deskFits(shape, l.ratios);
    return {
      name: (typeof l.name === "string" && Array.from(l.name.trim()).slice(0, 24).join("").trim()) || "Düzen", shape, symbol: sym(l.symbol),
      ratios: (ok ? l.ratios : DESK_SHAPES[shape].ratios).slice(),
      panels: Array.from({ length: 5 }, (_, i) => {
        const p = l.panels[i] || {};
        return { type: DESK_TYPES.includes(p.type) ? p.type : def.layouts[0].panels[i].type, linked: p.linked !== false,
          symbol: sym(p.symbol), period: DESK_PERIODS.includes(p.period) ? p.period : "6mo" };
      }),
    };
  });
  if (!layouts.length) return def;
  return { active: Number.isInteger(raw.active) ? Math.max(0, Math.min(layouts.length - 1, raw.active)) : 0, layouts };
}

const deskKind = (s) => (DESK_FX.includes(s) ? "fx" : /^X[A-Z0-9]{4}$/.test(s) ? "index" : "stock");
// Yazılan metni sembole çevirir (DOLAR -> USD, altın -> gram-altin); geçersizse ""
function deskSymbol(text) {
  const u = norm(String(text || "").trim()).replace(/\.IS$/, "");
  const alias = Object.entries(typeof FX_CMD === "object" ? FX_CMD : {}).find(([, v]) => norm(v) === u);
  return DESK_FX.find((x) => norm(x) === u) || (alias && alias[0]) || (/^[A-Z0-9]{2,10}$/.test(u) ? u : "");
}

// Seçim penceresi araması: adı yazılanla başlayanlar önce, sonra adında geçenler, en son açıklamasında geçenler
function deskFilter(items, text) {
  const q = norm(String(text).trim());
  if (!q) return items.slice();
  const rank = (x) => {
    const l = norm(x.label), v = norm(String(x.value));
    return l.startsWith(q) || v.startsWith(q) ? 0 : l.includes(q) || v.includes(q) ? 1 : norm(x.desc || "").includes(q) ? 2 : 3;
  };
  return items.map((x) => [rank(x), x]).filter(([r]) => r < 3).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
}

// ============================================================ 2. ORTAK VERİ
// Aynı anda istenen fiyatlar tek istekte toplanır. Hatalı sonuç saklanmaz, sonraki yenilemede yeniden denenir.
function deskBatcher(fetchMany, { ttl = 50000, max = 60, wait = 20, now = Date.now } = {}) {
  const cache = new Map();
  let queue = [], timer = null;
  const flush = () => {
    const all = queue;
    queue = []; timer = null;
    for (let i = 0; i < all.length; i += max) {
      const part = all.slice(i, i + max);
      const drop = (s, e) => { if (cache.get(s) === e) cache.delete(s); };
      Promise.resolve().then(() => fetchMany(part.map(([s]) => s))).then((rows) => {
        const by = new Map(rows.map((r) => [r.symbol, r]));
        for (const [s, e] of part) {
          const row = by.get(s) || { symbol: s, error: "Veri alınamadı" };
          e.done = true; e.t = now();
          if (row.error || row.last == null) drop(s, e);
          e.resolve(row);
        }
      }).catch((err) => part.forEach(([s, e]) => { drop(s, e); e.reject(err); }));
    }
  };
  return {
    get: (symbols) => Promise.all(symbols.map((s) => {
      let e = cache.get(s);
      if (!e || (e.done && now() - e.t > ttl)) {
        e = { done: false };
        e.p = new Promise((res, rej) => { e.resolve = res; e.reject = rej; });
        cache.set(s, e);
        queue.push([s, e]);
        timer = timer || setTimeout(flush, wait);
      }
      return e.p;
    })),
    clear: () => { for (const [s, e] of cache) if (e.done) cache.delete(s); },
  };
}
// Aynı adresi isteyen paneller tek isteği paylaşır
function deskShared(fetchOne, { ttl = 50000, now = Date.now } = {}) {
  const cache = new Map();
  return {
    get: (url) => {
      const old = cache.get(url);
      if (old && (!old.done || now() - old.t <= ttl)) return old.p;
      const e = { done: false };
      e.p = Promise.resolve().then(() => fetchOne(url)).then((v) => { e.done = true; e.t = now(); return v; })
        .catch((err) => { if (cache.get(url) === e) cache.delete(url); throw err; });
      cache.set(url, e);
      return e.p;
    },
    clear: () => { for (const [u, e] of cache) if (e.done) cache.delete(u); },
  };
}
const deskPrices = deskBatcher((syms) => fetchQuotes(syms));
const deskData = deskShared((url) => api(url));

// ============================================================ 3. PANEL TÜRLERİ
// sym: sembol gösterir, stock: yalnızca hisse. load veriyi getirir (hata atarsa "Veri alınamadı"), html satırları çizer.
// Satır: class="dk-r" ve data-pick (sembol) / data-fund / içinde bağlantı. Enter ya da tıklama bunu açar.
const deskEmpty = (t) => `<div class="empty">${t}</div>`;
const deskTable = (heads, rows) => `<table class="t dk-t"><thead><tr>${heads.map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>`;
const deskPx = (cell, key, v, dec = 2) => `<td class="${flashCls(priceMove("masa" + cell.id, key, v))}">${fmt(v, dec)}</td>`;
const deskNoData = (n) => `<td colspan="${n}" class="d3 dk-l">Veri alınamadı</td>`;
const deskName = (s) => DESK_FX_NAMES[s] || s;

const DESK_PANELS = {
  grafik: { name: "Grafik", desc: "Hisse, endeks, kur ya da emtia", sym: true },
  izleme: { name: "İzleme listesi", desc: "Etkin izleme listen", local: () => JSON.stringify([state.active_watchlist, state.watchlist]),
    load: () => deskPrices.get(state.watchlist),
    html: (qs, cell) => (qs.length ? deskTable(["Sembol", "Son", "%"], qs.map((q) => `<tr class="dk-r" data-pick="${esc(q.symbol)}"><td>${logoHtml(q.symbol)}<span class="sym">${esc(q.symbol)}</span></td>${q.last == null ? deskNoData(2)
      : `${deskPx(cell, q.symbol, q.last)}<td><span class="${pillCls(q.pct)}">${pct(q.pct)}</span></td>`}</tr>`)) : deskEmpty("Liste boş. Örnek: EKLE THYAO ASELS")) },
  ozet: { name: "Hisse özeti", desc: "Fiyat, değerleme, 52 hafta", sym: true, stock: true,
    load: (s) => deskData.get("/api/stock/" + encodeURIComponent(s)),
    html: (d, cell) => {
      const q = d.quote || {}, m = d.metrics || {};
      const items = [["Gün en yüksek", fmt(q.high)], ["Gün en düşük", fmt(q.low)], ["Hacim (lot)", big(q.volume)], ["Piyasa değeri", m.market_cap != null ? big(m.market_cap) + " ₺" : "—"],
        ["F/K", fmt(m.pe)], ["PD/DD", fmt(m.pb)], ["52 hafta en yüksek", fmt(m.year_high)], ["52 hafta en düşük", fmt(m.year_low)],
        ["50 gün ort.", fmt(m.ma50)], ["200 gün ort.", fmt(m.ma200)], ["Halka açıklık", m.free_float != null ? "%" + fmt(m.free_float, 1) : "—"], ["Yabancı payı", m.foreign_ratio != null ? "%" + fmt(m.foreign_ratio, 1) : "—"]];
      return `<div class="dk-oz"><div class="sub">${esc(shortName(d.name || ""))}</div>
        <div class="dk-px m">${q.last == null ? '<span class="d3">Fiyat alınamadı</span>' : `<b class="${flashCls(priceMove("masa" + cell.id, cell.symbol, q.last))}">${fmt(q.last)} ₺</b> <span class="${cls(q.pct)}">${sgn(q.change)} · ${pct(q.pct)}</span>`}</div>
        <dl>${items.map(([k, v]) => `<div><dt>${k}</dt><dd class="m">${v}</dd></div>`).join("")}</dl>
        <button type="button" class="btn2" data-open="${esc(cell.symbol)}">Hisse sayfasını aç</button></div>`;
    } },
  mali: { name: "Mali tablolar", desc: "Gelir tablosu, yıl başından beri toplam", sym: true, stock: true,
    load: async (s) => { const d = await deskData.get(`/api/financials/${encodeURIComponent(s)}?stmt=income&quarterly=true`); if (d.error) throw new Error(d.error); return d; },
    // İş Yatırım ara dönemleri yıl başından beri toplar (2026Q3 = 9 ay); tek çeyrek gibi okunmasın
    html: (d) => (d.rows.length ? deskTable(["Yıl başından beri toplam (₺)", ...d.periods.slice(0, 3).map(esc)], d.rows.filter((r) => r.values.slice(0, 3).some((v) => v)).map((r) => `<tr class="dk-r"><td class="dk-w">${esc(r.item)}</td>${d.periods.slice(0, 3).map((_, i) => `<td class="${r.values[i] < 0 ? "down" : ""}">${big(r.values[i])}</td>`).join("")}</tr>`)) : deskEmpty("Mali tablo bulunamadı")) },
  kap: { name: "KAP bildirimleri", desc: "Hissenin son bildirimleri", sym: true, stock: true,
    load: async (s) => (await deskData.get("/api/stock/" + encodeURIComponent(s))).kap || [],
    html: (rows) => (rows.length ? `<ul class="dk-kap">${rows.map((k) => `<li class="dk-r"><span class="m d3">${esc(kapDate(k.date))}</span>${/^https?:\/\//.test(k.url) ? `<a href="${esc(k.url)}" target="_blank" rel="noopener" tabindex="-1">${esc(k.title)}</a>` : `<span>${esc(k.title)}</span>`}</li>`).join("")}</ul>`
      : deskEmpty("KAP bildirimi yok ya da alınamadı")) },
  portfoy: { name: "Portföy", desc: "Pozisyonlar, kâr ve zarar", local: () => JSON.stringify(state.portfolio),
    load: async () => {
      const pf = state.portfolio, st = [...new Set(pf.filter((p) => p.type !== "fund").map((p) => p.symbol))], fu = [...new Set(pf.filter((p) => p.type === "fund").map((p) => p.symbol))];
      const [qs, fq] = await Promise.all([deskPrices.get(st), fu.length ? deskData.get("/api/fundquotes?codes=" + encodeURIComponent(fu.join(","))).catch(() => []) : []]);
      return pf.map((p) => ({ ...p, q: (p.type === "fund" ? fq : qs).find((x) => x.symbol === p.symbol) || {} }));
    },
    html: (list, cell) => {
      if (!list.length) return deskEmpty("Portföy boş. Örnek: AL THYAO 100 285,50");
      const rows = list.map((p) => { const value = p.q.last != null ? p.q.last * p.qty : null; return { ...p, value, pl: value != null ? value - p.cost : null }; }).sort((a, b) => (b.value || 0) - (a.value || 0));
      const ok = rows.filter((r) => r.value != null), v = ok.reduce((t, r) => t + r.value, 0), pl = ok.reduce((t, r) => t + r.pl, 0), miss = rows.length - ok.length;
      return `<div class="dk-sum"><span>Değer <b class="m">${ok.length ? fmt(v, 0) + " ₺" : "—"}</b></span><span>Kâr/zarar <b class="m ${cls(pl)}">${ok.length ? sgn(pl, 0) + " ₺" : "—"}</b></span>${miss ? `<span class="d3">${miss} pozisyonun fiyatı alınamadı, toplama dahil değil</span>` : ""}</div>`
        + deskTable(["Sembol", "Son", "Gün %", "Değer", "Kâr/zarar", "%"], rows.map((r) => { const fund = r.type === "fund"; return `<tr class="dk-r" data-${fund ? "fund" : "pick"}="${esc(r.symbol)}"><td><span class="sym">${esc(r.symbol)}</span></td>${r.value == null ? deskNoData(5)
          : `${deskPx(cell, (fund ? "F:" : "") + r.symbol, r.q.last, fund ? 4 : 2)}<td class="${cls(r.q.pct)}">${pct(r.q.pct)}</td><td>${fmt(r.value, 0)}</td><td class="${cls(r.pl)}">${sgn(r.pl, 0)}</td><td class="${cls(r.pl)}">${r.cost ? pct((r.pl / r.cost) * 100) : "—"}</td>`}</tr>`; }));
    } },
  alarm: { name: "Alarmlar", desc: "Etkin ve çalan alarmlar",
    load: () => deskData.get("/api/alerts"),
    html: (d) => (d.alerts.length ? deskTable(["Sembol", "Koşul", "Hedef", "Durum"], [...d.alerts].sort((a, b) => b.active - a.active).map((a) => `<tr class="dk-r" data-pick="${esc(a.symbol)}"><td><span class="sym">${esc(a.kind === "fx" ? deskName(a.symbol) : a.symbol)}</span></td>
      <td>${COND_LABEL[a.cond] || esc(a.cond)}</td><td>${a.cond === "move" ? "%" + fmt(a.value, 1) : fmt(a.value, a.value < 100 ? 4 : 2)}</td><td class="${a.active ? "" : "d3"}">${a.active ? "Etkin" : "Çaldı " + esc(shortDay(a.triggered_at))}</td></tr>`)) : deskEmpty("Alarm yok. Örnek: ALARM THYAO > 320")) },
  kur: { name: "Kur ve emtia", desc: "Döviz, altın, gümüş, petrol",
    load: async () => { const l = await deskData.get("/api/fx"); if (!l.some((x) => x.last != null)) throw new Error("Kaynak yanıt vermedi"); return l; },
    html: (l, cell) => deskTable(["Varlık", "Son", "%"], l.map((x) => `<tr class="dk-r" data-pick="${esc(x.symbol)}"><td>${esc(x.name)}</td>${x.last == null ? deskNoData(2) : `<td class="${flashCls(priceMove("masa" + cell.id, x.symbol, x.last))}">${fxVal(x)}</td><td class="${cls(x.pct)}">${pct(x.pct)}</td>`}</tr>`)) },
  piyasa: { name: "Piyasa hareketleri", desc: "BIST 100'de en çok yükselen ve düşenler",
    load: async () => { const d = await deskData.get("/api/market/heatmap?index=XU100"); const rows = (d.rows || []).filter((r) => r.pct != null); if (!rows.length) throw new Error(d.error || "Fiyatlar alınamadı"); return rows; },
    html: (rows, cell) => {
      const s = [...rows].sort((a, b) => b.pct - a.pct);
      const part = (t, l) => (l.length ? [`<tr class="dk-sep"><td colspan="3">${t}</td></tr>`, ...l.map((r) => `<tr class="dk-r" data-pick="${esc(r.symbol)}"><td><span class="sym">${esc(r.symbol)}</span></td>${deskPx(cell, r.symbol, r.last)}<td><span class="${pillCls(r.pct)}">${pct(r.pct)}</span></td></tr>`)] : []);
      return deskTable(["Sembol", "Son", "%"], [...part("En çok yükselenler", s.filter((r) => r.pct > 0).slice(0, 10)), ...part("En çok düşenler", s.filter((r) => r.pct < 0).slice(-10).reverse())]);
    } },
  takvim: { name: "Ekonomik takvim", desc: "Bu haftanın Türkiye ve ABD verileri",
    load: () => deskData.get("/api/calendar?period=1w&countries=TR,US&importance="),
    html: (rows) => (rows.length ? deskTable(["Zaman", "Olay", "Beklenti", "Önceki"], [...rows].sort((a, b) => `${a.Date}${a.Time}`.localeCompare(`${b.Date}${b.Time}`)).map((r) => `<tr class="dk-r"><td>${esc(shortDay(r.Date))} ${esc(r.Time || "")}</td><td class="dk-w">${countryHtml(r.Country)} ${esc(r.Event || "")}</td><td>${esc(r.Forecast ?? "—")}</td><td>${esc(r.Previous ?? "—")}</td></tr>`))
      : deskEmpty("Bu hafta kayıt yok ya da takvim alınamadı")) },
};

// ============================================================ 4. EKRAN
const deskUi = { focus: 0, full: false, mode: null, before: null, drag: null, cells: [], nextId: 1, sig: "" };
// state, pencere öne gelince sunucudan yenilenir; bu yüzden düzen her seferinde oradan okunur
const desk = () => (state.desk && state.desk.layouts ? state.desk : (state.desk = normDesk(state.desk)));
const deskLayout = () => desk().layouts[desk().active];
const deskArea = () => document.getElementById("dkarea");
const deskSymOf = (p) => (p.linked ? deskLayout().symbol : p.symbol);

let deskSaving = Promise.resolve();
function deskSave() {
  deskUi.sig = JSON.stringify(normDesk(desk())); // deskTick de düzeltilmiş hâliyle karşılaştırır
  deskSaving = deskSaving.then(() => saveState()).catch((e) => toast("Düzen kaydedilemedi: " + e.message));
  return deskSaving;
}

function viewDesk() {
  state.desk = normDesk(state.desk);
  deskUi.sig = JSON.stringify(state.desk);
  Object.assign(deskUi, { focus: 0, full: false, mode: null, before: null, drag: null });
  deskPrices.clear(); deskData.clear();
  $("#view").innerHTML = `<div class="dk"><div class="dk-bar"><div class="dk-tabs" role="group" aria-label="Düzenler" id="dktabs"></div>
      <button type="button" class="btn2" id="dkmenu" title="Düzen ekle, adını ya da şeklini değiştir, sil (D)">Düzen…</button>
      <span class="fl"></span><span class="sub" id="dkst" role="status"></span><button type="button" class="btn2" id="dkhelp" title="Klavye kısayolları (?)">Kısayollar <kbd class="kbd">?</kbd></button></div>
    <div class="dk-area" id="dkarea"></div></div>`;
  $("#dkmenu").onclick = deskMenu;
  $("#dkhelp").onclick = deskHelp;
  $("#dktabs").onclick = (e) => { const b = e.target.closest("button[data-i]"); if (b) deskOpen(+b.dataset.i); };
  deskBuild();
}

// Etkin düzeni baştan kurar
function deskBuild() {
  const area = deskArea();
  if (!area) return;
  area.innerHTML = "";
  deskUi.cells = deskLayout().panels.map(() => {
    const el = document.createElement("section"), id = deskUi.nextId++;
    el.className = "dk-c";
    el.tabIndex = 0;
    el.innerHTML = '<div class="dk-h"></div><div class="dk-b"></div>';
    const cell = { id, el, head: el.firstChild, body: el.lastChild, key: "", seq: 0, cur: -1, symbol: "" };
    const slot = () => deskUi.cells.indexOf(cell);
    el.addEventListener("focusin", () => deskFocus(slot(), false));
    el.addEventListener("pointerdown", () => deskFocus(slot(), false));
    cell.head.onclick = (e) => {
      const b = e.target.closest("button[data-a]");
      if (b) ({ tur: deskPickType, sembol: deskPickSymbol, bag: deskLink, tam: deskFull })[b.dataset.a]();
    };
    cell.head.addEventListener("pointerdown", (e) => deskDragPanel(e, cell));
    cell.body.addEventListener("click", (e) => {
      const open = e.target.closest("[data-open]"), row = e.target.closest(".dk-r");
      if (e.target.closest("[data-retry]")) return deskLoad(cell);
      if (open) return go("hisse", open.dataset.open);
      if (!row || e.target.closest("a")) return;
      deskCursor(cell, [...cell.body.querySelectorAll(".dk-r")].indexOf(row));
      deskAct(row);
    });
    area.appendChild(el);
    return cell;
  });
  for (let i = 0; i < 4; i++) {
    const s = document.createElement("div");
    s.className = "dk-s";
    s.dataset.i = i;
    s.title = "Sürükleyerek boyutlandır · çift tıklayınca varsayılana döner";
    s.addEventListener("pointerdown", (e) => deskDragSplit(e, i));
    s.ondblclick = () => { const L = deskLayout(); L.ratios = deskSetRatio(L.shape, L.ratios, i, DESK_SHAPES[L.shape].ratios[i]); deskPlace(); deskSave(); };
    area.appendChild(s);
  }
  deskTabs();
  deskPlace();
  deskUi.cells.forEach((c) => deskLoad(c));
  deskFocus(Math.min(deskUi.focus, 4));
}

function deskTabs() {
  const d = desk();
  $("#dktabs").innerHTML = d.layouts.map((l, i) => `<button type="button" class="chip${i === d.active ? " on" : ""}" data-i="${i}" aria-pressed="${i === d.active}">${esc(l.name)}</button>`).join("");
}

// Panelleri yalnızca konumlandırır. DOM'da taşınmadıkları için grafikler yeniden yüklenmez.
function deskPlace() {
  const area = deskArea();
  if (!area) return;
  area.style.height = Math.max(540, window.innerHeight - (area.getBoundingClientRect().top + window.scrollY) - 12) + "px";
  const L = deskLayout(), g = deskGeometry(L.shape, L.ratios), P = (v) => (v * 100).toFixed(3) + "%";
  deskUi.cells.forEach((c, i) => {
    const r = deskUi.full && i === deskUi.focus ? { x: 0, y: 0, w: 1, h: 1 } : g.rects[i];
    Object.assign(c.el.style, { left: P(r.x), top: P(r.y), width: P(r.w), height: P(r.h) });
    c.el.classList.toggle("off", deskUi.full && i !== deskUi.focus);
    c.el.classList.toggle("on", i === deskUi.focus);
    c.el.classList.toggle("busy", i === deskUi.focus && !!deskUi.mode);
    const n = c.head.querySelector(".dk-n");
    if (n) n.textContent = i + 1;
    c.el.setAttribute("aria-label", `${i + 1}. panel: ${DESK_PANELS[L.panels[i].type].name}`);
  });
  area.querySelectorAll(".dk-s").forEach((el) => {
    const s = g.splits[+el.dataset.i], r = L.ratios[s.i], x = s.dir === "x";
    el.className = "dk-s " + s.dir;
    el.hidden = deskUi.full;
    Object.assign(el.style, { left: P(x ? s.x + s.w * r : s.x), top: P(x ? s.y : s.y + s.h * r), width: x ? "" : P(s.w), height: x ? P(s.h) : "" });
  });
}

function deskHead(cell) {
  const i = deskUi.cells.indexOf(cell), p = deskLayout().panels[i], def = DESK_PANELS[p.type], s = deskSymOf(p);
  cell.head.innerHTML = `<span class="dk-n m">${i + 1}</span><button type="button" class="dk-ty" data-a="tur" title="Panel türünü değiştir (P)">${esc(def.name)}</button>
    ${def.sym ? `<button type="button" class="dk-sy sym" data-a="sembol" title="Sembolü değiştir (S)">${esc(deskKind(s) === "fx" ? deskName(s) : s)}</button>
      <button type="button" class="dk-lk${p.linked ? "" : " lock"}" data-a="bag" aria-pressed="${!p.linked}" title="${p.linked ? "Seçili sembolü izliyor; kilitlemek için L" : "Bu sembolde kilitli; bağlamak için L"}">${p.linked ? "Bağlı" : "Kilitli"}</button>` : ""}
    <span class="m dk-q" data-q></span><span class="fl"></span><span class="sub dk-t2" data-t></span>
    <button type="button" class="dk-f" data-a="tam" aria-label="Tam ekran aç/kapat" title="Tam ekran (F)">⤢</button>`;
}
const deskHm = () => new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });

// Panelin verisini getirir. refresh: arka planda yenileme (hata olursa eski veri durur ve saatiyle belirtilir)
async function deskLoad(cell, refresh = false) {
  const i = deskUi.cells.indexOf(cell);
  if (i < 0) return;
  const p = deskLayout().panels[i], def = DESK_PANELS[p.type], s = def.sym ? deskSymOf(p) : "", key = p.type + ":" + s;
  const same = cell.key === key, seq = ++cell.seq, live = () => cell.seq === seq && cell.el.isConnected;
  if (!same) { cell.key = key; cell.symbol = s; cell.cur = -1; cell.at = ""; cell.body.scrollTop = 0; }
  if (!same || !refresh) deskHead(cell);
  const note = (t, title = "") => { const el = cell.head.querySelector("[data-t]"); if (el) { el.textContent = t; el.title = title; } };
  const failed = (msg) => {
    cell.body.innerHTML = `<div class="empty">Veri alınamadı${msg ? `<br><span class="sub">${esc(msg)}</span>` : ""}<br><button type="button" class="btn2" data-retry>Yeniden dene</button></div>`;
    note("");
  };
  if (def.stock && deskKind(s) !== "stock") {
    cell.body.innerHTML = deskEmpty(`Bu panel yalnızca hisseleri gösterir. <span class="sym">${esc(deskName(s))}</span> bir hisse değil.<br>S ile hisse seç ya da L ile paneli kilitle.`);
    return;
  }
  if (p.type === "grafik") {
    if (!refresh || !same || cell.bad) deskChart(cell, p, s, failed);
    const q = await deskData.get(`/api/panel/${deskKind(s)}/${encodeURIComponent(s)}`).catch(() => null);
    const el = live() && cell.head.querySelector("[data-q]");
    if (el && q && q.last != null) {
      const dec = q.unit === "₺" && deskKind(s) === "fx" && q.last < 100 ? 4 : 2;
      el.innerHTML = `<b class="${flashCls(priceMove("masa" + cell.id, s, q.last))}">${fmt(q.last, dec)}</b> <span class="${cls(q.pct)}">${pct(q.pct)}</span>`;
      note(deskHm());
    } else if (el) {
      if (!el.textContent) el.innerHTML = '<span class="d3">fiyat alınamadı</span>';
      note(el.querySelector("b") ? "Yenilenemedi" : "");
    }
    return;
  }
  if (!same || !refresh) cell.body.innerHTML = deskEmpty("yükleniyor…");
  cell.sig = def.local ? def.local() : "";
  try {
    const data = await def.load(s);
    if (!live()) return;
    const top = cell.body.scrollTop, cur = cell.cur;
    cell.body.innerHTML = def.html(data, cell);
    cell.body.scrollTop = top;
    cell.at = deskHm();
    note(cell.at, "Son yenileme");
    deskMark(cell);
    if (cur >= 0) deskCursor(cell, cur, false);
  } catch (e) {
    if (!live()) return;
    if (refresh && same && cell.at) note(`Yenilenemedi · ${cell.at}`, e.message);
    else failed(e.message);
  }
}

// Kur ve emtianın mum verisi yok: çizgi grafik
function deskFxChart(cell, p, s, failed) {
  cell.body.innerHTML = '<div class="dk-g"><div class="ctool"><div class="seg sm" role="group" aria-label="Dönem"></div></div><div class="dk-fx"></div></div>';
  const seg = cell.body.querySelector(".seg"), box = cell.body.querySelector(".dk-fx");
  const draw = async () => {
    const period = p.period;
    cell.bad = false;
    seg.innerHTML = segHtml(FX_PER, period);
    box.innerHTML = deskEmpty("Grafik yükleniyor…");
    const pts = await deskData.get(`/api/history/fx/${encodeURIComponent(s)}?period=${period}`).catch(() => []);
    if (!box.isConnected || p.period !== period) return;
    const ok = (pts || []).filter((x) => x && x.v != null);
    if (ok.length < 2) { cell.bad = true; if (cell.key === "grafik:" + s) failed("Grafik verisi gelmedi"); return; }
    lineChart(box, ok, { color: "var(--blue)", dec: ok[ok.length - 1].v < 100 && !["ons-altin", "BRENT", "WTI"].includes(s) ? 4 : 2 });
  };
  segBind(seg, (k) => {
    const now = deskLayout().panels[deskUi.cells.indexOf(cell)];
    if (!now) return;
    p = now; // durum sunucudan yenilendiyse eski nesneyi değiştirme
    p.period = k;
    deskSave();
    draw();
  });
  draw();
}

function deskChart(cell, p, s, failed) {
  if (deskKind(s) === "fx") return deskFxChart(cell, p, s, failed);
  cell.bad = false;
  cell.body.innerHTML = '<div class="dk-g"></div>'; // her seferinde yeni kutu: eski grafik kendini temizler
  const box = cell.body.firstChild;
  box.addEventListener("bars", (e) => {
    if (((e.detail && e.detail.bars) || []).length >= 2) { cell.bad = false; return; }
    cell.bad = true;
    setTimeout(() => { if (box.isConnected) failed("Grafik verisi gelmedi"); }, 0);
  });
  ProChart.mount(box, deskKind(s), s, s, { compact: true, height: 200, period: p.period, onPeriod: (k) => {
    const now = deskLayout().panels[deskUi.cells.indexOf(cell)]; // panel bu arada taşınmış olabilir
    if (now) { now.period = k; deskSave(); }
  } });
}

const deskMark = (cell) => cell.body.querySelectorAll("[data-pick]").forEach((r) => r.classList.toggle("sel", r.dataset.pick === deskLayout().symbol));
function deskCursor(cell, i, scroll = true) {
  const rows = [...cell.body.querySelectorAll(".dk-r")];
  rows.forEach((r) => r.classList.remove("cur"));
  cell.cur = rows.length ? Math.max(0, Math.min(rows.length - 1, i)) : -1;
  const row = rows[cell.cur];
  if (!row) return;
  row.classList.add("cur");
  if (!scroll) return;
  const b = cell.body.getBoundingClientRect(), r = row.getBoundingClientRect(), head = cell.body.querySelector("thead")?.offsetHeight || 0;
  if (r.top < b.top + head) cell.body.scrollTop -= b.top + head - r.top;
  else if (r.bottom > b.bottom) cell.body.scrollTop += r.bottom - b.bottom;
}
function deskAct(row) {
  if (!row) return;
  if (row.dataset.pick) return deskSetSymbol(row.dataset.pick);
  if (row.dataset.fund) { current.fund = row.dataset.fund; return go("fonlar"); }
  row.querySelector("a[href]")?.click();
}

function deskFocus(i, dom = true) {
  if (i < 0 || !deskUi.cells[i]) return;
  if (i !== deskUi.focus) {
    if (deskUi.mode) deskEndMode(true);
    deskUi.focus = i;
    deskPlace();
  }
  if (dom) deskUi.cells[i].el.focus({ preventScroll: true });
}
const deskCell = () => deskUi.cells[deskUi.focus];
const deskPanelNow = () => deskLayout().panels[deskUi.focus];
function deskStatus(t = "") { const el = document.getElementById("dkst"); if (el) el.textContent = t; }

// Seçili sembolü değiştirir; bağlı bütün paneller onu gösterir
function deskSetSymbol(s) {
  const L = deskLayout();
  if (L.symbol === s) return;
  L.symbol = s;
  deskSave();
  deskUi.cells.forEach((c, i) => { deskMark(c); if (L.panels[i].linked && DESK_PANELS[L.panels[i].type].sym) deskLoad(c); });
}
// MASA THYAO komutu
async function deskSelect(text) {
  const s = deskSymbol(text), err = await deskCheck(s);
  if (err) return toast(err, 7000, true);
  if (current.view === "masa") deskSetSymbol(s);
}
async function deskCheck(s) {
  if (!s) return "Geçerli bir kod yaz";
  return (await checkSymbols([s], () => ({ kind: deskKind(s), sym: s }))).error;
}

function deskLink() {
  const p = deskPanelNow();
  if (!DESK_PANELS[p.type].sym) return toast("Bu panel bir sembole bağlı değil");
  if (p.linked) p.symbol = deskLayout().symbol; // kilitlenince gösterdiği sembolde kalır
  p.linked = !p.linked;
  deskSave();
  if (deskCell().key === p.type + ":" + deskSymOf(p)) { deskHead(deskCell()); deskLoad(deskCell(), true); } else deskLoad(deskCell());
}
function deskFull() {
  if (deskUi.mode) deskEndMode(true);
  deskUi.full = !deskUi.full;
  deskPlace();
  deskCell().el.focus({ preventScroll: true });
}
function deskSwap(a, b) {
  const L = deskLayout();
  if (a < 0 || b < 0 || a === b) return;
  [L.panels[a], L.panels[b]] = [L.panels[b], L.panels[a]];
  [deskUi.cells[a], deskUi.cells[b]] = [deskUi.cells[b], deskUi.cells[a]];
  deskUi.focus = b;
  deskPlace();
  deskUi.cells[b].el.focus({ preventScroll: true });
  deskSave();
}
function deskStartMode(mode) {
  if (deskUi.full) return toast("Önce tam ekrandan çık (F)");
  deskUi.mode = mode;
  deskUi.before = deskLayout().ratios.slice();
  deskStatus(mode === "tasi" ? "Taşı: yön tuşuna bas · Esc iptal" : "Boyutlandır: yön tuşları · Enter bitir · Esc geri al");
  deskPlace();
}
function deskEndMode(keep) {
  const mode = deskUi.mode, before = deskUi.before, L = deskLayout();
  deskUi.mode = deskUi.before = null;
  deskStatus();
  if (mode === "boyut") {
    if (!keep) L.ratios = before;
    else if (String(before) !== String(L.ratios)) deskSave();
  }
  deskPlace();
}

function deskOpen(i) {
  const d = desk();
  if (i === d.active || !d.layouts[i]) return;
  if (deskUi.mode) deskEndMode(true);
  d.active = i;
  Object.assign(deskUi, { focus: 0, full: false });
  deskSave();
  deskBuild();
}

// Dakikalık yenileme ve pencere öne gelince
function deskTick() {
  if (!deskArea() || deskUi.drag || deskUi.mode) return;
  state.desk = normDesk(state.desk);
  if (JSON.stringify(state.desk) !== deskUi.sig) return viewDesk(); // düzen başka pencerede değişmiş ya da yedek yüklenmiş
  deskUi.cells.forEach((c) => deskLoad(c, true));
}
// Liste, portföy ya da alarm komutla değişince ilgili panel beklemeden yenilenir
function deskLocalChange() {
  if (current.view !== "masa" || !deskArea()) return;
  deskUi.cells.forEach((c, i) => {
    const def = DESK_PANELS[deskLayout().panels[i].type];
    if (def.local && def.local() !== c.sig) deskLoad(c, true);
  });
}

// ============================================================ 5. SEÇİM PENCERESİ
// items: [{value, label, desc}]. search(metin) ek seçenek getirir. onPick hata metni döndürürse pencere açık kalır;
// üçüncü parametresi alive(), beklerken pencere kapatıldıysa false döndürür (seçim uygulanmaz).
function deskPick({ title, items, placeholder = "Ara…", value = "", free = false, search = null, onPick }) {
  const box = document.createElement("div");
  box.className = "dlg-bg";
  box.innerHTML = `<div class="dlg pn dk-p" role="dialog" aria-modal="true" aria-labelledby="dkpt"><h2 class="h2" id="dkpt">${esc(title)}</h2>
    <input class="in" role="combobox" aria-expanded="true" aria-controls="dkpl" aria-label="${esc(title)}" autocomplete="off" spellcheck="false" maxlength="24">
    <div class="dk-pl" id="dkpl" role="listbox"></div><div class="sub" role="status"></div></div>`;
  const inp = box.querySelector("input"), list = box.querySelector(".dk-pl"), msg = box.querySelector('[role="status"]');
  let shown = [], extra = [], sel = 0, asked = 0, busy = false;
  const close = () => { box.remove(); if (current.view === "masa" && deskArea()) deskCell().el.focus({ preventScroll: true }); };
  const draw = () => {
    shown = free === "ad" ? [] : deskFilter(items, inp.value);
    extra.forEach((x) => { if (!shown.some((y) => y.value === x.value)) shown.push(x); });
    const typed = free === "sembol" ? deskSymbol(inp.value) : "";
    if (typed) {
      const at = shown.findIndex((x) => x.value === typed);
      shown.unshift(at >= 0 ? shown.splice(at, 1)[0] : { value: typed, label: deskName(typed), desc: "Bunu aç" });
    }
    shown = shown.slice(0, 40);
    sel = Math.max(0, Math.min(sel, shown.length - 1));
    list.innerHTML = shown.map((x, i) => `<div id="dkp${i}" role="option" aria-selected="${i === sel}" class="${i === sel ? "on" : ""}" data-i="${i}"><b>${esc(x.label)}</b><span class="sub">${esc(x.desc || "")}</span></div>`).join("")
      || (free === "ad" ? "" : '<div class="empty">Sonuç yok</div>');
    if (shown.length) inp.setAttribute("aria-activedescendant", "dkp" + sel); else inp.removeAttribute("aria-activedescendant");
    list.querySelector(".on")?.scrollIntoView({ block: "nearest" });
  };
  const pick = async () => {
    const v = free === "ad" ? inp.value.trim() : shown[sel]?.value;
    if (busy || v == null || v === "") return;
    busy = true;
    msg.textContent = "Kontrol ediliyor…";
    let err;
    try { err = await onPick(v, close, () => box.isConnected); } catch (e) { err = e.message; }
    busy = false;
    if (!box.isConnected) return;
    if (err) { msg.textContent = err; toast(err, 7000, true); } else close();
  };
  inp.oninput = () => {
    sel = 0; extra = []; msg.textContent = "";
    draw();
    const q = inp.value.trim(), n = ++asked;
    if (search && q) setTimeout(() => {
      if (n === asked && box.isConnected) search(q).then((r) => { if (n === asked && box.isConnected) { extra = r; draw(); } }).catch(() => {});
    }, 150);
  };
  box.addEventListener("keydown", (e) => {
    e.stopPropagation(); // masanın kısayolları çalışmasın
    if (e.isComposing) return;
    const d = { ArrowDown: 1, ArrowUp: -1 }[e.key] || (e.key === "Tab" ? (e.shiftKey ? -1 : 1) : 0);
    if (d) { e.preventDefault(); if (shown.length) { sel = (sel + d + shown.length) % shown.length; draw(); } }
    else if (e.key === "Enter") { e.preventDefault(); pick(); }
    else if (e.key === "Escape") { e.preventDefault(); close(); }
  });
  box.onclick = (e) => {
    const o = e.target.closest("[data-i]");
    if (o) { sel = +o.dataset.i; pick(); } else if (e.target === box) close(); else inp.focus();
  };
  inp.placeholder = placeholder;
  inp.value = value;
  document.body.appendChild(box);
  draw();
  inp.focus();
  inp.select();
}

function deskPickType() {
  const i = deskUi.focus;
  deskPick({ title: `${i + 1}. panelde ne olsun?`, items: DESK_TYPES.map((t) => ({ value: t, label: DESK_PANELS[t].name, desc: DESK_PANELS[t].desc })),
    onPick: (t) => {
      const p = deskLayout().panels[i];
      if (p.type === t) return;
      p.type = t;
      deskSave(); deskPlace(); deskLoad(deskUi.cells[i]);
    } });
}

async function deskPickSymbol() {
  const i = deskUi.focus, p = deskLayout().panels[i], def = DESK_PANELS[p.type], own = def.sym && !p.linked;
  const names = (a) => a.map((s) => ({ value: s, label: s, desc: shortName(nameCache[s] || "") }));
  if (!panelOptions) panelOptions = await api("/api/panel-options").catch(() => null);
  if (current.view !== "masa" || document.querySelector(".dlg-bg")) return;
  const opt = panelOptions || { index: [], fx: [] };
  const items = [...names(state.watchlist), ...(def.stock ? [] : [...opt.index, ...opt.fx].map((o) => ({ value: o.symbol, label: deskKind(o.symbol) === "fx" ? o.name : o.symbol, desc: deskKind(o.symbol) === "fx" ? "" : o.name })))];
  deskPick({ title: own ? "Kilitli panelin sembolü" : "Bağlı panellerin sembolü", items, free: "sembol", placeholder: def.stock ? "THYAO ya da şirket adı" : "THYAO, XU100, DOLAR…",
    search: async (q) => (await api("/api/search?q=" + encodeURIComponent(q))).map((c) => ({ value: c.ticker, label: c.ticker, desc: shortName(c.name) })),
    onPick: async (s, _close, alive) => {
      if (def.stock && deskKind(s) !== "stock") return "Bu panel yalnızca hisseleri gösterir";
      const err = await deskCheck(s);
      if (err || !alive()) return err;
      if (!own) return void deskSetSymbol(s);
      p.symbol = s;
      deskSave();
      const c = deskUi.cells[deskLayout().panels.indexOf(p)];
      if (c) deskLoad(c);
    } });
}

function deskMenu() {
  const d = desk(), L = deskLayout();
  const items = d.layouts.map((l, i) => ({ value: "ac:" + i, label: l.name, desc: i === d.active ? "Açık düzen" : "Bu düzeni aç" }));
  if (d.layouts.length < DESK_MAX) items.push({ value: "yeni", label: "+ Yeni düzen", desc: "Açık düzenin kopyasıyla başlar" });
  items.push({ value: "ad", label: "Adını değiştir", desc: L.name }, { value: "sekil", label: "Şeklini değiştir", desc: DESK_SHAPES[L.shape].name });
  if (d.layouts.length > 1) items.push({ value: "sil", label: "Düzeni sil", desc: L.name });
  const name = (title, value, done) => deskPick({ title, items: [], free: "ad", value, placeholder: "Düzen adı", onPick: (v) => {
    const n = Array.from(v).slice(0, 24).join("").trim();
    if (!n) return "Bir ad yaz";
    if (desk().layouts.some((l) => l !== L && norm(l.name) === norm(n)) || (title.startsWith("Yeni") && norm(L.name) === norm(n))) return "Bu adda bir düzen var";
    done(n);
  } });
  const actions = {
    yeni: () => name("Yeni düzenin adı", "", (n) => { d.layouts.push({ ...JSON.parse(JSON.stringify(L)), name: n }); deskOpen(d.layouts.length - 1); }),
    ad: () => name("Düzenin adı", L.name, (n) => { L.name = n; deskSave(); deskTabs(); }),
    sekil: () => deskPick({ title: "Ekran şekli", items: Object.entries(DESK_SHAPES).map(([k, s]) => ({ value: k, label: s.name, desc: s.desc })), onPick: (k) => {
      L.shape = k; L.ratios = DESK_SHAPES[k].ratios.slice();
      deskSave(); deskPlace();
    } }),
    sil: async () => {
      const ok = await askDialog("Düzeni sil", `<p><b>${esc(L.name)}</b> düzeni silinsin mi? Bu işlem geri alınamaz.</p>`, [["sil", "Düzeni sil"]]);
      const at = desk().layouts.indexOf(L);
      if (!ok || at < 0 || desk().layouts.length < 2) return;
      desk().layouts.splice(at, 1);
      desk().active = Math.max(0, at - 1);
      Object.assign(deskUi, { focus: 0, full: false });
      deskSave(); deskBuild();
    },
  };
  if (deskUi.mode) deskEndMode(true);
  deskPick({ title: "Düzenler", items, onPick: (v, close) => { close(); if (v.startsWith("ac:")) deskOpen(+v.slice(3)); else actions[v](); } });
}

const DESK_KEYS = [["1 – 5", "Panele geç"], ["Shift + yön", "Yandaki panele geç"], ["↑ ↓ / Enter", "Listede gez / seç"], ["S", "Hisse, endeks, kur ya da emtia seç"], ["P", "Panelin türünü değiştir"],
  ["L", "Paneli bağla ya da kilitle"], ["F", "Tam ekran aç / kapat"], ["M, sonra yön", "Paneli taşı"], ["R, sonra yön", "Boyutlandır (Enter bitirir)"], ["D", "Düzenler"], ["Esc", "İptal et ya da tam ekrandan çık"], ["/", "Komut satırı"]];
const deskHelp = () => askDialog("Klavye kısayolları", `<dl class="dk-k">${DESK_KEYS.map(([k, t]) => `<div><dt><kbd class="kbd">${esc(k)}</kbd></dt><dd>${esc(t)}</dd></div>`).join("")}</dl>
  <p class="sub">Panelleri başlığından sürükleyip yer değiştirebilir, aralarındaki çizgilerden boyutlandırabilirsin.</p>`, [["ok", "Tamam"]]);

// ============================================================ 6. KLAVYE VE FARE
function deskKey(e) {
  if (current.view !== "masa" || !deskArea() || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (document.body.classList.contains("locked") || document.querySelector(".dlg-bg")) return;
  const el = e.target;
  if (el.closest && el.closest("input, textarea, select, [contenteditable='true']")) return;
  const k = e.key, low = k.toLowerCase(), arrow = k.startsWith("Arrow");
  const done = () => e.preventDefault();
  if (k === "Escape") {
    if (deskUi.drag) { done(); deskUi.drag.cancel(); }
    else if (deskUi.mode) { done(); deskEndMode(false); }
    else if (deskUi.full) { done(); deskFull(); }
    return;
  }
  if (deskUi.drag) return;
  const L = deskLayout(), rects = () => deskGeometry(L.shape, L.ratios).rects;
  if (deskUi.mode === "tasi" && arrow) {
    done();
    const to = deskNeighbor(rects(), deskUi.focus, k), from = deskUi.focus;
    deskEndMode(true);
    if (to < 0) deskStatus("Bu yönde panel yok"); else deskSwap(from, to);
    return;
  }
  if (deskUi.mode === "boyut" && (arrow || k === "Enter")) {
    done();
    if (k === "Enter") return deskEndMode(true);
    const dir = k === "ArrowLeft" || k === "ArrowRight" ? "x" : "y", i = deskSplitFor(L.shape, deskUi.focus, dir);
    if (i < 0) return deskStatus("Bu yönde boyutlandırılamaz · Enter bitir · Esc geri al");
    L.ratios = deskSetRatio(L.shape, L.ratios, i, L.ratios[i] + (k === "ArrowRight" || k === "ArrowDown" ? 0.02 : -0.02));
    deskPlace();
    return;
  }
  if (arrow && e.shiftKey) {
    done();
    const to = deskNeighbor(rects(), deskUi.focus, k);
    if (to >= 0) deskFocus(to);
    return;
  }
  if (k === "ArrowDown" || k === "ArrowUp") {
    done();
    const c = deskCell(), d = k === "ArrowDown" ? 1 : -1;
    if (c.body.querySelector(".dk-r")) deskCursor(c, c.cur < 0 ? (d > 0 ? 0 : Infinity) : c.cur + d);
    else c.body.scrollTop += d * 60;
    return;
  }
  if (k === "Enter") {
    if (el.closest && el.closest("button, a")) return; // düğme kendi işini yapsın
    done();
    return deskAct(deskCell().body.querySelector(".dk-r.cur"));
  }
  if (e.repeat) return;
  if (k >= "1" && k <= "5" && k.length === 1) { done(); return deskFocus(+k - 1); }
  const act = k === "?" ? deskHelp : { s: deskPickSymbol, p: deskPickType, f: deskFull, l: deskLink, d: deskMenu, m: () => deskStartMode("tasi"), r: () => deskStartMode("boyut") }[low];
  if (!act || k.length !== 1) return;
  done();
  if (deskUi.mode) deskEndMode(true);
  act();
}

// Ortak sürükleme: move her harekette, end bırakınca, cancel Esc'te ya da sürükleme kesilince çalışır
function deskDrag(e, el, { move, end, cancel }) {
  const stop = () => {
    deskUi.drag = null;
    el.removeEventListener("pointermove", onMove);
    el.removeEventListener("pointerup", onUp);
    el.removeEventListener("pointercancel", onCancel);
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    document.body.classList.remove("dk-drag");
  };
  const onMove = (ev) => move(ev), onUp = (ev) => { stop(); end(ev); }, onCancel = () => { stop(); cancel(); };
  el.setPointerCapture(e.pointerId);
  el.addEventListener("pointermove", onMove);
  el.addEventListener("pointerup", onUp);
  el.addEventListener("pointercancel", onCancel);
  deskUi.drag = { cancel: onCancel };
}

function deskDragSplit(e, i) {
  if (e.button !== 0 || deskUi.drag) return;
  e.preventDefault();
  if (deskUi.mode) deskEndMode(true);
  const L = deskLayout(), before = L.ratios.slice(), s = deskGeometry(L.shape, before).splits[i], a = deskArea().getBoundingClientRect();
  document.body.classList.add("dk-drag");
  deskDrag(e, e.currentTarget, {
    move: (ev) => {
      const v = s.dir === "x" ? ((ev.clientX - a.left) / a.width - s.x) / s.w : ((ev.clientY - a.top) / a.height - s.y) / s.h;
      L.ratios = deskSetRatio(L.shape, L.ratios, i, v);
      deskPlace();
    },
    end: () => { if (String(before) !== String(L.ratios)) deskSave(); },
    cancel: () => { L.ratios = before; deskPlace(); },
  });
}

function deskDragPanel(e, cell) {
  if (e.button !== 0 || deskUi.drag || deskUi.full || e.target.closest("button")) return;
  const x0 = e.clientX, y0 = e.clientY;
  let over = -1, moved = false;
  const at = (ev) => {
    const a = deskArea().getBoundingClientRect(), x = (ev.clientX - a.left) / a.width, y = (ev.clientY - a.top) / a.height, L = deskLayout();
    return deskGeometry(L.shape, L.ratios).rects.findIndex((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
  };
  const clean = () => { cell.el.classList.remove("drag"); deskUi.cells.forEach((c) => c.el.classList.remove("over")); };
  deskDrag(e, cell.head, {
    move: (ev) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
      if (!moved) { moved = true; document.body.classList.add("dk-drag"); cell.el.classList.add("drag"); }
      over = at(ev);
      deskUi.cells.forEach((c, i) => c.el.classList.toggle("over", i === over && c !== cell));
    },
    end: () => { clean(); if (moved) deskSwap(deskUi.cells.indexOf(cell), over); },
    cancel: clean,
  });
}

document.addEventListener("keydown", deskKey);
window.addEventListener("durum", deskLocalChange);
window.addEventListener("resize", () => { if (current.view === "masa") deskPlace(); });

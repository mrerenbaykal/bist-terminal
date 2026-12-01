// EB Terminal - bayraklar, önem etiketi, şirket logoları, fiyat parlaması, ana ekran panelleri, AI yorumu

// ============================================================ BAYRAKLAR
// Windows emoji bayraklarını göstermediği için (yalnızca "TR" yazar) bayraklar SVG olarak çizilir.
const FLAG_STAR = (cx, cy, r, fill, rot = 0) => {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const a = ((i * 36 - 90 + rot) * Math.PI) / 180, q = i % 2 ? r * 0.382 : r;
    return `${(cx + q * Math.cos(a)).toFixed(2)},${(cy + q * Math.sin(a)).toFixed(2)}`;
  }).join(" ");
  return `<polygon points="${pts}" fill="${fill}"/>`;
};
const FLAGS = {
  TR: () => `<rect width="30" height="20" fill="#E30A17"/><circle cx="10.5" cy="10" r="5" fill="#fff"/><circle cx="11.75" cy="10" r="4" fill="#E30A17"/>${FLAG_STAR(16.3, 10, 2.6, "#fff", -90)}`,
  US: () => `<rect width="30" height="20" fill="#fff"/>${[0, 2, 4, 6, 8, 10, 12].map((i) => `<rect y="${(i * 20) / 13}" width="30" height="${20 / 13}" fill="#B22234"/>`).join("")}<rect width="13" height="${(20 / 13) * 7}" fill="#3C3B6E"/>${[2, 5, 8, 11].map((x) => [2, 5.4, 8.8].map((y) => `<circle cx="${x}" cy="${y}" r=".7" fill="#fff"/>`).join("")).join("")}`,
  EU: () => `<rect width="30" height="20" fill="#039"/>${Array.from({ length: 12 }, (_, i) => FLAG_STAR(15 + 6.4 * Math.sin((i * Math.PI) / 6), 10 - 6.4 * Math.cos((i * Math.PI) / 6), 1.25, "#FC0")).join("")}`,
  DE: () => `<rect width="30" height="20" fill="#FFCE00"/><rect width="30" height="13.34" fill="#D00"/><rect width="30" height="6.67" fill="#000"/>`,
  GB: () => `<rect width="30" height="20" fill="#012169"/><path d="M0 0L30 20M30 0L0 20" stroke="#fff" stroke-width="4"/><path d="M0 0L30 20M30 0L0 20" stroke="#C8102E" stroke-width="1.6"/><path d="M15 0V20M0 10H30" stroke="#fff" stroke-width="6.4"/><path d="M15 0V20M0 10H30" stroke="#C8102E" stroke-width="3.8"/>`,
  CN: () => `<rect width="30" height="20" fill="#DE2910"/>${FLAG_STAR(5, 5, 3, "#FFDE00")}${[[10, 2], [12, 4], [12, 7], [10, 9]].map(([x, y]) => FLAG_STAR(x, y, 1, "#FFDE00")).join("")}`,
  JP: () => `<rect width="30" height="20" fill="#fff"/><circle cx="15" cy="10" r="6" fill="#BC002D"/>`,
};
// Kaynak ülkeyi kod ("TR") ya da ad ("Türkiye", "Birleşik Krallık") olarak verebiliyor
const COUNTRY_CODE = { "türkiye": "TR", "abd": "US", "amerika": "US", "amerika birleşik devletleri": "US", "euro bölgesi": "EU", "avrupa birliği": "EU", "avro bölgesi": "EU", "almanya": "DE", "birleşik krallık": "GB", "ingiltere": "GB", "çin": "CN", "japonya": "JP" };
const countryCode = (c) => { const s = String(c || "").trim(); return FLAGS[s.toUpperCase()] ? s.toUpperCase() : COUNTRY_CODE[s.toLocaleLowerCase("tr-TR")] || null; };
const flagSvg = (code) => (FLAGS[code] ? `<svg class="flag" viewBox="0 0 30 20" aria-hidden="true">${FLAGS[code]()}</svg>` : "");
function countryHtml(c) {
  const code = countryCode(c), name = (code && COUNTRY[code]) || c || "—";
  return `<span class="ctry">${flagSvg(code)}<span>${esc(name)}</span></span>`;
}

// ============================================================ ÖNEM
const IMPORTANCE = { low: ["Az değerli", "i1"], mid: ["Orta değerli", "i2"], medium: ["Orta değerli", "i2"], high: ["Yüksek değerli", "i3"] };
function importanceHtml(v) {
  const x = IMPORTANCE[String(v || "").toLowerCase()];
  return x ? `<span class="impt ${x[1]}">${x[0]}</span>` : '<span class="d3">—</span>';
}

// ============================================================ ŞİRKET LOGOLARI
// Logo yüklenene kadar ya da hiç yoksa baş harfler görünür. Olmayan logo bu oturumda yeniden istenmez.
const noLogo = new Set();
function logoHtml(symbol, size = "") {
  const s = String(symbol || "").toUpperCase();
  const img = /^[A-Z0-9]{2,10}$/.test(s) && !noLogo.has(s) ? `<img src="/api/logo/${s}" alt="" loading="lazy" decoding="async" data-logo="${s}">` : "";
  return `<span class="clogo ${size}" aria-hidden="true"><span>${esc(s.slice(0, 2))}</span>${img}</span>`;
}
document.addEventListener("error", (e) => {
  const s = e.target && e.target.dataset && e.target.dataset.logo;
  if (s) { noLogo.add(s); e.target.remove(); }
}, true);

// ============================================================ FİYAT PARLAMASI
// Aynı verinin önceki değeriyle karşılaştırır: arttıysa 1, azaldıysa -1, aynıysa ya da ilk kez görülüyorsa 0
const seenPrices = new Map();
function priceMove(scope, key, value) {
  if (value == null || isNaN(value)) return 0;
  const k = scope + ":" + key, prev = seenPrices.get(k);
  seenPrices.set(k, value);
  return prev == null || prev === value ? 0 : value > prev ? 1 : -1;
}
const flashCls = (move) => (move > 0 ? " fl-up" : move < 0 ? " fl-dn" : "");

// ============================================================ SEMBOL KONTROLÜ
// Sonuçları gruplar: tek tek mesaj yerine "A, B: böyle kağıtlar yok" yazar
const SYM_NOUN = { stock: ["kağıt", "kağıtlar"], index: ["endeks", "endeksler"], fund: ["fon", "fonlar"], fx: ["varlık", "varlıklar"] };
function symbolProblems(rows, verb = "eklenmedi") {
  const out = [];
  for (const [kind, [one, many]] of Object.entries(SYM_NOUN)) {
    const s = rows.filter((r) => r.status === "missing" && r.kind === kind).map((r) => r.symbol);
    if (s.length) out.push(`${s.join(", ")}: böyle ${s.length > 1 ? many : "bir " + one} yok, ${verb}`);
  }
  const u = rows.filter((r) => r.status !== "ok" && r.status !== "missing").map((r) => r.symbol);
  if (u.length) out.push(`${u.join(", ")} şu an kontrol edilemedi, ${verb}. Birazdan tekrar dene.`);
  return out.join("\n");
}
// Sunucu yanıt vermezse ya da sonucu eksik dönerse sembol "kontrol edilemedi" sayılır; doğrulanmadan eklenmez.
// kindOf(sembol) -> {kind, sym}; verilmezse hisse mi endeks mi olduğuna sunucu karar verir.
async function symbolRows(symbols, kindOf) {
  const items = symbols.map((s) => ({ symbol: s, kind: "auto", sym: s, ...(kindOf ? kindOf(s) : {}) })), by = {};
  await Promise.all([...new Set(items.map((x) => x.kind))].map(async (kind) => {
    const list = [...new Set(items.filter((x) => x.kind === kind).map((x) => x.sym))];
    for (let i = 0; i < list.length; i += 100) {
      const rows = await api(`/api/symbols/check?kind=${kind}&symbols=${encodeURIComponent(list.slice(i, i + 100).join(","))}`).catch(() => []);
      rows.forEach((r) => (by[kind + ":" + r.symbol] = r));
    }
  }));
  return items.map((x) => {
    const r = by[x.kind + ":" + x.sym];
    return { symbol: x.symbol, kind: r ? r.kind : x.kind === "auto" ? "stock" : x.kind, status: r ? r.status : "unknown" };
  });
}
async function checkSymbols(symbols, kindOf) {
  const rows = await symbolRows(symbols, kindOf);
  return { ok: rows.filter((r) => r.status === "ok").map((r) => r.symbol), error: symbolProblems(rows), rows };
}
async function requireSymbol(symbol, kindOf) {
  const { rows, error } = await checkSymbols([symbol], kindOf);
  if (!error) return;
  const hint = rows[0].status === "missing" && rows[0].kind === "stock" && /^[A-Z0-9]{3}$/.test(symbol) ? "\nTEFAS fonu için FONAL komutunu ya da \"Fon al\"ı kullan." : "";
  throw Object.assign(new Error(error + hint), { symbol });
}
// Elle yazılan hisseyi açar. Olmadığı kesinse açmaz; kontrol edilemezse sayfa kendi hatasını gösterir.
async function openTyped(symbol, tab) {
  const from = current.view, at = current.symbol, rows = await symbolRows([symbol]);
  if (rows[0].status === "missing") throw Object.assign(new Error(symbolProblems(rows, "açılmadı")), { symbol });
  if (current.view !== from || current.symbol !== at) return; // kontrol sürerken başka sayfaya geçilmiş
  if (tab) current.stockTab = tab;
  return go("hisse", symbol);
}

// ============================================================ ANA EKRAN ÖZETİ
// Fiyatı gelmeyen pozisyon toplama katılmaz ve sayısı ayrıca belirtilir. Günlük değişimi bilinmeyen de günlük toplama katılmaz.
function dailySummary(portfolio, prices) {
  const out = { count: portfolio.length, value: 0, cost: 0, day: 0, dayBase: 0, priced: 0, dayKnown: 0 };
  for (const p of portfolio) {
    const q = prices[(p.type === "fund" ? "F:" : "") + p.symbol];
    if (!q || q.last == null) continue;
    const value = q.last * p.qty, change = q.change != null ? q.change : q.pct != null && q.pct > -100 ? q.last - q.last / (1 + q.pct / 100) : null;
    out.priced++; out.value += value; out.cost += p.cost;
    if (change != null) { out.dayKnown++; out.day += change * p.qty; out.dayBase += value - change * p.qty; }
  }
  out.dayPct = out.dayBase > 0 ? (out.day / out.dayBase) * 100 : null;
  return out;
}
function watchSummary(quotes) {
  const ok = quotes.filter((q) => q && q.last != null && q.pct != null);
  return { known: ok.length, up: ok.filter((q) => q.pct > 0).length, down: ok.filter((q) => q.pct < 0).length,
    top: ok.reduce((a, q) => (!a || Math.abs(q.pct) > Math.abs(a.pct) ? q : a), null) };
}

async function renderHomeSummary() {
  const box = $("#hsum");
  if (!box) return;
  const card = (label, value, note, to, c = "") => `<button type="button" class="kpi hs-c" data-to="${esc(to)}"><span class="sub">${label}</span><span class="kv0 m ${c}">${value}</span><span class="sub">${note}</span></button>`;
  if (!box.innerHTML) box.innerHTML = ["Portföy değeri", "Bugünkü kâr/zarar", "İzleme listesi", "En çok hareket eden"].map((l) => card(l, "—", "yükleniyor…", "")).join("");
  const pf = state.portfolio, wl = state.watchlist;
  const st = pf.filter((p) => p.type !== "fund").map((p) => p.symbol), fu = [...new Set(pf.filter((p) => p.type === "fund").map((p) => p.symbol))];
  const all = [...new Set([...st, ...wl])];
  // Fiyatlar izleme listesi ve Çalışma Masası ile ortak istekten gelir (deskPrices)
  const [qs, fq] = await Promise.all([deskPrices.get(all).catch(() => []), fu.length ? deskData.get("/api/fundquotes?codes=" + encodeURIComponent(fu.join(","))).catch(() => []) : []]);
  if (!box.isConnected) return;
  const prices = Object.fromEntries([...qs.map((q) => [q.symbol, q]), ...fq.map((q) => ["F:" + q.symbol, q])]);
  const p = dailySummary(pf, prices), w = watchSummary(wl.map((s) => prices[s]));
  const miss = (n) => (n ? ` · ${n} pozisyon hariç (veri yok)` : ""), none = "Veri alınamadı", empty = "Portföy boş";
  box.innerHTML = card("Portföy değeri", p.priced ? `${fmt(p.value, 0)} ₺` : "—", !p.count ? empty : p.priced ? `Toplam <b class="${cls(p.value - p.cost)}">${sgn(p.value - p.cost, 0)} ₺</b>${miss(p.count - p.priced)}` : none, "portfoy")
    + card("Bugünkü kâr/zarar", p.dayKnown ? `${sgn(p.day, 0)} ₺` : "—", !p.count ? empty : p.dayKnown ? `${pct(p.dayPct)}${miss(p.count - p.dayKnown)}` : none, "portfoy", p.dayKnown ? cls(p.day) : "")
    + card("İzleme listesi", w.known ? `<span class="${w.up ? "up" : "d3"}">${w.up} ↑</span> <span class="${w.down ? "down" : "d3"}">${w.down} ↓</span>` : "—", !wl.length ? "Liste boş" : w.known ? `${esc(state.active_watchlist)} · ${w.known}/${wl.length} hissenin verisi var` : none, "wl")
    + card("En çok hareket eden", w.top ? esc(w.top.symbol) : "—", w.top ? `<b class="${cls(w.top.pct)}">${pct(w.top.pct)}</b> · ${fmt(w.top.last)} ₺` : !wl.length ? "Liste boş" : none, w.top ? "hisse:" + w.top.symbol : "wl");
  box.querySelectorAll("[data-to]").forEach((b) => (b.onclick = () => {
    const to = b.dataset.to;
    if (to === "wl") document.querySelector("section.wl")?.scrollIntoView({ behavior: "smooth", block: "start" });
    else if (to.startsWith("hisse:")) go("hisse", to.slice(6));
    else go(to);
  }));
}
// Liste ya da portföy komutla değişince özet de güncellenir (değişmediyse istek atılmaz)
let homeSumKey = "";
function homeLocalChange() {
  const key = JSON.stringify([state.active_watchlist, state.watchlist, state.portfolio]);
  if (key === homeSumKey) return;
  homeSumKey = key;
  if (current.view === "ana") renderHomeSummary();
}
window.addEventListener("durum", homeLocalChange);

// ============================================================ ANA EKRAN PANELLERİ
const PANEL_MAX = 6;
const PANEL_KINDS = [["index", "Endeks"], ["fx", "Kur / emtia"], ["fund", "Fon"], ["stock", "Hisse"]];
const panelKey = (p) => p.kind + ":" + p.symbol;
const homePanels = () => {
  if (!Array.isArray(state.home_panels)) state.home_panels = [{ kind: "index", symbol: "XU100", period: "3mo" }, { kind: "fx", symbol: "USD", period: "1y" }];
  return state.home_panels;
};
const panelQuotes = {};
let panelOptions = null;

async function savePanels(next) {
  const before = state.home_panels;
  state.home_panels = next;
  try { await saveState(); } catch (e) { state.home_panels = before; toast("Panel kaydedilemedi: " + e.message); }
  if (current.view === "ana") renderHomePanels();
}

function renderHomePanels() {
  const box = $("#hpanels");
  if (!box) return;
  const list = homePanels(), edit = !!current.homeEdit;
  box.innerHTML = `<div class="hpbar"><h2 class="h2">PANELLERİM</h2><span class="sub">${edit ? `Paneli değiştir, taşı ya da kaldır · en fazla ${PANEL_MAX} panel` : ""}</span><span class="fl"></span>
      ${edit && list.length < PANEL_MAX ? '<button type="button" class="btn2" id="hpadd">+ Panel ekle</button>' : ""}
      <button type="button" class="${edit ? "btn" : "btn2"}" id="hpedit" aria-pressed="${edit}">${edit ? "Bitti" : "Özelleştir"}</button></div>
    <div class="hg">${list.map((p, i) => `<section class="pn hc" data-i="${i}" aria-label="${esc(p.symbol)} paneli">
      <div class="ph"><div class="hct"><button type="button" class="h2 hpt" data-open="${i}" title="Ayrıntıyı aç">${esc(panelQuotes[panelKey(p)]?.title || p.symbol)}</button><span class="m hv" data-v>—</span><span class="m hcg" data-c></span></div>
        <span class="fl"></span>${edit ? `<div class="hpe"><button type="button" class="btn2" data-mv="-1" aria-label="${esc(p.symbol)} panelini öne al" title="Öne al"${i ? "" : " disabled"}>←</button><button type="button" class="btn2" data-mv="1" aria-label="${esc(p.symbol)} panelini arkaya al" title="Arkaya al"${i < list.length - 1 ? "" : " disabled"}>→</button><button type="button" class="btn2" data-ch>Değiştir</button><button type="button" class="btn2" data-rmv>Kaldır</button></div>`
          : `<span class="sub" data-pf></span><div class="seg sm" role="group" aria-label="${esc(p.symbol)} grafik dönemi" data-seg>${segHtml(HOME_PER, p.period)}</div>`}</div>
      <div class="chart home"><div class="empty">yükleniyor…</div></div></section>`).join("")}</div>
    ${list.length ? "" : '<div class="pn"><div class="empty">Panel yok. Özelleştir → Panel ekle ile endeks, kur, fon ya da hisse ekleyebilirsin.</div></div>'}`;
  $("#hpedit").onclick = () => { current.homeEdit = !edit; renderHomePanels(); };
  if ($("#hpadd")) $("#hpadd").onclick = async () => { const p = await pickPanel("Panel ekle", null); if (p) savePanels([...homePanels(), p]); };
  box.querySelectorAll("section[data-i]").forEach((sec) => {
    const i = +sec.dataset.i, p = list[i];
    sec.querySelector("[data-open]").onclick = () => openPanel(p);
    const seg = sec.querySelector("[data-seg]");
    if (seg) segBind(seg, (k) => savePanels(homePanels().map((x, j) => (j === i ? { ...x, period: k } : x))));
    sec.querySelectorAll("[data-mv]").forEach((b) => (b.onclick = () => { const n = homePanels().slice(), j = i + +b.dataset.mv; [n[i], n[j]] = [n[j], n[i]]; savePanels(n); }));
    const ch = sec.querySelector("[data-ch]"), rm = sec.querySelector("[data-rmv]");
    if (ch) ch.onclick = async () => { const n = await pickPanel("Paneli değiştir", p); if (n) savePanels(homePanels().map((x, j) => (j === i ? n : x))); };
    if (rm) rm.onclick = () => savePanels(homePanels().filter((_, j) => j !== i));
    drawPanel(sec, p);
  });
}

function openPanel(p) {
  if (p.kind === "index") return showChart("index", p.symbol, panelQuotes[panelKey(p)]?.title || p.symbol);
  if (p.kind === "fx") return go("kur", null, p.symbol);
  if (p.kind === "fund") { current.fund = p.symbol; return go("fonlar"); }
  return go("hisse", p.symbol);
}

const panelDec = (q) => (q.kind === "fund" || (q.kind === "fx" && q.unit === "₺" && q.last < 100) ? 4 : 2);
async function fillPanelHead(sec, p) {
  const q = await api(`/api/panel/${p.kind}/${encodeURIComponent(p.symbol)}`).catch(() => null);
  if (!sec.isConnected || !q) return;
  const title = p.kind === "fund" || p.kind === "stock" ? p.symbol : q.name;
  panelQuotes[panelKey(p)] = { ...q, title };
  const t = sec.querySelector("[data-open]"), v = sec.querySelector("[data-v]"), c = sec.querySelector("[data-c]");
  t.textContent = title;
  t.title = `${q.name} · ayrıntıyı aç`;
  if (q.last == null) { v.textContent = "—"; c.textContent = "veri alınamadı"; c.className = "sub"; return; }
  const dec = panelDec(q), ch = q.change != null ? q.change : q.pct != null ? q.last - q.last / (1 + q.pct / 100) : null;
  v.textContent = fmt(q.last, dec);
  v.className = "m hv";
  void v.offsetWidth; // aynı yönde art arda değişimde de animasyon yeniden başlasın
  v.className = "m hv" + flashCls(priceMove("panel", panelKey(p), q.last));
  c.className = "m hcg " + cls(q.pct);
  c.textContent = ch != null ? `${sgn(ch, dec)} · ${pct(q.pct)}` : pct(q.pct);
}

function drawPanel(sec, p) {
  fillPanelHead(sec, p);
  fillPanelChart(sec, p);
}

// Veri gelmezse paneli boş bırakmaz: Yeniden dene düğmesi çıkar, dakikalık yenilemede kendiliğinden de denenir
function fillPanelChart(sec, p) {
  const el = sec.querySelector(".chart");
  if (el.dataset.busy) return;
  el.dataset.busy = "1";
  const failed = () => {
    if (!el.isConnected) return;
    el.dataset.retry = "1";
    el.innerHTML = '<div class="empty">Grafik verisi şu an alınamadı. Birazdan yeniden denenecek.<br><button type="button" class="btn2 prt">Yeniden dene</button></div>';
    el.querySelector(".prt").onclick = () => { el.innerHTML = '<div class="empty">yükleniyor…</div>'; fillPanelChart(sec, p); };
  };
  api(`/api/history/${p.kind}/${encodeURIComponent(p.symbol)}?period=${p.period}`).finally(() => delete el.dataset.busy).then((pts) => {
    if (!el.isConnected) return;
    const ok = (pts || []).filter((x) => x.v != null), lastV = ok.length ? ok[ok.length - 1].v : null;
    if (ok.length < 2) return failed();
    delete el.dataset.retry;
    lineChart(el, pts, { dec: p.kind === "fund" || (p.kind === "fx" && lastV != null && lastV < 100) ? 4 : 2, ...(p.kind === "fx" || p.kind === "fund" ? { color: "var(--blue)" } : {}) });
    const pf = sec.querySelector("[data-pf]");
    if (pf && ok.length > 1) pf.innerHTML = `${PER_LBL[p.period]} <span class="m" style="color:var(--text)">${pct((lastV / ok[0].v - 1) * 100)}</span>`;
  }).catch(failed);
}
const refreshPanelHeads = () => document.querySelectorAll("#hpanels section[data-i]").forEach((sec) => {
  const p = homePanels()[+sec.dataset.i];
  if (!p) return;
  fillPanelHead(sec, p);
  if (sec.querySelector(".chart").dataset.retry) fillPanelChart(sec, p);
});

// Panel seçme penceresi: {kind, symbol, period} ya da vazgeçilirse null
async function pickPanel(title, cur) {
  try { panelOptions = panelOptions || (await api("/api/panel-options")); }
  catch (e) { toast("Seçenekler alınamadı: " + e.message); return null; }
  let kind = cur ? cur.kind : "index";
  const typed = () => kind === "fund" || kind === "stock";
  const html = `<div class="seg wide" role="group" aria-label="Panel türü" id="ppk"></div>
    <label class="lb" id="ppsl">Seç<select class="in" id="pps"></select></label>
    <label class="lb" id="ppil"><span id="ppit"></span><input class="in" id="ppi" autocomplete="off" spellcheck="false" maxlength="10"></label>
    <div class="sub" id="ppm" role="status"></div>`;
  const draw = () => {
    $("#ppk").innerHTML = segHtml(PANEL_KINDS, kind);
    $("#ppsl").hidden = typed(); $("#ppil").hidden = !typed(); $("#ppm").textContent = "";
    const same = cur && cur.kind === kind;
    if (typed()) {
      $("#ppit").textContent = kind === "fund" ? "TEFAS fon kodu" : "Hisse sembolü";
      $("#ppi").placeholder = kind === "fund" ? "AFA" : "THYAO";
      $("#ppi").value = same ? cur.symbol : "";
    } else $("#pps").innerHTML = panelOptions[kind].map((o) => `<option value="${esc(o.symbol)}"${same && cur.symbol === o.symbol ? " selected" : ""}>${esc(o.name)}${kind === "index" ? ` (${esc(o.symbol)})` : ""}</option>`).join("");
  };
  let picked = null;
  const ok = await askDialog(title, html, [["ok", cur ? "Değiştir" : "Ekle"]], {
    onOpen: () => { draw(); segBind($("#ppk"), (k) => { kind = k; draw(); }); },
    // Kod önce doğrulanır; bulunamazsa pencere açık kalır
    validate: async () => {
      const symbol = typed() ? norm($("#ppi").value.trim()).replace(/\.IS$/, "") : $("#pps").value, asked = kind;
      if (!symbol) { $("#ppm").textContent = "Bir kod yaz"; return false; }
      if (homePanels().some((x) => x.kind === kind && x.symbol === symbol && x !== cur)) { $("#ppm").textContent = "Bu panel zaten ekli"; return false; }
      $("#ppm").textContent = "Kontrol ediliyor…";
      const { error } = await checkSymbols([symbol], () => ({ kind: asked, sym: symbol }));
      if (error) { if ($("#ppm")) $("#ppm").textContent = error; toast(error, 7000, true); return false; }
      picked = { kind: asked, symbol, period: cur ? cur.period : "3mo" };
      return true;
    },
  });
  return ok ? picked : null;
}

// ============================================================ AI YORUMU
// Modelin metni önce tamamen kaçışlanır, sonra yalnızca başlık, madde ve kalın yazıya izin verilir
function aiHtml(text) {
  const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
  let out = "", list = false;
  for (const raw of String(text).split("\n")) {
    const line = raw.trim(), li = /^[-*•]\s+(.*)$/.exec(line), h = /^#{1,4}\s+(.*)$/.exec(line);
    if (list && !li) { out += "</ul>"; list = false; }
    if (li) { if (!list) { out += "<ul>"; list = true; } out += `<li>${inline(li[1])}</li>`; }
    else if (h) out += `<h3 class="h3">${inline(h[1])}</h3>`;
    else if (line) out += `<p>${inline(line)}</p>`;
  }
  return out + (list ? "</ul>" : "");
}

const aiResults = {}; // sekmeler arasında gezerken aynı yorum için yeniden ücret ödenmesin (uygulama açık kaldıkça)
let aiRun = null;
function stopAi() { if (aiRun) { aiRun.abort(); aiRun = null; } }

// Sağlayıcıya göre kurulum adımları ve verinin nereye gittiği. Metinler resmî belgelere göredir (30.11.2026).
const AI_INFO = {
  claude: { url: "https://platform.claude.com/", site: "platform.claude.com", hint: "sk-ant-…",
    setup: "API, Claude aboneliğinden ayrıdır ve kullandıkça ücretlendirilir.",
    privacy: "Hissenin verileri ve yazdığın soru <b>Anthropic</b>'e gönderilir. Her yorum kendi API hesabından ücretlendirilir." },
  openai: { url: "https://platform.openai.com/", site: "platform.openai.com", hint: "sk-…",
    setup: "API, ChatGPT aboneliğinden ayrıdır ve kullandıkça ücretlendirilir.",
    privacy: "Hissenin verileri ve yazdığın soru <b>OpenAI</b>'a gönderilir. Yanıtın OpenAI hesabında saklanmaması istenir; OpenAI, kötüye kullanım denetimi için kayıtları 30 güne kadar tutabildiğini belirtir. Her yorum kendi API hesabından ücretlendirilir." },
  gemini: { url: "https://aistudio.google.com/apikey", site: "aistudio.google.com/apikey", hint: "Gemini API anahtarı",
    setup: "Bazı modellerde sınırlı ücretsiz kullanım olabilir; ücretli planda kullandıkça ödenir. Google, API'yi kullanmak için <b>18 yaş</b> şartı koyar.",
    privacy: "Hissenin verileri ve yazdığın soru <b>Google</b>'a gönderilir. <b>Ücretsiz kullanımda</b> Google gönderilenleri ürünlerini geliştirmek için kullanabilir ve insanlar inceleyebilir: <b>soruna kişisel ya da gizli bilgi yazma.</b> Ücretli planda yorumlar kendi hesabından ücretlendirilir." },
  ollama: { url: "https://ollama.com/", site: "ollama.com",
    privacy: "Model bu bilgisayarda çalışır: hissenin verileri ve yazdığın soru AI için <b>bilgisayarından çıkmaz</b>, API ücreti yoktur. Yalnızca yerel modeller kullanılır, bulut modelleri kapalıdır. Küçük modeller Türkçede ve rakamlarda daha sık hata yapar, al/sat önerisi vermeme talimatına uymayabilir." },
};
const aiPref = {
  get: (k) => { try { return localStorage.getItem("eb-ai-" + k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem("eb-ai-" + k, v); } catch {} },
};

async function tabAi(el, s) {
  stopAi();
  const seq = (tabAi.seq = (tabAi.seq || 0) + 1);
  // Sekme, hisse ya da sağlayıcı bu arada değiştiyse eski yanıt ekrana yazılmaz
  const here = () => seq === tabAi.seq && el.isConnected && current.symbol === s && current.stockTab === "ai";
  el.innerHTML = '<div class="empty">yükleniyor…</div>';
  let st;
  try { st = await api("/api/ai/status"); } catch (e) { if (here()) el.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  if (!here()) return;
  const prov = st.providers.find((p) => p.id === aiPref.get("saglayici")) || st.providers[0], info = AI_INFO[prov.id];
  el.innerHTML = `<div class="ai">
    <div class="ai-p"><span class="sub">Sağlayıcı</span><div class="seg" role="group" aria-label="AI sağlayıcısı" id="aiprov">${segHtml(st.providers.map((p) => [p.id, p.name]), prov.id)}</div></div>
    <div id="aibody"></div></div>`;
  segBind($("#aiprov"), (k) => { if (k !== prov.id) { aiPref.set("saglayici", k); tabAi(el, s); } });
  if (!prov.configured) return aiSetup(el, s, prov, info);

  $("#aibody").innerHTML = `<div class="ai-p"><label class="sub" for="aimodel">Model</label><select class="in" id="aimodel" disabled><option value="">Modeller yükleniyor…</option></select><button type="button" class="btn2" id="aimre">Listeyi yenile</button></div>
    <form class="ai-f" id="aif"><input class="in" id="aiq" maxlength="500" autocomplete="off" aria-label="Soru (isteğe bağlı)" placeholder="İsteğe bağlı soru: ör. Borçluluğu riskli mi?"><button class="btn" id="aigo" disabled>Yorumla</button><button type="button" class="btn2" id="aistop" hidden>Durdur</button></form>
    <div class="sub ai-st" id="aist" role="status"></div>
    <div class="ai-o" id="aio"></div>
    <p class="sub ai-n">${info.privacy} Portföyün, notların ve alarmların gönderilmez.<br>Bilgilendirme amaçlıdır, <b>yatırım tavsiyesi değildir</b>. Yapay zekâ hata yapabilir; önemli rakamları diğer sekmelerden kontrol et.${prov.needs_key ? ` <button type="button" class="lnkb" id="aidel">${esc(prov.name)} anahtarını sil</button>` : ""}</p>`;
  const out = $("#aio"), status = $("#aist"), goBtn = $("#aigo"), stopBtn = $("#aistop"), sel = $("#aimodel"), reload = $("#aimre");
  const ready = () => { goBtn.disabled = !!aiRun || !sel.value; sel.disabled = !!aiRun || sel.options.length < 2; reload.disabled = !!aiRun; };
  const show = (r) => { out.innerHTML = aiHtml(r.text); status.textContent = r.note; $("#aiq").value = r.question; goBtn.textContent = "Yeniden yorumla"; };
  if (aiResults[s]) show(aiResults[s]);
  else out.innerHTML = '<div class="empty">Fiyat, bilanço, sektör, temettü, analist ve KAP verileri birlikte değerlendirilir.</div>';

  const loadModels = async () => {
    sel.innerHTML = '<option value="">Modeller yükleniyor…</option>';
    sel.disabled = goBtn.disabled = reload.disabled = true;
    let models = [], err = "";
    try { models = (await api("/api/ai/models?provider=" + prov.id)).models; } catch (e) { err = e.message; }
    if (!here()) return;
    if (!models.length) {
      sel.innerHTML = '<option value="">Model yok</option>';
      status.innerHTML = err ? "× " + esc(err)
        : prov.id === "ollama" ? `Ollama açık ama yerel model yok. <a href="${info.url}" target="_blank" rel="noopener">${info.site}</a> üzerinden bir model indirip listeyi yenile.` : "Bu hesapta kullanılabilecek metin modeli bulunamadı.";
      if (err && prov.id === "ollama") status.innerHTML += ` · <a href="${info.url}" target="_blank" rel="noopener">${info.site}</a>`;
    } else {
      // Claude dışında model kendiliğinden seçilmez: ücret ve kalite modele göre değişir, seçim kullanıcınındır
      const saved = aiPref.get("model-" + prov.id), pick = models.some((m) => m.id === saved) ? saved : prov.id === "claude" ? models[0].id : "";
      sel.innerHTML = '<option value="">Model seç…</option>' + models.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join("");
      sel.value = pick;
      if (!pick && !aiResults[s]) status.textContent = "Başlamak için bir model seç.";
    }
    ready();
  };
  sel.onchange = () => { if (sel.value) aiPref.set("model-" + prov.id, sel.value); if (!aiResults[s]) status.textContent = ""; ready(); };
  reload.onclick = loadModels;
  loadModels();

  if ($("#aidel")) $("#aidel").onclick = async () => {
    if (!(await askDialog("API anahtarını sil", `<p>${esc(prov.name)} anahtarı bu bilgisayarın parola kasasından silinsin mi? Yeniden yorum almak için tekrar girmen gerekir.</p>`, [["sil", "Anahtarı sil"]]))) return;
    stopAi();
    try { const r = await api("/api/ai/key?provider=" + prov.id, { method: "DELETE" }); toast(r.configured ? "Kayıtlı anahtar silindi; ortam değişkenindeki anahtar kullanılmaya devam ediyor" : `${prov.name} anahtarı silindi`, 6000); if (here()) tabAi(el, s); }
    catch (e) { toast(e.message); }
  };
  stopBtn.onclick = stopAi;
  $("#aif").onsubmit = async (e) => {
    e.preventDefault();
    if (aiRun || !sel.value) return;
    const question = $("#aiq").value.trim(), model = sel.value, modelName = sel.selectedOptions[0].textContent, ctl = (aiRun = new AbortController());
    let text = "", finished = false;
    const alive = () => out.isConnected && aiRun === ctl;
    ready(); stopBtn.hidden = false; out.innerHTML = ""; status.textContent = "Başlıyor…";
    const onEvent = (ev) => {
      if (ev.t === "status") status.textContent = ev.v;
      else if (ev.t === "text") { if (!text) status.textContent = "Yazıyor…"; text += ev.v; out.innerHTML = aiHtml(text); }
      else if (ev.t === "error") { finished = true; if (ev.discard) { text = ""; out.innerHTML = ""; } status.textContent = "× " + ev.v + (text ? " · aşağıdaki yorum yarım kaldı" : ""); }
      else if (ev.t === "done") {
        finished = true;
        const tokens = ev.input != null && ev.output != null ? `${fmt(ev.input + ev.output, 0)} token${ev.cost != null ? ` (yaklaşık ${fmt(ev.cost, 4)} $)` : ""}` : "";
        const note = [`${ev.provider} · ${modelName}`, new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" }), tokens,
          ev.truncated ? "! yorum uzunluk sınırında kesildi" : "", ev.missing.length ? "! alınamayan veri: " + ev.missing.map((k) => AI_PARTS[k] || k).join(", ") : ""].filter(Boolean).join(" · ");
        aiResults[s] = { text, note, question };
        show(aiResults[s]);
      }
    };
    try {
      const r = await fetch("/api/ai/analyze", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ symbol: s, question, provider: prov.id, model }), signal: ctl.signal });
      if (!r.ok) { const { detail } = await r.json().catch(() => ({})); throw new Error(typeof detail === "string" ? detail : "İstek gönderilemedi"); }
      const reader = r.body.getReader(), dec = new TextDecoder();
      for (let buf = ""; ;) {
        const { value, done } = await reader.read();
        buf += dec.decode(value || new Uint8Array(), { stream: !done });
        const lines = buf.split("\n");
        buf = lines.pop();
        for (const l of lines) if (l && alive()) onEvent(JSON.parse(l));
        if (done) break;
      }
      if (alive() && !finished) status.textContent = "× Bağlantı yarıda kesildi" + (text ? " · yorum eksik" : "");
    } catch (err) {
      const charged = prov.needs_key ? " O ana kadarki kullanım ücretlendirilebilir." : "";
      if (out.isConnected) status.textContent = err.name === "AbortError" ? `Durduruldu${text ? ", yorum eksik" : ""}.${charged}` : "× " + (err.message || "Bağlantı hatası");
    } finally {
      if (aiRun === ctl) aiRun = null;
      if (out.isConnected) { stopBtn.hidden = true; ready(); }
    }
  };
}
const AI_PARTS = { ozet: "fiyat ve temel veriler", teknik: "teknik göstergeler", mali: "bilanço", sektor_kiyasi: "sektör kıyası", temettu: "temettü", analistler: "analist görüşleri", makro: "makro" };

function aiSetup(el, s, prov, info) {
  $("#aibody").innerHTML = `<div class="ai-k"><h3 class="h3">${esc(prov.name)} ANAHTARI EKLE</h3>
    <p>${info.setup}</p>
    <ol><li><a href="${info.url}" target="_blank" rel="noopener">${info.site}</a> adresinde hesap aç; ücretli kullanacaksan ödeme ayarını yap.</li><li>Bir API anahtarı oluştur. Varsa harcama sınırı koyman iyi olur.</li><li>Anahtarı buraya yapıştır:</li></ol>
    <form class="ai-f" id="aikf"><input class="in" id="aik" type="password" autocomplete="off" spellcheck="false" placeholder="${info.hint}" aria-label="${esc(prov.name)} API anahtarı" required minlength="20" maxlength="400"><button class="btn" id="aiks">Doğrula ve kaydet</button></form>
    <div class="sub ai-st" id="aist" role="status"></div>
    <p class="sub ai-n">${info.privacy} Portföyün, notların ve alarmların gönderilmez.<br>Anahtar bu bilgisayarın parola kasasında saklanır (Mac: Anahtar Zinciri, Windows: Kimlik Bilgisi Yöneticisi), yedeklere yazılmaz ve yalnızca ${esc(prov.company)} hizmetine gönderilir. Anahtarını kimseyle paylaşma. Doğrulama sırasında yorum üretilmez.</p></div>`;
  $("#aikf").onsubmit = async (e) => {
    e.preventDefault();
    const inp = $("#aik"), btn = $("#aiks"), status = $("#aist"), key = inp.value.trim();
    inp.value = "";
    btn.disabled = true;
    status.textContent = "Anahtar doğrulanıyor…";
    try {
      await api("/api/ai/key", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: prov.id, key }) });
      toast(`${prov.name} anahtarı kaydedildi`);
      if (btn.isConnected) tabAi(el, s);
    } catch (err) { if (btn.isConnected) { status.textContent = "× " + err.message; btn.disabled = false; inp.focus(); } }
  };
}

// ============================================================ AÇILIŞ ONAYI
const NOTICE_HTML = `<h1 id="gatet">Kullanmadan önce</h1>
  <p><b>EB Terminal</b> yalnızca <b>bilgilendirme</b>, grafik inceleme ve piyasa takibi amacıyla hazırlanmış kişisel ve <b>açık kaynaklı</b> (MIT lisanslı) bir projedir. Piyasa verileri, logolar ve markalar bu lisansın kapsamında değildir; hakları sahiplerine aittir.</p>
  <ul>
    <li><b>Yatırım tavsiyesi ve yönlendirme yoktur.</b> Hiçbir içerik alım, satım ya da elde tutma önerisi değildir.</li>
    <li><b>Göstergeler yorum içerebilir.</b> Teknik göstergeler, sektör kıyasları, temettü tahminleri ve yapay zekâ yorumları otomatik üretilir. Analist görüşleri ve hedef fiyatlar üçüncü taraflara aittir. Hiçbiri kişisel durumuna göre hazırlanmaz ve hepsi hatalı olabilir.</li>
    <li><b>Veriler gecikmeli, eksik ya da yanlış olabilir.</b> Fiyatlar yaklaşık 15 dakika gecikmelidir; kaynaklar kesintiye uğrayabilir. Karar vermeden önce resmî kaynaklardan kontrol et.</li>
    <li><b>Alarmlara güvenerek işlem yapma.</b> Bildirimler gecikebilir ya da hiç gelmeyebilir. Uygulama üzerinden alım satım yapılmaz.</li>
    <li><b>Kararların ve sonuçları sana aittir.</b> Uygulamayı kendi sorumluluğunda kullanırsın.</li>
  </ul>
  <label class="gate-c"><input type="checkbox" id="gateok"><span>Okudum, anladım ve bu koşullarla kullanmayı kabul ediyorum.</span></label>
  <div class="sub gate-m" id="gatem" role="status"></div>
  <div class="dlg-f"><button type="button" class="btn2" id="gateno">Kabul etmiyorum</button><button type="button" class="btn" id="gatego" disabled>Kabul et ve devam et</button></div>`;

// Onay verilip kullanıcının verisi okunana kadar beklenir. Veri okunamadan ekran açılmaz: yoksa boş liste
// bir sonraki kayıtta gerçek verinin üzerine yazılabilirdi.
async function passGate() {
  const box = $("#gatec");
  const retry = (msg) => new Promise((resolve) => {
    box.innerHTML = `<h1 id="gatet">Uygulama açılamadı</h1><p>${esc(msg)}</p><p class="sub">Verilerin değiştirilmedi.</p><div class="dlg-f"><button type="button" class="btn" id="gatere">Yeniden dene</button></div>`;
    $("#gatere").onclick = () => { box.innerHTML = '<h1 id="gatet">EB Terminal</h1><p class="sub">Açılıyor…</p>'; resolve(); };
    $("#gatere").focus();
  });
  for (;;) {
    try {
      if (!(await api("/api/notice")).accepted) await askNotice(box);
      state = await api("/api/state");
      break;
    } catch (e) { await retry(e.message); }
  }
  document.body.classList.remove("locked");
  $("#gate").remove();
}

function askNotice(box) {
  return new Promise((resolve) => {
    box.innerHTML = NOTICE_HTML;
    const ok = $("#gateok"), goBtn = $("#gatego"), msg = $("#gatem");
    ok.onchange = () => { goBtn.disabled = !ok.checked; msg.textContent = ""; };
    goBtn.onclick = async () => {
      if (!ok.checked) return;
      goBtn.disabled = true;
      try { await api("/api/notice/accept", { method: "POST" }); resolve(); }
      catch (e) { msg.textContent = "Onay kaydedilemedi: " + e.message; goBtn.disabled = false; }
    };
    $("#gateno").onclick = () => {
      if (window.pywebview && window.pywebview.api && window.pywebview.api.quit) return window.pywebview.api.quit();
      msg.textContent = "Kabul etmeden kullanamazsın. Bu sayfayı kapatabilirsin.";
    };
    ok.focus();
  });
}

// ============================================================ PERFORMANS: ÇİZGİ SEÇİMİ
// Seçilen çizgiler bu bilgisayarda hatırlanır. Başlangıçta yalnızca Portföy ve BIST 100 açıktır.
const PERF_KEY = "eb-performans-cizgileri", PERF_DEFAULT = ["portfolio", "xu100"];
function perfSelection(available) {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(PERF_KEY)); } catch {}
  const on = (Array.isArray(saved) ? saved : PERF_DEFAULT).filter((k) => available.includes(k));
  return on.length ? on : available.slice(0, 1);
}
// Tıklanan çizgiyi açar/kapatır; en az bir çizgi açık kalır. Sıra her zaman grafikteki sıradır.
function togglePerf(available, on, key) {
  const next = available.filter((k) => (k === key ? !on.includes(k) : on.includes(k)));
  return next.length ? next : on;
}
// Tam iki çizgi seçiliyse dönem sonu farkı (yüzde puan)
function perfPairText(on, names, lastOf) {
  if (on.length !== 2) return "";
  const [a, b] = on.map((k) => ({ name: names[k], v: lastOf(k) }));
  if (a.v == null || b.v == null) return "";
  const d = a.v - b.v;
  if (Math.abs(d) < 0.05) return `${a.name} ve ${b.name}: dönem getirisi aynı`;
  return `${a.name}, ${b.name} karşısında ${fmt(Math.abs(d), 1)} puan ${d > 0 ? "önde" : "geride"}`;
}
// items: [{key, label, tok, style, series, last}] · Grafiği yeniden yüklemeden çizgileri gizler/gösterir
function mountPerfToggles(box, items, refit) {
  const keys = items.map((x) => x.key), names = Object.fromEntries(items.map((x) => [x.key, x.label]));
  let on = perfSelection(keys);
  const apply = (save, focusKey) => {
    items.forEach((x) => x.series.applyOptions({ visible: on.includes(x.key) }));
    refit();
    if (save) try { localStorage.setItem(PERF_KEY, JSON.stringify(on)); } catch {}
    const all = on.length === keys.length, pair = perfPairText(on, names, (k) => items.find((x) => x.key === k).last);
    box.innerHTML = `<span class="sub">Göster</span><div class="chips" role="group" aria-label="Grafikte gösterilecek çizgiler">${items.map((x) => {
      const sel = on.includes(x.key);
      return `<button type="button" class="chip pline${sel ? " on" : ""}" aria-pressed="${sel}" data-k="${x.key}" title="${sel ? (on.length === 1 ? "En az bir çizgi açık kalır" : "Gizle") : "Göster"}"><span class="sw" aria-hidden="true" style="border-top:${x.key === "portfolio" ? 3 : 2}px ${["solid", "dotted", "dashed"][x.style]} var(--${x.tok})"></span>${esc(x.label)}</button>`;
    }).join("")}</div><button type="button" class="lnkb" data-all>${all ? "Yalnızca Portföy ve BIST 100" : "Tümünü göster"}</button><span class="fl"></span><span class="pfpair" role="status">${esc(pair) || '<span class="sub">İkili kıyas için iki çizgi seç</span>'}</span>`;
    box.querySelector("[data-all]").onclick = () => { on = all ? keys.filter((k) => PERF_DEFAULT.includes(k)) : keys.slice(); if (!on.length) on = keys.slice(0, 1); apply(true, "*"); };
    box.querySelectorAll("[data-k]").forEach((b) => (b.onclick = () => { on = togglePerf(keys, on, b.dataset.k); apply(true, b.dataset.k); }));
    if (focusKey) box.querySelector(focusKey === "*" ? "[data-all]" : `[data-k="${focusKey}"]`).focus(); // klavyeyle art arda seçim yapılabilsin
  };
  apply(false);
}

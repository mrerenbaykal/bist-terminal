// EB Terminal - alım-satım geçmişi: işlem kaydetme, düzenleme, satıştan kazanç ve gerçek getiri grafiği
// Adet, maliyet ve getiri sunucuda hesaplanır (islemler.py); burada yalnızca gösterilir.

const TRADE_LABEL = { al: "Alış", sat: "Satış", bedelsiz: "Bedelsiz", acilis: "Başlangıç" };
const todayIso = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Istanbul" });
const trDate = (iso) => (iso ? iso.split("-").reverse().join(".") : "Tarih yok");
const tradeQty = (v) => fmt(v, Math.abs(v - Math.round(v)) > 1e-9 ? 4 : 0);
const tradeDec = (t) => (t.kind === "fund" ? 4 : 2);

// Formdan ya da komuttan gelen metinleri sunucuya gidecek işleme çevirir. Anlamı belirsiz sayı tahmin edilmez.
function readTrade({ type, kind, symbol, qty, price, fee, date }) {
  const sym = norm(String(symbol || "").trim()).replace(/\.IS$/, "");
  if (!sym) throw new Error(kind === "fund" ? "Fon kodu yaz" : "Sembol yaz");
  const q = parseTrNum(qty, { qty: true });
  if (!(q > 0)) throw new Error(`Adet "${qty ?? ""}" okunamadı`);
  const free = type === "bedelsiz", p = free ? 0 : parseTrNum(price);
  if (p == null || (type !== "acilis" && !free && !(p > 0))) throw new Error(`Fiyat "${price ?? ""}" okunamadı ya da belirsiz (ör. 1234,00 ya da 1,234 yaz)`);
  const f = free || !String(fee ?? "").trim() ? 0 : parseTrNum(fee);
  if (f == null) throw new Error(`Komisyon "${fee}" okunamadı`);
  const d = String(date || "").trim() ? parseTrDate(date) : null;
  if (String(date || "").trim() && !d) throw new Error(`Tarih "${date}" okunamadı (ör. 05.11.2026)`);
  if (!d && type !== "acilis") throw new Error("İşlem tarihi gerekli");
  if (d && d > todayIso()) throw new Error("İşlem tarihi gelecekte olamaz");
  return { type, kind, symbol: sym, qty: q, price: p, fee: f, date: d };
}

const tradeApi = (method, path, body) => api(path, { method, ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
// Sunucunun döndürdüğü yeni portföyü ekrana uygular
function applyTrades(res) {
  state.portfolio = res.portfolio;
  state.transactions = res.transactions;
  window.dispatchEvent(new Event("durum")); // ana sayfa özeti ve masa panelleri de yenilensin
  if (current.view === "portfoy") { renderPortfolio(); renderTrades(res); renderReal(); renderPerf(); renderPfDividends(); }
}
async function saveTrade(t, id) {
  applyTrades(await tradeApi(id ? "PUT" : "POST", id ? "/api/trades/" + encodeURIComponent(id) : "/api/trades", t));
  const what = { al: "alış", sat: "satış", bedelsiz: "bedelsiz", acilis: "başlangıç pozisyonu" }[t.type];
  toast(`${t.symbol}: ${tradeQty(t.qty)} ${t.kind === "fund" ? "pay" : "adet"} ${what} ${id ? "güncellendi" : "kaydedildi"}${t.date ? " · " + trDate(t.date) : ""}`);
}

// İşlem penceresi. id verilirse o kaydı düzenler. Kaydedildiyse true döner.
async function tradeDialog(v, id) {
  const num = (x, d = 8) => (x == null || x === "" ? "" : String(+(+x).toFixed(d)).replace(".", ","));
  const title = id ? `${v.symbol} işlemini düzenle` : v.type === "sat" ? `${v.symbol} satışı` : "İşlem ekle";
  const opts = v.type === "acilis" ? ["acilis"] : v.kind === "fund" ? ["al", "sat"] : ["al", "sat", "bedelsiz"];
  const html = `<div class="td-f">
      <label class="lb">İşlem<select class="in" id="tdt">${opts.map((t) => `<option value="${t}"${t === v.type ? " selected" : ""}>${TRADE_LABEL[t]}</option>`).join("")}</select></label>
      <label class="lb">${v.kind === "fund" ? "Fon kodu" : "Sembol"}<input class="in" id="tds" value="${esc(v.symbol || "")}"${id || v.type === "sat" ? " readonly" : ""} maxlength="12" spellcheck="false" autocomplete="off"></label>
      <label class="lb">Tarih${v.type === "acilis" ? " (biliyorsan)" : ""}<input class="in" id="tdd" type="date" min="1990-01-01" max="${todayIso()}" value="${esc(v.date || (v.type === "acilis" ? "" : todayIso()))}"></label>
      <label class="lb">${v.kind === "fund" ? "Pay" : "Adet"}<input class="in" id="tdq" inputmode="decimal" autocomplete="off" value="${esc(num(v.qty))}"></label>
      <label class="lb" id="tdpw">Birim fiyat (₺)<input class="in" id="tdp" inputmode="decimal" autocomplete="off" value="${esc(num(v.price))}"></label>
      <label class="lb" id="tdfw">Komisyon (₺)<input class="in" id="tdc" inputmode="decimal" autocomplete="off" placeholder="0" value="${esc(v.fee ? num(v.fee) : "")}"></label></div>
    ${v.type === "acilis" ? '<p class="sub">Hepsini tek günde aldıysan o günün tarihini gir. Farklı günlerde aldıysan önce "İşlem geçmişi"nden alışları tek tek ekle, sonra bu kaydı sil; yoksa gerçek getiri yanlış çıkar.</p>' : ""}
    <p class="sub" id="tdh"></p><div class="down td-e" id="tde" role="alert"></div>`;
  return (await askDialog(title, html, [["ok", "Kaydet"]], {
    onOpen: () => {
      const sync = () => {
        const free = $("#tdt").value === "bedelsiz";
        $("#tdpw").hidden = $("#tdfw").hidden = free;
        $("#tdh").textContent = free ? "Bedelsizle gelen pay sayısını yaz. Toplam maliyet değişmez, birim maliyet düşer." : "";
      };
      $("#tdt").onchange = sync;
      sync();
    },
    validate: async () => {
      $("#tde").textContent = "";
      try {
        await saveTrade(readTrade({ type: $("#tdt").value, kind: v.kind, symbol: $("#tds").value, qty: $("#tdq").value,
          price: $("#tdp").value, fee: $("#tdc").value, date: $("#tdd").value }), id);
        return true;
      } catch (e) {
        if ($("#tde")) $("#tde").textContent = e.message;
        return false;
      }
    },
  })) === "ok";
}

async function removePosition(symbol, kind) {
  const n = (state.transactions || []).filter((t) => t.symbol === symbol && t.kind === kind).length;
  const ok = await askDialog(`${symbol} kaydını sil`, `<p><b>${esc(symbol)}</b> ve ona ait <b>${n} işlem</b> geçmişten silinsin mi? Bu bir satış değildir: kazanç hesabına girmez, varsa eski satış kazançları da silinir.</p>
    <p>Sattıysan bunun yerine <b>Satış kaydet</b>'i seç.</p><p class="sub">Önce verinin bir kopyası otomatik saklanır.</p>`,
    [["sat", "Satış kaydet", "btn2"], ["sil", "Kaydı sil"]]);
  if (ok === "sat") {
    const p = state.portfolio.find((x) => x.symbol === symbol && (x.type || "stock") === kind);
    return p && tradeDialog({ type: "sat", kind, symbol, qty: p.qty });
  }
  if (ok !== "sil") return;
  try { applyTrades(await tradeApi("DELETE", `/api/positions/${kind}/${encodeURIComponent(symbol)}`)); toast(symbol + " kaydı silindi"); }
  catch (e) { toast(e.message, 7000, true); }
}

// AL / FONAL SEMBOL ADET FİYAT [TARİH]
async function cmdBuy(fund, [symbol, qty, price, date]) {
  if (!symbol || !qty || !price) throw new Error(fund ? "Örnek: FONAL AFA 1000 1,23  (fon kodu adet birim maliyet [tarih])" : "Örnek: AL THYAO 100 285,50  (sembol adet fiyat [tarih])");
  const t = readTrade({ type: "al", kind: fund ? "fund" : "stock", symbol, qty, price, date: date || todayIso() });
  const known = (state.transactions || []).some((x) => x.symbol === t.symbol && x.kind === t.kind);
  if (!known) await requireSymbol(t.symbol, () => ({ kind: t.kind, sym: t.symbol }));
  await saveTrade(t);
  return go("portfoy");
}
// SAT / FONSAT SEMBOL [ADET] [FİYAT] [TARİH]. Fiyat yazılmadıysa uydurulmaz, pencerede sorulur.
async function cmdSell(fund, [symbol, qty, price, date]) {
  const s = norm(symbol || "").replace(/\.IS$/, "");
  if (!s) throw new Error(fund ? "Örnek: FONSAT AFA 500 1,45" : "Örnek: SAT THYAO 40 330,50");
  const p = state.portfolio.find((x) => x.symbol === s && (x.type || "stock") === (fund ? "fund" : "stock")) || (!fund && state.portfolio.find((x) => x.symbol === s));
  if (!p) throw new Error(s + " portföyde yok");
  const kind = p.type || "stock", n = qty === undefined ? p.qty : parseTrNum(qty, { qty: true });
  if (!(n > 0)) throw new Error("Geçerli bir miktar yaz: ör. " + (fund ? "FONSAT AFA 500 1,45" : "SAT THYAO 40 330,50"));
  if (price === undefined) { if (await tradeDialog({ type: "sat", kind, symbol: s, qty: n })) go("portfoy"); return; }
  await saveTrade(readTrade({ type: "sat", kind, symbol: s, qty, price, date: date || todayIso() }));
  return go("portfoy");
}

// ============================================================ İŞLEM GEÇMİŞİ
async function renderTrades(data) {
  const box = $("#pftr");
  if (!box) return;
  let d = data;
  try { d = d || (await api("/api/trades")); } catch (e) { if (box.isConnected) $("#pftrb").innerHTML = `<div class="empty">İşlemler alınamadı: ${esc(e.message)}</div>`; return; }
  if (!box.isConnected) return;
  const gain = Object.fromEntries(d.sales.map((s) => [s.id, s])), year = todayIso().slice(0, 4);
  const sum = (list) => list.reduce((t, s) => t + s.gain, 0), now = d.sales.filter((s) => s.date.startsWith(year));
  const card = (l, list) => `<span>${l} <b class="m ${list.length ? cls(sum(list)) : ""}">${list.length ? sgn(sum(list), 0) + " ₺" : "—"}</b></span>`;
  $("#pftrs").innerHTML = card("Satıştan toplam kazanç", d.sales) + card(`${year} içinde`, now) + '<span class="d3">Komisyon dahil; vergi ve temettü hariç</span>';
  // En yeni üstte; aynı gün içinde son kaydedilen üstte. Tarihsiz başlangıç pozisyonları en altta.
  const rows = d.transactions.map((t, i) => [t, i]).sort((a, b) => (b[0].date || "").localeCompare(a[0].date || "") || b[1] - a[1]).map(([t]) => t);
  const shown = current.pfAllTrades ? rows : rows.slice(0, 20);
  $("#pftrb").innerHTML = (d.error ? `<div class="empty down">Kayıtlarda tutarsızlık var: ${esc(d.error)}. İlgili işlemi düzelt ya da sil.</div>` : "")
    + (rows.length ? `<div style="overflow-x:auto"><table class="t pftr"><thead><tr><th scope="col">Tarih</th><th scope="col" class="l">İşlem</th><th scope="col" class="l">Varlık</th><th scope="col">Adet</th><th scope="col">Fiyat</th><th scope="col">Komisyon</th><th scope="col">Tutar</th><th scope="col">Kazanç</th><th scope="col"><span class="sr">Düzenle</span></th></tr></thead><tbody>
      ${shown.map((t) => { const s = gain[t.id], free = t.type === "bedelsiz"; return `<tr><td class="${t.date ? "" : "d3"}">${trDate(t.date)}</td><td class="l"><span class="tt tt-${t.type}">${TRADE_LABEL[t.type]}</span></td><td class="l"><span class="sym">${esc(t.symbol)}</span>${t.kind === "fund" ? ' <span class="sub">fon</span>' : ""}</td>
        <td>${tradeQty(t.qty)}</td><td>${free ? "—" : fmt(t.price, tradeDec(t))}</td><td class="d2">${t.fee ? fmt(t.fee) : "—"}</td><td>${free ? "—" : fmt(t.qty * t.price, 0)}</td>
        <td class="${s ? cls(s.gain) : ""}">${s ? `${sgn(s.gain, 0)}${s.pct != null ? ` <small>${pct(s.pct, 1)}</small>` : ""}` : "—"}</td>
        <td class="ta"><button type="button" class="lnkb" data-e="${esc(t.id)}" aria-label="${esc(t.symbol)} işlemini düzenle">Düzenle</button><button type="button" class="xb" data-d="${esc(t.id)}" aria-label="${esc(t.symbol)} işlemini sil" title="İşlemi sil">${X_ICON}</button></td></tr>`; }).join("")}</tbody></table></div>
      ${rows.length > shown.length ? `<div class="pfoot"><button type="button" class="btn2" id="pftrm">Tümünü göster (${rows.length})</button></div>` : ""}` : '<div class="empty">Henüz işlem yok</div>');
  if ($("#pftrm")) $("#pftrm").onclick = () => { current.pfAllTrades = true; renderTrades(d); };
  const find = (id) => d.transactions.find((t) => t.id === id);
  box.querySelectorAll("[data-e]").forEach((b) => (b.onclick = () => tradeDialog(find(b.dataset.e), b.dataset.e)));
  box.querySelectorAll("[data-d]").forEach((b) => (b.onclick = async () => {
    const t = find(b.dataset.d);
    const ok = await askDialog("İşlemi sil", `<p>${trDate(t.date)} · <b>${esc(t.symbol)}</b> ${tradeQty(t.qty)} ${TRADE_LABEL[t.type].toLocaleLowerCase("tr-TR")} kaydı silinsin mi? Adet ve maliyet yeniden hesaplanır. Bu işlem geri alınamaz.</p>`, [["sil", "İşlemi sil"]]);
    if (!ok) return;
    try { applyTrades(await tradeApi("DELETE", "/api/trades/" + encodeURIComponent(t.id))); toast("İşlem silindi"); }
    catch (e) { toast(e.message, 8000, true); }
  }));
}

// ============================================================ GERÇEK GETİRİ
let realChart = null, realSeq = 0;
async function renderReal() {
  const box = $("#pfrc");
  if (!box) return;
  const seq = ++realSeq;
  const drop = () => { if (realChart) { realChart.remove(); realChart = null; } };
  if (!state.transactions || !state.transactions.length) {
    drop();
    $("#pfrk").innerHTML = $("#pfrx").innerHTML = "";
    box.innerHTML = '<div class="empty">Tarihli alış kaydedince gerçek getirin burada görünür</div>';
    return;
  }
  if (!realChart) box.innerHTML = '<div class="empty">Hesaplanıyor…</div>';
  let r;
  try { r = await api("/api/portfolio/real"); } catch (e) {
    if (seq !== realSeq || !box.isConnected) return;
    drop();
    $("#pfrk").innerHTML = $("#pfrx").innerHTML = "";
    box.innerHTML = `<div class="empty">Gerçek getiri hesaplanamadı: ${esc(e.message)}</div>`;
    return;
  }
  if (seq !== realSeq || !box.isConnected) return;
  drop();
  const undated = state.transactions.filter((t) => t.type === "acilis" && !t.date);
  $("#pfrx").innerHTML = r.excluded.length ? `<div class="pfrx"><b>Hesaba katılmayanlar</b><ul>${r.excluded.map((x) => {
    const t = undated.find((u) => u.symbol === x.symbol && u.kind === x.kind);
    return `<li><span class="sym">${esc(x.symbol)}</span> ${esc(x.reason)}${t ? ` <button type="button" class="lnkb" data-t="${esc(t.id)}">Tarih ekle</button>` : ""}</li>`;
  }).join("")}</ul></div>` : "";
  $("#pfrx").querySelectorAll("[data-t]").forEach((b) => (b.onclick = () => tradeDialog(undated.find((t) => t.id === b.dataset.t), b.dataset.t)));
  if (!r.days.length) {
    $("#pfrk").innerHTML = "";
    box.innerHTML = '<div class="empty">Gerçek getiri için alış tarihi bilinen bir varlık gerekli</div>';
    return;
  }
  const p = r.portfolio[r.portfolio.length - 1], x = r.xu100[r.xu100.length - 1];
  const kp = (l, v, sub = "") => `<div class="pfkp"><span class="sub">${l}</span>${v}${sub ? `<span class="sub m">${sub}</span>` : ""}</div>`;
  const val = (v, t) => `<span class="m pv ${v == null ? "" : cls(v)}">${v == null ? "—" : t(v)}</span>`;
  $("#pfrk").innerHTML = kp("Gerçek getirin", val(p, (v) => pct(v, 1)), trDate(r.start) + " tarihinden beri") + kp("BIST 100", val(x, (v) => pct(v, 1)), "elinde pozisyon varken")
    + kp("BIST 100'e göre", val(x == null ? null : p - x, (v) => sgn(v, 1)), "puan fark") + kp("Toplam kazanç", val(r.gain, (v) => sgn(v, 0) + " ₺"), `güncel değer ${fmt(r.value, 0)} ₺`);
  if (r.days.length < 2) { box.innerHTML = '<div class="empty">Grafik yarından itibaren çizilir</div>'; return; }
  box.innerHTML = "";
  const L = window.LightweightCharts;
  const look = () => ({ layout: { background: { type: "solid", color: renk("panel") }, textColor: renk("text3"), fontFamily: renk("font-num") || "monospace", fontSize: 11 },
    grid: { vertLines: { color: renk("grid") }, horzLines: { color: renk("grid") } }, rightPriceScale: { borderColor: renk("line") }, timeScale: { borderColor: renk("line") } });
  const chart = (realChart = L.createChart(box, { autoSize: true, ...look(), localization: { locale: "tr-TR", priceFormatter: (v) => pct(v, 1) } }));
  const lines = [["Portföy", "blue", r.portfolio, 3], ["BIST 100", "orange", r.xu100, 2]].filter(([, , v]) => v.some((y) => y != null)).map(([title, tok, v, lineWidth]) => {
    const s = chart.addSeries(L.LineSeries, { color: renk(tok), lineWidth, priceLineVisible: false, title });
    s.setData(r.days.map((time, i) => (v[i] == null ? null : { time, value: v[i] })).filter(Boolean));
    return [s, tok];
  });
  chart.timeScale().fitContent();
  const onTema = () => {
    if (!box.isConnected || realChart !== chart) { window.removeEventListener("tema", onTema); return; }
    chart.applyOptions(look());
    lines.forEach(([s, tok]) => s.applyOptions({ color: renk(tok) }));
  };
  window.addEventListener("tema", onTema);
}

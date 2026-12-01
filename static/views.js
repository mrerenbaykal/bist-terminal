// EB Terminal - ek sayfalar: piyasa, tarama, alarmlar, fonlar, takvim, hisse sekmeleri
// Ortak yardımcılar (api, fmt, pct, cls, esc, big, go, run, toast, state...) index.html'de tanımlıdır.

// ============================================================ ortak bileşenler
function sortableTable(el, columns, rows, opts = {}) {
  let sortKey = opts.sortKey || null, sortDir = opts.sortDir || -1;
  const render = () => {
    const data = rows.slice();
    if (sortKey) {
      data.sort((a, b) => {
        const x = a[sortKey], y = b[sortKey];
        if (x == null && y == null) return 0;
        if (x == null) return 1;
        if (y == null) return -1;
        return (typeof x === "string" ? x.localeCompare(y, "tr") : x - y) * sortDir;
      });
    }
    const head = columns.map((c) => `<th scope="col" data-k="${c.key}" style="cursor:pointer${c.left ? ";text-align:left" : ""}" title="Sırala"${sortKey === c.key ? ` aria-sort="${sortDir > 0 ? "ascending" : "descending"}"` : ""}>${esc(c.label)}${sortKey === c.key ? (sortDir > 0 ? " ↑" : " ↓") : ""}</th>`).join("");
    const body = data.map((r, i) => `<tr class="${opts.onRow ? "click" : ""}" data-i="${i}">${columns.map((c) => {
      const v = r[c.key];
      const html = c.fmt ? c.fmt(v, r) : esc(v ?? "—");
      const k = c.color ? cls(v) : c.cls ? c.cls(v, r) : "";
      return `<td class="${k}${c.dim ? " d3" : ""}"${c.left ? ' style="text-align:left;white-space:normal"' : ""}>${html}</td>`;
    }).join("")}</tr>`).join("");
    el.innerHTML = data.length
      ? `<div style="overflow-x:auto"><table class="t st${opts.cls ? " " + opts.cls : ""}"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`
      : `<div class="empty">${esc(opts.empty || "Sonuç yok")}</div>`;
    el.querySelectorAll("th[data-k]").forEach((th) => (th.onclick = () => {
      if (sortKey === th.dataset.k) sortDir = -sortDir; else { sortKey = th.dataset.k; sortDir = -1; }
      render();
    }));
    if (opts.onRow) el.querySelectorAll("tr[data-i]").forEach((tr) => (tr.onclick = (e) => {
      if (e.target.closest("button")) return;
      opts.onRow(data[+tr.dataset.i], e);
    }));
    if (opts.after) opts.after(el, data);
  };
  render();
}

function tabs(el, items, active, onPick) {
  el.innerHTML = "";
  el.className = "periods tabs";
  for (const [k, label] of items) {
    const b = document.createElement("button");
    b.textContent = label;
    if (k === active) b.className = "on";
    b.onclick = () => onPick(k);
    el.appendChild(b);
  }
}

const symCell = (v) => `<span class="sym">${esc(v)}</span>`;
const pctCell = (v) => pct(v);
const num2 = (v) => fmt(v);
// Seri renkleri tasarım sırasıyla: --blue, --orange, --gray, 4. seri --text (kesikli). Mor/pembe yok.
// Dörtten fazla seri gerekirse nötr tonlarla devam eder.
const SERIES_TOKENS = ["blue", "orange", "gray", "text", "teal", "gold", "text3", "line2"];
const PALETTE = SERIES_TOKENS.map((t) => `var(--${t})`);
const seriesColor = (i) => renk(SERIES_TOKENS[i % SERIES_TOKENS.length]);
const seriesDashed = (i) => i % SERIES_TOKENS.length === 3;

// Isı haritası paleti: tasarımda iki temada aynıdır, kutu içi yazı beyaz. Değerler yüzde, −3…+3.
const HEAT = { "-3": "#9B1C1C", "-2": "#B8423D", "-1": "#7A4643", "0": "#4B5058", "1": "#3E6650", "2": "#23804C", "3": "#0E6E36" };
function heatColor(p) {
  if (p == null || isNaN(p)) return "var(--track)";
  const k = p <= -3 ? -3 : p <= -1.5 ? -2 : p <= -0.3 ? -1 : p < 0.3 ? 0 : p < 1.5 ? 1 : p < 3 ? 2 : 3; // tasarımdaki basamaklar
  return HEAT[k];
}

function squarify(items, x, y, w, h) {
  const out = [];
  const worst = (row, side) => {
    const s = row.reduce((a, b) => a + b.a, 0);
    const mx = Math.max(...row.map((r) => r.a)), mn = Math.min(...row.map((r) => r.a));
    return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn));
  };
  let rest = items.slice();
  while (rest.length) {
    const side = Math.min(w, h);
    let row = [rest[0]], i = 1;
    while (i < rest.length) {
      const nr = row.concat(rest[i]);
      if (worst(nr, side) <= worst(row, side)) { row = nr; i++; } else break;
    }
    const s = row.reduce((a, b) => a + b.a, 0);
    if (w >= h) {
      const cw = s / h; let cy = y;
      for (const r of row) { const rh = r.a / cw; out.push({ ...r, x, y: cy, w: cw, h: rh }); cy += rh; }
      x += cw; w -= cw;
    } else {
      const rh = s / w; let cx = x;
      for (const r of row) { const rw = r.a / rh; out.push({ ...r, x: cx, y, w: rw, h: rh }); cx += rw; }
      y += rh; h -= rh;
    }
    rest = rest.slice(row.length);
  }
  return out;
}

// ============================================================ PİYASA: ısı haritası, hareket edenler, sektörler
const HEAT_LEGEND = `<div class="hml" aria-label="Renk ölçeği"><span>−%3</span>${[-3, -2, -1, 0, 1, 2, 3].map((k) => `<i style="background:${heatColor(k)}"></i>`).join("")}<span>+%3</span></div>`;
async function viewMarket() {
  const idx = current.marketIndex || "XU100";
  $("#view").innerHTML = `<div class="mk">
    <div class="mk-l">
      <section class="pn hmp" aria-labelledby="hmt"><div class="ph"><h2 class="h2" id="hmt">ISI HARİTASI</h2><div class="seg sm" role="group" aria-label="Endeks" id="mkidx"></div>
        <span class="sub">Kutu: piyasa değeri · renk: günlük değişim</span><span class="fl"></span>${HEAT_LEGEND}</div>
        <div id="hm" class="hm"><div class="empty">Fiyatlar yükleniyor… (ilk açılışta 10-20 saniye sürebilir)</div></div>
        <div class="sub hmsrc" id="hmsrc"></div></section>
      <section class="pn" aria-labelledby="skt"><div class="ph ph40"><h2 class="h2" id="skt">SEKTÖR PERFORMANSI</h2><span class="sub">günlük değişim · tıkla → endeks grafiği</span></div>
        <div id="sec" class="secg"><div class="empty">yükleniyor…</div></div></section>
    </div>
    <div class="mk-r">
      ${[["mvup", "EN ÇOK YÜKSELEN"], ["mvdn", "EN ÇOK DÜŞEN"], ["mvvol", "EN ÇOK İŞLEM GÖREN"]].map(([id, t]) => `<section class="pn" aria-label="${t}"><div class="ph ph40"><h2 class="h2">${t}</h2><span class="sub" id="${id}s"></span></div><div id="${id}"><div class="empty">yükleniyor…</div></div></section>`).join("")}
    </div></div>`;
  const seg = $("#mkidx");
  seg.innerHTML = [["XU030", "BIST 30"], ["XU050", "BIST 50"], ["XU100", "BIST 100"]].map(([k, l]) => `<button type="button" data-k="${k}" class="${k === idx ? "on" : ""}" aria-pressed="${k === idx}">${l}</button>`).join("");
  seg.onclick = (e) => { const b = e.target.closest("button[data-k]"); if (b) { current.marketIndex = b.dataset.k; viewMarket(); } };
  await loadMarket(true);
}

// first=false: dakikalık yenileme. Ekran boşaltılmaz; değeri değişen kutular yeşil/kırmızı parlar, hata olursa eski veri kalır.
async function loadMarket(first) {
  const idx = current.marketIndex || "XU100", idxName = { XU030: "BIST 30", XU050: "BIST 50", XU100: "BIST 100" }[idx];
  const seq = (loadMarket.seq = (loadMarket.seq || 0) + 1);
  const stale = () => seq !== loadMarket.seq || current.view !== "piyasa" || !$("#hm");
  api("/api/market/sectors").then((l) => { if (!stale()) renderSectors(l); }).catch(() => { if (first && !stale()) $("#sec").innerHTML = '<div class="empty">Sektör verisi alınamadı</div>'; });
  let data;
  try { data = await api("/api/market/heatmap?index=" + idx); } catch (e) { data = { rows: [], error: e.message }; }
  if (stale()) return;
  const rows = (data.rows || []).filter((r) => r.last != null);
  if (!rows.length && !first) return;
  if (!rows.length) { $("#hm").innerHTML = `<div class="empty"><span aria-hidden="true">!</span> ${esc(data.error || "Fiyat verisi alınamadı")}</div>`; ["mvup", "mvdn", "mvvol"].forEach((id) => ($("#" + id).innerHTML = '<div class="empty">—</div>')); return; }
  rows.forEach((r) => (r.move = priceMove("piyasa-" + r.src, r.symbol, r.last))); // kaynak değişirse fark fiyat hareketi sayılmaz
  current.marketRows = rows;
  drawHeatmap(rows);
  const isy = rows.filter((r) => r.src === "isy").length;
  $("#hmsrc").innerHTML = (data.approx ? '<span aria-hidden="true">!</span> Endeks listesi alınamadı: piyasa değerine göre en büyük hisseler gösteriliyor · ' : "") + (isy ? `${isy} hissede Yahoo verisi yoktu, İş Yatırım gün sonu verisi kullanıldı` : `Güncellendi ${esc(data.updated || "")} · kutuya tıkla → hisse sayfası`);
  const mini = (list, mid) => `<div class="mvl">${list.map((r) => `<button type="button" class="mvr${flashCls(r.move)}" data-s="${esc(r.symbol)}"><span class="mvs">${logoHtml(r.symbol)}<span class="sym">${esc(r.symbol)}</span></span><span class="m">${mid(r)}</span><span class="${pillCls(r.pct)}">${pct(r.pct)}</span></button>`).join("")}</div>`;
  const withPct = rows.filter((r) => r.pct != null);
  $("#mvups").textContent = idxName; $("#mvdns").textContent = idxName; $("#mvvols").textContent = "TL hacim";
  $("#mvup").innerHTML = mini(withPct.slice().sort((a, b) => b.pct - a.pct).slice(0, 8), (r) => fmt(r.last));
  $("#mvdn").innerHTML = mini(withPct.slice().sort((a, b) => a.pct - b.pct).slice(0, 8), (r) => fmt(r.last));
  const vol = rows.filter((r) => r.volume).map((r) => ({ ...r, tl: r.volume * r.last })).sort((a, b) => b.tl - a.tl).slice(0, 8);
  $("#mvvol").innerHTML = vol.length ? mini(vol, (r) => big(r.tl) + " ₺") : '<div class="empty">Hacim verisi yok</div>';
  document.querySelectorAll(".mvr").forEach((b) => (b.onclick = () => go("hisse", b.dataset.s)));
}

function drawHeatmap(rows) {
  const el = $("#hm");
  const W = el.clientWidth || 1200, H = Math.max(360, Math.min(600, W * 0.56));
  el.style.height = H + "px";
  const items = rows.map((r) => ({ ...r, val: r.mcap && r.mcap > 0 ? r.mcap : 1 })).sort((a, b) => b.val - a.val);
  const total = items.reduce((a, b) => a + b.val, 0);
  items.forEach((it) => (it.a = (it.val / total) * W * H));
  const boxes = squarify(items, 0, 0, W, H);
  el.innerHTML = boxes.map((b) => {
    const fr = (b.w * b.h) / (W * H), tiny = b.w < 34 || b.h < 26, bigB = fr > 0.04, mid = fr > 0.012;
    return `<div class="hmbox${flashCls(b.move)}" data-s="${esc(b.symbol)}" title="${esc(b.symbol)} · ${esc(b.name || "")}\n${fmt(b.last)} ₺  ${pct(b.pct)}${b.mcap ? "\nPiyasa değeri: " + big(b.mcap * 1e6) + " ₺" : ""}"
      style="left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px;background:${heatColor(b.pct)}">
      ${tiny ? "" : `<b style="font-size:${bigB ? 15 : mid ? 12 : 10}px">${esc(b.symbol)}</b>`}${mid && !tiny ? `<span style="font-size:${bigB ? 12 : 10.5}px">${pct(b.pct)}</span>` : ""}</div>`;
  }).join("");
  el.querySelectorAll(".hmbox").forEach((d) => (d.onclick = () => go("hisse", d.dataset.s)));
}

function renderSectors(list) {
  const el = $("#sec");
  if (!el) return;
  const rows = list.filter((r) => r.pct != null).sort((a, b) => b.pct - a.pct);
  if (!rows.length) { el.innerHTML = '<div class="empty">Sektör verisi alınamadı</div>'; return; }
  const mx = Math.max(...rows.map((r) => Math.abs(r.pct)), 0.5);
  el.innerHTML = rows.map((r) => {
    const w = Math.min(50, (Math.abs(r.pct) / mx) * 50), c = r.pct >= 0 ? "var(--up)" : "var(--down)";
    return `<button type="button" class="secr${flashCls(priceMove("sektor", r.symbol, r.last))}" data-s="${esc(r.symbol)}" data-n="${esc(r.name)}"><span class="sn">${esc((r.name || r.symbol).replace("BIST ", ""))} <span class="m d3">${esc(r.symbol)}</span></span>
      <span class="sb"><i class="ax"></i><i style="left:${r.pct >= 0 ? 50 : 50 - w}%;width:${w}%;background:${c};border-radius:${r.pct >= 0 ? "0 3px 3px 0" : "3px 0 0 3px"}"></i></span>
      <span class="m" style="color:${c}">${pct(r.pct)}${r.computed ? '<sup title="Endeks değeri alınamadı; üye hisselerden hesaplandı">*</sup>' : ""}</span></button>`;
  }).join("") + (rows.some((r) => r.computed) ? '<div class="sub" style="grid-column:1/-1;padding-top:6px">* Endeks değeri alınamadı; değişim, üye hisselerin piyasa değeri ağırlıklı ortalamasından hesaplandı.</div>' : "");
  el.querySelectorAll(".secr").forEach((b) => (b.onclick = () => showChart("index", b.dataset.s, b.dataset.n)));
}

// ============================================================ TARAMA: temel, teknik, karşılaştırma
const SCREEN_PRESETS = [
  ["Düşük F/K", [{ key: "pe", min: 0, max: 8 }]],
  ["Ucuz PD/DD", [{ key: "pb", min: 0, max: 1 }]],
  ["Yüksek temettü", [{ key: "dividend_yield", min: 5 }]],
  ["Hedefe uzak", [{ key: "upside", min: 30 }]],
  ["Yüksek ROE", [{ key: "roe", min: 30 }]],
  ["Yabancı ilgisi", [{ key: "foreign", min: 40 }]],
  ["Değer + temettü", [{ key: "pe", min: 0, max: 10 }, { key: "dividend_yield", min: 3 }]],
];

const SCAN_TABS = [["temel", "Temel tarama"], ["teknik", "Teknik tarama"], ["karsilastir", "Karşılaştır"]];
function viewScreen() {
  const tab = current.screenTab || "temel";
  $("#view").innerHTML = `<div class="scr-top"><nav class="seg" aria-label="Tarama türleri" id="sctabs">${SCAN_TABS.map(([k, l]) => `<button type="button" data-k="${k}" class="${k === tab ? "on" : ""}" aria-current="${k === tab ? "page" : "false"}">${l}</button>`).join("")}</nav>
    <span id="scctx" class="scctx"></span><span class="fl"></span><span class="sub" id="scnote"></span></div><div id="scbody"></div>`;
  $("#sctabs").onclick = (e) => { const b = e.target.closest("button[data-k]"); if (b) { current.screenTab = b.dataset.k; viewScreen(); } };
  ({ temel: screenFundamental, teknik: screenTechnical, karsilastir: screenCompare }[tab])($("#scbody"));
}
const segHtml = (items, cur) => items.map(([k, l]) => `<button type="button" data-k="${k}" class="${k === cur ? "on" : ""}" aria-pressed="${k === cur}">${l}</button>`).join("");
const segBind = (el, fn) => (el.onclick = (e) => { const b = e.target.closest("button[data-k]"); if (b) fn(b.dataset.k); });

async function screenFundamental(el) {
  current.screenFilters = current.screenFilters || [{ key: "pe", min: 0, max: 10 }];
  const idx = current.screenIndex || "";
  $("#scctx").innerHTML = `<span class="sub">Evren</span><div class="seg" role="group" aria-label="Evren" id="fidx">${segHtml([["", "BIST tüm"], ["XU030", "BIST 30"], ["XU050", "BIST 50"], ["XU100", "BIST 100"]], idx)}</div>`;
  $("#scnote").innerHTML = "Kaynak: İş Yatırım hisse tarama";
  el.innerHTML = `<div class="scr">
    <section class="pn scr-l" aria-label="Tarama kriterleri">
      <div class="ph"><h2 class="h2">ŞABLONLAR</h2><span class="sub">${SCREEN_PRESETS.length} hazır şablon</span></div>
      <div class="chips pbody" id="presets" style="flex-direction:row"></div>
      <div class="ph btop"><h2 class="h2">KRİTERLER</h2><span class="sub">hepsi sağlanmalı · boş sınır uygulanmaz</span></div>
      <div class="pbody" style="gap:8px"><div id="filters" class="frows"></div>
        <button type="button" class="chip" id="addf" style="align-self:flex-start">+ Kriter ekle</button>
        <label class="lb">Sektör<select class="in" id="fsec" style="font-family:var(--font-ui)"><option value="">Tüm sektörler</option></select></label></div>
      <span class="fl"></span>
      <div class="pfoot"><button type="button" class="btn" id="runscr">Tara</button><button type="button" class="btn2" id="rstscr">Sıfırla</button><span class="sub">ya da komut: <span class="kbd">TARAMA</span></span></div>
    </section>
    <section class="pn scr-r" aria-labelledby="snt"><div class="ph"><h2 class="h2" id="snt">SONUÇLAR</h2><span class="sub" id="sncnt"></span><span class="fl"></span><button type="button" class="chip" id="csv" disabled>CSV indir</button></div>
      <div id="scres"><div class="empty">Taranıyor…</div></div>
      <p class="sub scr-f">Kriterde kullanılan sütunlar parlak gösterilir. Oranlar son bilanço ve gün sonu fiyatına göredir. Satırdaki ＋ hisseyi izleme listesine ekler.</p></section>
  </div>`;
  let meta = { fields: [], sectors: [] };
  try { meta = await api("/api/screener/meta"); } catch {}
  if (!$("#filters")) return;
  const fields = meta.fields;
  const sel = $("#fsec");
  meta.sectors.forEach((x) => sel.insertAdjacentHTML("beforeend", `<option>${esc(x)}</option>`));
  if (current.screenSector) sel.value = current.screenSector;
  segBind($("#fidx"), (k) => { current.screenIndex = k; $("#fidx").innerHTML = segHtml([["", "BIST tüm"], ["XU030", "BIST 30"], ["XU050", "BIST 50"], ["XU100", "BIST 100"]], k); runIt(); });
  const box = $("#presets");
  const drawPresets = (on) => {
    box.innerHTML = SCREEN_PRESETS.map(([label], i) => `<button type="button" class="chip${i === on ? " on" : ""}" aria-pressed="${i === on}" data-i="${i}">${esc(label)}</button>`).join("");
    box.querySelectorAll("button").forEach((b) => (b.onclick = () => { current.screenFilters = SCREEN_PRESETS[+b.dataset.i][1].map((x) => ({ ...x })); current.screenPreset = +b.dataset.i; drawPresets(+b.dataset.i); drawFilters(); runIt(); }));
  };
  drawPresets(current.screenPreset ?? -1);
  const drawFilters = () => {
    $("#filters").innerHTML = current.screenFilters.map((f, i) => `<div class="frow2" data-i="${i}">
      <select class="in fk" aria-label="Kriter">${fields.map((x) => `<option value="${x.key}"${x.key === f.key ? " selected" : ""}>${esc(x.label)}${x.unit ? " (" + esc(x.unit) + ")" : ""}</option>`).join("")}</select>
      <input class="in fmin" aria-label="En az" placeholder="en az" value="${esc(f.min ?? "")}"><input class="in fmax" aria-label="En çok" placeholder="en çok" value="${esc(f.max ?? "")}">
      <button type="button" class="xb" aria-label="Kriteri sil" title="Kriteri sil">${X_ICON}</button></div>`).join("") || '<div class="sub">Kriter yok: tüm hisseler listelenir.</div>';
    $("#filters").querySelectorAll(".frow2").forEach((row) => {
      const i = +row.dataset.i, f = current.screenFilters[i];
      const changed = () => { current.screenPreset = -1; drawPresets(-1); };
      row.querySelector(".fk").onchange = (e) => { f.key = e.target.value; changed(); };
      row.querySelector(".fmin").oninput = (e) => { f.min = e.target.value; changed(); };
      row.querySelector(".fmax").oninput = (e) => { f.max = e.target.value; changed(); };
      row.querySelector(".xb").onclick = () => { current.screenFilters.splice(i, 1); changed(); drawFilters(); };
      row.querySelectorAll("input").forEach((inp) => (inp.onkeydown = (e) => { if (e.key === "Enter") runIt(); }));
    });
  };
  drawFilters();
  $("#addf").onclick = () => { current.screenFilters.push({ key: fields.find((x) => !current.screenFilters.some((f) => f.key === x.key))?.key || "pe" }); drawFilters(); };
  $("#rstscr").onclick = () => { current.screenFilters = [{ key: "pe", min: 0, max: 10 }]; current.screenPreset = -1; current.screenSector = ""; sel.value = ""; drawPresets(-1); drawFilters(); runIt(); };
  let lastRes = null;
  $("#csv").onclick = () => {
    if (!lastRes) return;
    const cols = ["symbol", "name", ...lastRes.columns.map((c) => c.key)], head = ["Sembol", "Şirket", ...lastRes.columns.map((c) => c.label)];
    const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const csv = "﻿" + [head.map(q).join(";"), ...lastRes.rows.map((r) => cols.map((k) => (typeof r[k] === "number" ? String(r[k]).replace(".", ",") : q(r[k]))).join(";"))].join("\n");
    const fname = `tarama-${new Date().toISOString().slice(0, 10)}.csv`;
    // Masaüstü uygulamasında sistemin "Kaydet" penceresi açılır; tarayıcıda normal indirme
    if (window.pywebview && window.pywebview.api && window.pywebview.api.save_file) {
      window.pywebview.api.save_file(fname, csv).then((ok) => ok && toast("Kaydedildi: " + ok)).catch(() => toast("Dosya kaydedilemedi"));
      return;
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = fname;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const runIt = async () => {
    current.screenSector = $("#fsec").value;
    $("#scres").innerHTML = '<div class="empty">Taranıyor…</div>';
    try {
      const res = await api("/api/screener", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filters: current.screenFilters.map((f) => ({ key: f.key, min: f.min === "" ? null : f.min, max: f.max === "" ? null : f.max })), sector: current.screenSector || null, index: current.screenIndex || null }) });
      if (!$("#scres")) return;
      lastRes = res;
      $("#csv").disabled = !res.rows.length;
      const used = new Set(current.screenFilters.filter((f) => (f.min ?? "") !== "" || (f.max ?? "") !== "").map((f) => f.key));
      const first = res.columns[0];
      $("#sncnt").textContent = `${res.rows.length} hisse bulundu${first ? ` · ${first.label}'ya göre sıralı` : ""}`;
      const cols = [
        { key: "symbol", label: "Sembol", fmt: (v, r) => `<span class="sym">${esc(v)}</span><span class="nm">${esc(shortName(r.name))}</span>` },
        ...res.columns.map((c) => ({ key: c.key, label: c.label + (c.key === "market_cap" ? "" : c.unit && c.unit !== "₺" && c.unit !== "%" ? ` (${c.unit})` : ""), dim: !used.has(c.key) && !c.key.startsWith("ret_"),
          fmt: (v) => (v == null ? "—" : c.key === "market_cap" ? big(v * 1e6) + " ₺" : c.key.startsWith("ret_") ? pct(v, 1) : c.unit === "%" ? "%" + fmt(v, 1) : fmt(v)),
          color: c.key.startsWith("ret_") })),
        { key: "_add", label: "", fmt: (v, r) => `<button type="button" class="xb addw" data-s="${esc(r.symbol)}" title="İzleme listesine ekle" aria-label="${esc(r.symbol)} izleme listesine ekle">＋</button>` },
      ];
      sortableTable($("#scres"), cols, res.rows, {
        sortKey: first?.key, sortDir: 1, onRow: (r) => go("hisse", r.symbol), empty: "Kriterlere uyan hisse yok", cls: "scr-t",
        after: (t) => t.querySelectorAll(".addw").forEach((b) => (b.onclick = (e) => { e.stopPropagation(); run("EKLE " + b.dataset.s); })),
      });
    } catch (e) { $("#scres").innerHTML = `<div class="empty"><span aria-hidden="true">×</span> ${esc(e.message)}</div>`; }
  };
  $("#runscr").onclick = runIt;
  runIt();
}

// Teknik tarama: sinyaller gruplanır (tasarım: TaramaTeknik)
const SIG_GROUP = (t) => (/^RSI/.test(t) ? "RSI" : /SMA 200/.test(t) ? "SMA 200" : /kesişim/i.test(t) ? "Kesişimler" : /^MACD/.test(t) ? "MACD" : /52 hafta/.test(t) ? "52 hafta" : /^Hacim/.test(t) ? "Hacim" : "Diğer");
const SIG_DESC = { "RSI aşırı satım": "RSI 30'un altında", "RSI aşırı alım": "RSI 70'in üstünde", "SMA 200 yukarı kırılım": "fiyat 200 günlük ortalamanın üstüne çıktı", "SMA 200 aşağı kırılım": "fiyat 200 günlük ortalamanın altına indi",
  "Altın kesişim (50/200)": "SMA 50, SMA 200'ü yukarı kesti", "Ölüm kesişimi (50/200)": "SMA 50, SMA 200'ü aşağı kesti", "MACD yukarı kesişim": "MACD sinyal çizgisini yukarı kesti", "MACD aşağı kesişim": "MACD sinyal çizgisini aşağı kesti",
  "52 hafta zirvesine yakın": "son bir yılın en yükseğine %2 yakın", "52 hafta dibine yakın": "son bir yılın en düşüğüne %2 yakın", "Hacim patlaması": "hacim 20 günlük ortalamanın 2 katından fazla" };
async function screenTechnical(el) {
  const idx = current.scanIndex || "XU100";
  $("#scctx").innerHTML = `<span class="sub">Evren</span><div class="seg" role="group" aria-label="Evren" id="tsidx">${segHtml([["XU030", "BIST 30"], ["XU050", "BIST 50"], ["XU100", "BIST 100"]], idx)}</div><span class="sub">günlük kapanış</span>`;
  $("#scnote").innerHTML = 'Komut: <span class="kbd">TEKNİK</span>';
  segBind($("#tsidx"), (k) => { current.scanIndex = k; screenTechnical(el); });
  el.innerHTML = `<div class="scr">
    <section class="pn scr-l" aria-labelledby="sgt"><div class="ph"><h2 class="h2" id="sgt">SİNYALLER</h2><span class="sub">son işlem günü</span></div><div id="tschips" class="sigl"><div class="empty">…</div></div></section>
    <section class="pn scr-r" aria-labelledby="srt"><div class="ph"><h2 class="h2" id="srt">SONUÇLAR</h2><span class="sub" id="tsdesc"></span></div>
      <div id="tsres"><div class="empty">Teknik göstergeler hesaplanıyor… (ilk seferde 20-40 saniye sürebilir)</div></div>
      <p class="sub scr-f" id="tsnote">Günlük kapanışlara göre: RSI(14), SMA 50/200, MACD(12,26,9), 52 haftalık aralık, hacmin 20 günlük ortalamaya oranı. İlk açılışta tüm hisselerin verisi birden çekildiği için 20–40 saniye sürebilir. Sinyaller yatırım tavsiyesi değildir.</p></section></div>`;
  let data;
  try { data = await api("/api/scan?index=" + idx); } catch (e) { data = { rows: [], error: e.message }; }
  if (!$("#tsres")) return;
  if (!data.rows.length) { $("#tsres").innerHTML = `<div class="empty"><span aria-hidden="true">!</span> ${esc(data.error || "Veri alınamadı")}</div>`; $("#tschips").innerHTML = ""; return; }
  const norm1 = (t) => t.replace(/Hacim [\d.,]+ kat/, "Hacim patlaması");
  const all = data.rows.map((r) => ({ ...r, nsig: r.signals.length, dist200: r.sma200 ? (r.last / r.sma200 - 1) * 100 : null, pos52: r.hi52 && r.lo52 && r.hi52 > r.lo52 ? ((r.last - r.lo52) / (r.hi52 - r.lo52)) * 100 : null }));
  const counts = {};
  all.forEach((r) => new Set(r.signals.map((x) => norm1(x.text))).forEach((t) => (counts[t] = (counts[t] || 0) + 1)));
  const names = Object.keys(counts).sort();
  let active = current.scanSignal || "";
  const groups = [];
  names.forEach((t) => { const g = SIG_GROUP(t); let G = groups.find((x) => x[0] === g); if (!G) groups.push((G = [g, []])); G[1].push(t); });
  const item = (k, label, n) => `<button type="button" class="sgi${k === active ? " on" : ""}" aria-pressed="${k === active}" data-k="${esc(k)}"><span>${esc(label)}</span><span class="m cnt">${n}</span></button>`;
  const chips = () => {
    $("#tschips").innerHTML = item("", "Tümü", all.length) + item("sinyal", "Sinyali olanlar", all.filter((r) => r.nsig).length)
      + groups.map(([g, list]) => `<div class="sgg">${esc(g)}</div>` + list.map((t) => item(t, t, counts[t])).join("")).join("");
    $("#tschips").querySelectorAll(".sgi").forEach((b) => (b.onclick = () => { active = b.dataset.k; current.scanSignal = active; chips(); draw(); }));
  };
  const draw = () => {
    const rows = all.filter((r) => !active || (active === "sinyal" ? r.nsig > 0 : r.signals.some((x) => norm1(x.text) === active)));
    $("#srt").textContent = (active === "" ? "TÜM HİSSELER" : active === "sinyal" ? "SİNYALİ OLANLAR" : active.toLocaleUpperCase("tr-TR"));
    $("#tsdesc").textContent = `${rows.length} hisse${SIG_DESC[active] ? " · " + SIG_DESC[active] : ""}`;
    const isR = /^RSI/.test(active), isS = /SMA|kesişim/i.test(active), isV = /Hacim/.test(active);
    sortableTable($("#tsres"), [
      { key: "symbol", label: "Sembol", fmt: (v, r) => `<span class="sym">${esc(v)}</span>` },
      { key: "last", label: "Son", fmt: num2 },
      { key: "pct", label: "Günlük", fmt: (v) => `<span class="${pillCls(v)}">${pct(v)}</span>` },
      { key: "rsi", label: "RSI 14", fmt: (v) => fmt(v, 1), cls: (v) => (v != null && (v < 30 || v > 70) ? "" : isR ? "" : "d3") },
      { key: "dist200", label: "SMA 200'e uzaklık", fmt: (v) => pct(v, 1), cls: () => (isS ? "" : "d3") },
      { key: "vol_ratio", label: "Hacim / 20 gün ort.", fmt: (v) => (v == null ? "—" : fmt(v, 1) + "×"), cls: (v) => (isV || (v && v >= 2) ? "" : "d3") },
      { key: "pos52", label: "52H aralık", fmt: (v) => (v == null ? "—" : `<span class="rng"><i style="left:${Math.max(0, Math.min(100, v))}%"></i></span>`) },
      { key: "nsig", label: "Sinyaller", left: true, fmt: (v, r) => r.signals.map((x) => `<span class="badge ${x.dir}">${esc(x.text)}</span>`).join(" ") || '<span class="d3">—</span>' },
    ], rows, { sortKey: "nsig", onRow: (r) => go("hisse", r.symbol), empty: "Bu sinyale uyan hisse yok", cls: "scr-t" });
  };
  chips();
  draw();
  const notes = [data.missing ? `${data.missing} hissenin verisi alınamadı.` : "", data.approx ? "Endeks listesi alınamadı: piyasa değerine göre en büyük hisseler tarandı." : ""].filter(Boolean);
  if (notes.length) $("#tsnote").insertAdjacentHTML("afterbegin", `<span aria-hidden="true">!</span> ${notes.join(" ")} `);
}

const CMP_FX = { USD: "USD", DOLAR: "USD", EUR: "EUR", EURO: "EUR", GBP: "GBP", STERLIN: "GBP", ALTIN: "gram-altin", GUMUS: "gram-gumus", BRENT: "BRENT", PETROL: "BRENT", ONS: "ons-altin", WTI: "WTI" };
function cmpKind(s) {
  if (CMP_FX[s]) return { kind: "fx", sym: CMP_FX[s], label: s };
  if (/^X[A-Z0-9]{4}$/.test(s)) return { kind: "index", sym: s, label: s };
  return { kind: "stock", sym: s, label: s };
}

function screenCompare(el) {
  current.cmpSyms = current.cmpSyms || ["THYAO", "PGSUS", "XU100"];
  current.cmpPeriod = current.cmpPeriod || "1y";
  $("#scctx").innerHTML = '<span class="sub">Hisse, endeks ve kurları yüzde getiriyle karşılaştırır</span>';
  $("#scnote").innerHTML = 'Komut: <span class="kbd">KARŞILAŞTIR THYAO PGSUS XU100 USD</span>';
  el.innerHTML = `<section class="pn cmp" aria-label="Karşılaştırma grafiği">
    <div class="ph"><div class="cmpl" id="cmpchips"></div><span class="fl"></span><div class="seg" role="group" aria-label="Dönem" id="cmpper"></div></div>
    <div class="cwrap"><div class="cbox" id="cmpbox" style="height:440px"></div></div>
    <div id="cmptbl" class="cmp-t"></div>
    <p class="sub scr-f">En fazla 8 sembol: hisse (THYAO), endeks (XU100, XBANK) ya da kur/emtia (USD, EUR, ALTIN, GUMUS, BRENT). Grafik dönem başına göre yüzde getiriyi gösterir.</p></section>`;
  const chips = () => {
    const list = current.cmpSyms.map(cmpKind);
    $("#cmpchips").innerHTML = list.map((x, i) => `<span class="chip on cc"><span class="sw" aria-hidden="true" style="border-top:2px ${seriesDashed(i) ? "dashed" : "solid"} ${PALETTE[i % PALETTE.length]}"></span><span class="m">${esc(x.label)}</span><button type="button" class="ccx" data-i="${i}" aria-label="${esc(x.label)} karşılaştırmadan çıkar">${X_ICON}</button></span>`).join("")
      + (current.cmpSyms.length < 8 ? '<input class="in cmpin" id="cmpin" placeholder="+ ekle (en fazla 8)" aria-label="Sembol ekle" autocomplete="off" spellcheck="false">' : "");
    $("#cmpchips").querySelectorAll(".ccx").forEach((b) => (b.onclick = () => { current.cmpSyms.splice(+b.dataset.i, 1); chips(); draw(); }));
    const inp = $("#cmpin");
    if (inp) inp.onkeydown = async (e) => {
      if (e.key !== "Enter" || inp.disabled) return;
      e.preventDefault();
      const add = inp.value.split(/[\s,]+/).filter(Boolean).map((x) => norm(x).replace(/\.IS$/, "")).filter((x) => !current.cmpSyms.includes(x));
      if (!add.length) return;
      inp.disabled = true;
      const { ok, error } = await checkSymbols([...new Set(add)], cmpKind);
      if (error) toast(error, 7000, true);
      if (!inp.isConnected) return;
      inp.disabled = false;
      if (ok.length) {
        current.cmpSyms = [...new Set([...current.cmpSyms, ...ok])].slice(0, 8);
        chips(); draw();
      }
      $("#cmpin")?.focus();
    };
  };
  const per = () => {
    const box = $("#cmpper");
    box.innerHTML = segHtml([["1mo", "1A"], ["3mo", "3A"], ["6mo", "6A"], ["1y", "1Y"], ["5y", "5Y"]], current.cmpPeriod);
    segBind(box, (k) => { current.cmpPeriod = k; per(); draw(); });
  };
  chips();
  per();
  let chart = null;
  const draw = async () => {
    const list = current.cmpSyms.map(cmpKind);
    if (!list.length) { if (chart) { chart.remove(); chart = null; } $("#cmpbox").innerHTML = '<div class="empty">Karşılaştırmak için sembol ekle</div>'; $("#cmptbl").innerHTML = ""; return; }
    $("#cmpbox").innerHTML = '<div class="empty">yükleniyor…</div>';
    const res = await Promise.all(list.map((x) => api(`/api/history/${x.kind}/${encodeURIComponent(x.sym)}?period=${current.cmpPeriod}`).catch(() => [])));
    if (!$("#cmpbox")) return;
    if (chart) { chart.remove(); chart = null; }
    $("#cmpbox").innerHTML = "";
    const L = window.LightweightCharts;
    const themeOpts = () => ({ layout: { background: { type: "solid", color: renk("panel") }, textColor: renk("text3"), fontFamily: renk("font-num") || "monospace", fontSize: 11 },
      grid: { vertLines: { color: renk("grid") }, horzLines: { color: renk("grid") } }, rightPriceScale: { borderColor: renk("line") }, timeScale: { borderColor: renk("line") } });
    chart = L.createChart($("#cmpbox"), { autoSize: true, ...themeOpts(), localization: { locale: "tr-TR", priceFormatter: (p) => pct(p, 1) } });
    const seriesList = [];
    const stats = [];
    res.forEach((pts, i) => {
      const day = {};
      pts.forEach((p) => (day[String(p.t).slice(0, 10)] = p.v));
      const keys = Object.keys(day).sort().filter((k) => day[k] != null);
      if (keys.length < 2) { stats.push({ symbol: list[i].label, i, ret: null, missing: true }); return; }
      const base = day[keys[0]];
      const s = chart.addSeries(L.LineSeries, { color: seriesColor(i), lineWidth: 2, lineStyle: seriesDashed(i) ? 2 : 0, priceLineVisible: false, lastValueVisible: true, title: list[i].label });
      seriesList.push([s, i]);
      s.setData(keys.map((k) => ({ time: k, value: (day[k] / base - 1) * 100 })));
      let peak = -Infinity, mdd = 0, hi = -Infinity, lo = Infinity;
      keys.forEach((k) => { const v = day[k]; peak = Math.max(peak, v); mdd = Math.min(mdd, (v / peak - 1) * 100); hi = Math.max(hi, v); lo = Math.min(lo, v); });
      stats.push({ symbol: list[i].label, i, start: base, end: day[keys[keys.length - 1]], ret: (day[keys[keys.length - 1]] / base - 1) * 100, hi, lo, mdd });
    });
    chart.timeScale().fitContent();
    const box = $("#cmpbox"), chartRef = chart;
    const onTema = () => {
      if (!box.isConnected || chart !== chartRef) { window.removeEventListener("tema", onTema); return; }
      chart.applyOptions(themeOpts());
      seriesList.forEach(([s, i]) => s.applyOptions({ color: seriesColor(i) }));
    };
    window.addEventListener("tema", onTema);
    const dec = (v) => (v != null && Math.abs(v) < 100 ? 4 : 2);
    sortableTable($("#cmptbl"), [
      { key: "symbol", label: "Sembol", fmt: (v, r) => `<span class="sw" aria-hidden="true" style="margin-right:8px;border-top:2px ${seriesDashed(r.i) ? "dashed" : "solid"} ${PALETTE[r.i % PALETTE.length]}"></span><b>${esc(v)}</b>` },
      { key: "start", label: "Başlangıç", fmt: (v) => fmt(v, dec(v)), dim: true },
      { key: "end", label: "Son", fmt: (v) => fmt(v, dec(v)) },
      { key: "ret", label: "Getiri", fmt: (v, r) => (r.missing ? '<span class="d3">veri yok</span>' : pct(v, 1)), color: true },
      { key: "hi", label: "Dönem yükseği", fmt: (v) => fmt(v, dec(v)), dim: true },
      { key: "lo", label: "Dönem düşüğü", fmt: (v) => fmt(v, dec(v)), dim: true },
      { key: "mdd", label: "En büyük düşüş", fmt: (v) => (v == null ? "—" : pct(v, 1)), color: true },
    ], stats, { sortKey: "ret", cls: "cmp-tt" });
  };
  draw();
}

// ============================================================ ALARMLAR
const COND_LABEL = { above: "Üstüne çıkarsa", below: "Altına inerse", move: "Günlük hareket en az" };
const ICO_BELL2 = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>';
const shortDay = (x) => { const m = /(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(String(x || "")); return m ? `${+m[3]} ${AYK[+m[2] - 1]}` : String(x || ""); };
const hhmm = (x) => { const m = /[ T](\d{2}:\d{2})/.exec(String(x || "")); return m ? m[1] : ""; };
async function viewAlerts() {
  const pre = current.alertPrefill || {};
  current.alertPrefill = null;
  const isMac = navigator.platform.includes("Mac");
  $("#view").innerHTML = `<div class="pn al-info">${ICO_BELL2}<span>Fiyat alarmları dakikada bir, KAP bildirimleri 5 dakikada bir, uygulama açıkken kontrol edilir. Tetiklenince ekranın köşesinde${isMac ? " ve Mac'in bildirim merkezinde" : " ve tarayıcı bildirimi olarak"} görünür.</span><span class="fl"></span><span id="notifst"></span></div>
    <div class="al">
      <section class="pn al-l" aria-labelledby="yat"><div class="ph"><h2 class="h2" id="yat">YENİ ALARM</h2></div>
        <form id="alf" class="pbody" autocomplete="off" style="padding:14px">
          <div class="seg wide" role="group" aria-label="Tür" id="alk">${[["stock", "Hisse"], ["index", "Endeks"], ["fx", "Kur / emtia"]].map(([k, l]) => `<button type="button" data-k="${k}">${l}</button>`).join("")}</div>
          <label class="lb" id="alsw">Sembol<input class="in" id="als" value="${esc(pre.symbol || "")}" spellcheck="false"></label>
          <label class="lb" id="alfxw" style="display:none">Kur / emtia<select class="in" id="alfx" style="font-family:var(--font-ui)">${(window.FX_LIST || []).map((x) => `<option value="${esc(x.symbol)}">${esc(x.name)}</option>`).join("")}</select></label>
          <label class="lb">Koşul<select class="in" id="alc" style="font-family:var(--font-ui)"><option value="above">Fiyat üstüne çıkarsa ( &gt; )</option><option value="below">Fiyat altına inerse ( &lt; )</option><option value="move">Günlük hareket en az ( % )</option></select></label>
          <label class="lb">Değer<input class="in" id="alv" value="${esc(pre.value ?? "")}" inputmode="decimal"></label>
          <div class="al-px" id="alpx"></div>
          <button class="btn">Alarm kur</button>
          <div class="al-cmd"><span class="sub">Komut çubuğundan</span><div class="chips"><span class="kbd">ALARM THYAO &gt; 320</span><span class="kbd">ALARM ASELS &lt; 300</span><span class="kbd">ALARM GARAN %5</span></div></div>
        </form></section>
      <div class="al-r">
        <section class="pn" aria-labelledby="kapt"><div class="ph"><h2 class="h2" id="kapt">KAP BİLDİRİM ALARMI</h2><span class="sub" id="kaps"></span><span class="fl"></span>
          <button type="button" class="btn2" id="kapchk" style="height:28px">Şimdi kontrol et</button>
          <div class="seg sm" role="group" aria-label="KAP bildirim alarmı" id="kapseg"><button type="button" data-k="1">Açık</button><button type="button" data-k="0">Kapalı</button></div></div>
          <div id="kapl"><div class="empty">yükleniyor…</div></div></section>
        <section class="pn" aria-labelledby="ttt"><div class="ph"><h2 class="h2" id="ttt">TETİKLENENLER</h2><span class="sub" id="alevs"></span></div><div id="alev"><div class="empty">yükleniyor…</div></div></section>
        <section class="pn" aria-labelledby="akt"><div class="ph"><h2 class="h2" id="akt">AKTİF ALARMLAR</h2><span class="sub" id="allists"></span></div><div id="allist"><div class="empty">yükleniyor…</div></div></section>
      </div>
    </div>`;
  let kind = pre.kind || "stock";
  const syncKind = () => {
    $("#alk").querySelectorAll("button").forEach((b) => { b.classList.toggle("on", b.dataset.k === kind); b.setAttribute("aria-pressed", b.dataset.k === kind); });
    $("#alsw").style.display = kind === "fx" ? "none" : ""; $("#alfxw").style.display = kind === "fx" ? "" : "none";
    $("#als").placeholder = kind === "index" ? "XU100" : "THYAO";
    hint();
  };
  $("#alk").onclick = (e) => { const b = e.target.closest("button[data-k]"); if (b) { kind = b.dataset.k; syncKind(); } };
  if (!window.FX_LIST) api("/api/fx").then((l) => { window.FX_LIST = l; if ($("#alfx")) { $("#alfx").innerHTML = l.map((x) => `<option value="${esc(x.symbol)}">${esc(x.name)}</option>`).join(""); hint(); } }).catch(() => {});
  // Son fiyat ve hedefe uzaklık ipucu
  let ht, lastPx = null;
  const hint = () => {
    clearTimeout(ht);
    ht = setTimeout(async () => {
      const el = $("#alpx");
      if (!el) return;
      let q = null;
      if (kind === "fx") q = (window.FX_LIST || []).find((x) => x.symbol === $("#alfx").value);
      else {
        const sym = norm($("#als").value.trim()).replace(/\.IS$/, "");
        if (!sym) { el.innerHTML = ""; return; }
        if (kind === "index") q = (overviewData?.indices || []).find((x) => x.symbol === sym);
        else q = quoteCache[sym] || (await fetchQuotes([sym]).catch(() => []))[0];
      }
      lastPx = q && q.last != null ? q.last : null;
      const v = parseNum($("#alv").value), c = $("#alc").value;
      el.innerHTML = lastPx == null ? (kind === "index" ? "" : '<span class="d3">Son fiyat alınamadı</span>')
        : `<span>Son fiyat <span class="m d2">${fmt(lastPx, lastPx < 100 ? 4 : 2)}</span></span>${c !== "move" && !isNaN(v) ? `<span>Uzaklık <span class="m d2">${pct((v / lastPx - 1) * 100)}</span></span>` : c === "move" && q.pct != null ? `<span>Bugün <span class="m ${cls(q.pct)}">${pct(q.pct)}</span></span>` : ""}`;
    }, 250);
  };
  ["als", "alv"].forEach((id) => ($("#" + id).oninput = hint));
  $("#alc").onchange = hint; $("#alfx").onchange = hint;
  syncKind();
  const st = () => {
    const el = $("#notifst");
    if (!el) return;
    if (!("Notification" in window)) { el.innerHTML = '<span class="tag"><span aria-hidden="true">×</span> Tarayıcı bildirimi desteklenmiyor</span>'; return; }
    const p = Notification.permission;
    el.innerHTML = p === "granted" ? `<span class="tag pu">${ICO_CHECK}Bildirim izni verildi</span>`
      : p === "denied" ? '<span class="tag pd"><span aria-hidden="true">×</span> Bildirim engellendi · tarayıcı ayarlarından açabilirsin</span>'
      : '<button type="button" class="btn2" id="notif" style="height:30px"><span aria-hidden="true" style="color:var(--accentText)">!</span> Tarayıcı bildirimlerine izin ver</button>';
    const b = $("#notif");
    if (b) b.onclick = async () => { await Notification.requestPermission(); st(); };
  };
  st();
  $("#alf").onsubmit = async (e) => {
    e.preventDefault();
    const symbol = kind === "fx" ? $("#alfx").value : norm($("#als").value.trim()).replace(/\.IS$/, "");
    const value = parseNum($("#alv").value);
    if (!symbol || isNaN(value)) return toast("Sembol ve değer gir");
    try { await api("/api/alerts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ symbol, kind, cond: $("#alc").value, value }) }); toast("Alarm kuruldu: " + symbol); renderAlerts(); pollAlertEvents(false); }
    catch (err) { toast(err.message, 7000, true); }
  };
  renderAlerts();
  renderKap();
  $("#kapseg").onclick = async (e) => {
    const b = e.target.closest("button[data-k]");
    if (!b) return;
    await api("/api/kap", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: b.dataset.k === "1" }) }).catch((err) => toast(err.message));
    renderKap();
  };
  $("#kapchk").onclick = async () => {
    const b = $("#kapchk");
    b.disabled = true; b.textContent = "Kontrol ediliyor…";
    try { const r = await api("/api/kap/check", { method: "POST" }); toast(r.new ? `${r.new} yeni KAP bildirimi` : "Yeni KAP bildirimi yok"); pollAlertEvents(false); }
    catch (err) { toast(err.message); }
    finally { if ($("#kapchk")) { b.disabled = false; b.textContent = "Şimdi kontrol et"; renderKap(); } }
  };
}

// KAP bildirim alarmı: izleme listesi + portföydeki hisselerin yeni bildirimleri
async function renderKap() {
  const d = await api("/api/kap").catch(() => null);
  if (!d || !$("#kapl")) return;
  $("#kapseg").querySelectorAll("button").forEach((b) => { const on = (b.dataset.k === "1") === d.enabled; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
  $("#kapchk").hidden = !d.enabled;
  const last = d.last_check ? new Date(d.last_check * 1000).toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" }) : null;
  $("#kaps").textContent = d.enabled ? `${d.symbols.length} hisse izleniyor${last ? " · son kontrol " + last : ""}` : "kapalı";
  const syms = d.symbols.length ? `<span class="m">${d.symbols.map(esc).join(" · ")}</span>` : "İzleme listen ve portföyün boş.";
  if (!d.enabled) { $("#kapl").innerHTML = `<div class="empty">KAP bildirim alarmı kapalı. Açınca izleme listendeki ve portföyündeki hisselere yeni bildirim düştüğünde haber verilir.</div>`; return; }
  $("#kapl").innerHTML = (d.items.length ? `<ul class="kapl kapa">${d.items.map((k) => `<li><span class="m d3">${esc(kapDate(k.date))}</span>
      <a href="#hisse/${esc(k.symbol)}" class="sym" data-go="${esc(k.symbol)}">${esc(k.symbol)}</a>
      ${k.url ? `<a href="${esc(k.url)}" target="_blank" rel="noopener" class="kt">${esc(k.title)}</a>` : `<span class="kt">${esc(k.title)}</span>`}</li>`).join("")}</ul>`
    : `<div class="empty">Henüz yeni bildirim yok. İlk kontrolde mevcut bildirimler kaydedilir, sonrasında gelen her yeni bildirim burada ve bildirim olarak görünür.</div>`)
    + `<div class="kapf sub">İzlenen hisseler: ${syms}</div>`;
  $("#kapl").querySelectorAll("[data-go]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); go("hisse", a.dataset.go); }));
}

async function renderAlerts() {
  const d = await api("/api/alerts").catch(() => ({ alerts: [], events: [] }));
  if (!$("#allist")) return;
  const syms = { stock: [], index: [], fx: [] };
  d.alerts.forEach((a) => syms[a.kind || "stock"].push(a.symbol));
  const qs = {};
  if (syms.stock.length) (await fetchQuotes([...new Set(syms.stock)]).catch(() => [])).forEach((q) => (qs["stock:" + q.symbol] = q));
  if (syms.fx.length || syms.index.length) {
    const fx = window.FX_LIST || (await api("/api/fx").catch(() => []));
    fx.forEach((q) => (qs["fx:" + q.symbol] = q));
    (overviewData?.indices || []).forEach((q) => (qs["index:" + q.symbol] = q));
  }
  if (!$("#allist")) return;
  const label = (a) => (a.kind === "fx" ? (window.FX_LIST || []).find((x) => x.symbol === a.symbol)?.name || a.symbol : a.symbol);
  const val = (a) => (a.cond === "move" ? "%" + fmt(a.value, a.value % 1 ? 1 : 0) : fmt(a.value, a.value < 100 ? 4 : 2));
  const symHtml = (a) => (a.kind === "stock" || !a.kind ? `<a href="#hisse/${esc(a.symbol)}" class="sym" data-go="${esc(a.symbol)}">${esc(label(a))}</a>` : `<span class="sym">${esc(label(a))}</span>`);
  const rows = d.alerts.map((a) => {
    const q = qs[(a.kind || "stock") + ":" + a.symbol] || {};
    return { ...a, q, last: q.last, dist: a.cond !== "move" && q.last ? (a.value / q.last - 1) * 100 : null };
  });
  const act = rows.filter((r) => r.active), trig = rows.filter((r) => !r.active).sort((a, b) => String(b.triggered_at || "").localeCompare(String(a.triggered_at || "")));
  $("#allists").textContent = act.length ? `${act.length} alarm` : "";
  $("#alevs").textContent = trig.length ? `${trig.length} alarm` : "";
  $("#allist").innerHTML = act.length ? `<div style="overflow-x:auto"><table class="t" style="min-width:640px"><thead><tr><th scope="col">Sembol</th><th scope="col" style="text-align:left">Koşul</th><th scope="col">Hedef</th><th scope="col">Son</th><th scope="col">Uzaklık</th><th scope="col">Kuruldu</th><th scope="col" class="xc"><span class="sr">İşlem</span></th></tr></thead><tbody>
    ${act.map((r) => `<tr><td>${symHtml(r)}</td><td style="text-align:left;font-family:var(--font-ui)">${COND_LABEL[r.cond] || r.cond}</td><td>${val(r)}</td>
      <td class="d2">${r.cond === "move" ? (r.q.pct != null ? pct(r.q.pct) + " bugün" : "—") : r.last == null ? "—" : fmt(r.last, r.last < 100 ? 4 : 2)}</td><td>${r.dist == null ? "—" : pct(r.dist)}</td>
      <td class="d2">${esc(shortDay(r.created))}</td><td class="xc"><button type="button" class="xb del" data-id="${r.id}" aria-label="${esc(label(r))} alarmını sil" title="Sil">${X_ICON}</button></td></tr>`).join("")}</tbody></table></div>`
    : '<div class="empty">Aktif alarm yok. Soldaki formdan ya da komutla kurabilirsin.</div>';
  $("#alev").innerHTML = trig.length ? trig.map((r) => `<div class="al-t">${symHtml(r)}<span>${COND_LABEL[r.cond] || r.cond} ${val(r)}</span>
      ${r.triggered_price != null ? `<span class="m">${fmt(r.triggered_price, r.triggered_price < 100 ? 4 : 2)}</span>` : ""}${r.q.pct != null ? `<span class="${pillCls(r.q.pct)}">${pct(r.q.pct)}</span>` : ""}
      <span class="sub">${esc(shortDay(r.triggered_at))} ${esc(hhmm(r.triggered_at))}'de tetiklendi</span><span class="fl"></span>
      <button type="button" class="btn2 re" data-id="${r.id}" style="height:30px">Yeniden kur</button><button type="button" class="btn2 del" data-id="${r.id}" style="height:30px">Kaldır</button></div>`).join("")
    : '<div class="empty">Henüz tetiklenen alarm yok</div>';
  document.querySelectorAll("#allist .del, #alev .del").forEach((b) => (b.onclick = async () => { await api("/api/alerts/" + b.dataset.id, { method: "DELETE" }); renderAlerts(); pollAlertEvents(false); }));
  document.querySelectorAll("#alev .re").forEach((b) => (b.onclick = async () => { await api(`/api/alerts/${b.dataset.id}/reactivate`, { method: "POST" }); renderAlerts(); pollAlertEvents(false); }));
  document.querySelectorAll("#allist [data-go], #alev [data-go]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); go("hisse", a.dataset.go); }));
}

// Alarm bildirimlerini her sayfada dinle
async function pollAlertEvents(first) {
  const d = await api("/api/alerts").catch(() => null);
  if (!d) return;
  let seen = 0;
  try { seen = +localStorage.getItem("eb-alert-seen") || 0; } catch {}
  const fresh = d.events.filter((e) => e.time > seen).reverse();
  if (fresh.length) {
    try { localStorage.setItem("eb-alert-seen", String(Math.max(...d.events.map((e) => e.time)))); } catch {}
    if (!first || Date.now() / 1000 - fresh[fresh.length - 1].time < 600) {
      fresh.forEach((e) => {
        toast((e.kind === "kap" ? "📄 " : "🔔 ") + e.text, 10000);
        if ("Notification" in window && Notification.permission === "granted" && document.hidden) new Notification(e.kind === "kap" ? "Yeni KAP bildirimi" : "EB Terminal alarmı", { body: e.text });
      });
    }
    if (current.view === "alarmlar") { renderAlerts(); renderKap(); }
  }
  const n = d.alerts.filter((a) => a.active).length;
  const b = document.querySelector('#nav [data-v="alarmlar"] .nb');
  if (b) { b.textContent = n || ""; b.hidden = !n; b.title = n ? `${n} etkin alarm` : ""; }
}

// ============================================================ FONLAR (TEFAS)
async function viewFunds() {
  const type = current.fundType || "YAT";
  $("#view").innerHTML = `<div class="fd">
    <section class="pn fd-l" aria-labelledby="flt"><div class="ph"><h2 class="h2" id="flt">TEFAS FONLARI</h2><span class="sub">TEFAS · Takasbank · fiyatlar günde bir açıklanır</span></div>
      <form class="fd-f" id="fsf" role="search"><input class="in" type="search" id="fsq" placeholder="Fon kodu veya adı ara (örn. AFA, teknoloji)" aria-label="Fon ara" autocomplete="off">
        <div class="chips" role="group" aria-label="Fon türü" id="ftype">${[["YAT", "Yatırım fonları"], ["EMK", "Emeklilik fonları"]].map(([k, l]) => `<button type="button" class="chip${k === type ? " on" : ""}" aria-pressed="${k === type}" data-k="${k}">${l}</button>`).join("")}</div></form>
      <div id="flist"><div class="empty">yükleniyor…</div></div></section>
    <section class="pn fd-r" id="fdet" aria-label="Fon ayrıntısı"><div class="empty">Ayrıntı için soldan bir fon seç</div></section>
  </div>`;
  $("#ftype").onclick = (e) => { const b = e.target.closest("button[data-k]"); if (b) { current.fundType = b.dataset.k; viewFunds(); } };
  const r1 = (v, d = 1) => (v == null ? "—" : pct(v, d));
  const showList = (rows, searching) => sortableTable($("#flist"), [
    { key: "fund_code", label: "Fon", fmt: (v, r) => `<span class="sym">${esc(v)}</span><span class="nm fnm" title="${esc(r.name || "")}">${esc(shortName(r.name || ""))}</span>` },
    ...(searching ? [] : [
      { key: "return_1m", label: "1 ay", fmt: (v) => r1(v), color: true },
      { key: "return_ytd", label: "Yılbaşı", fmt: (v) => r1(v), color: true },
      { key: "return_1y", label: "1 yıl", fmt: (v) => r1(v), color: true },
      { key: "return_3y", label: "3 yıl", fmt: (v) => r1(v, 0), color: true },
    ]),
  ], rows, { sortKey: searching ? null : "return_1y", onRow: (r) => fundDetail(r.fund_code), empty: "Fon bulunamadı", cls: "fd-t", after: (t) => t.querySelectorAll("tr[data-i]").forEach((tr) => tr.classList.toggle("sel", tr.querySelector(".sym")?.textContent === current.fund)) });
  let top = [];
  api("/api/funds/top?fund_type=" + type).then((r) => { top = r; if ($("#fsq") && !$("#fsq").value) showList(top, false); }).catch(() => ($("#flist").innerHTML = '<div class="empty"><span aria-hidden="true">!</span> Fon listesi alınamadı</div>'));
  let t;
  $("#fsq").oninput = (e) => {
    clearTimeout(t);
    const q = e.target.value.trim();
    if (q.length < 2) return showList(top, false);
    t = setTimeout(async () => showList(await api("/api/funds/search?q=" + encodeURIComponent(q)).catch(() => []), true), 300);
  };
  $("#fsf").onsubmit = (e) => { e.preventDefault(); const q = $("#fsq").value.trim(); if (/^[A-Za-z0-9]{3}$/.test(q)) fundDetail(q.toUpperCase()); };
  if (current.fund) fundDetail(current.fund);
}

async function fundDetail(code) {
  current.fund = code;
  const el = $("#fdet");
  if (!el) return;
  el.innerHTML = '<div class="empty">yükleniyor…</div>';
  let d;
  try { d = await api("/api/fund/" + code); } catch (e) { el.innerHTML = `<div class="empty"><span aria-hidden="true">×</span> ${esc(e.message)}</div>`; return; }
  if (current.fund !== code || !$("#fdet")) return;
  const i = d.info;
  const rets = [["Günlük", i.daily_return], ["1 ay", i.return_1m], ["3 ay", i.return_3m], ["6 ay", i.return_6m], ["Yılbaşı", i.return_ytd], ["1 yıl", i.return_1y], ["3 yıl", i.return_3y], ["5 yıl", i.return_5y]].filter((r) => r[1] != null);
  const alloc = (d.allocation || []).map((a) => ({ name: a.asset_type || a.asset_name || a.name || Object.values(a)[0], w: a.weight ?? a.Weight ?? Object.values(a).find((v) => typeof v === "number") })).filter((a) => a.w > 0).sort((a, b) => b.w - a.w).slice(0, 8);
  const risk = i.risk_value != null ? Math.round(i.risk_value) : null;
  const rbar = [1, 2, 3, 4, 5, 6, 7].map((k) => `<i style="background:${risk != null && k <= risk ? (k >= 6 ? "var(--down)" : k >= 4 ? "var(--orange)" : "var(--blue)") : "var(--track)"}"></i>`).join("");
  const pxShort = i.price != null ? fmt(i.price, 4) : "1,23";
  el.innerHTML = `<div class="ph"><div class="fd-h"><h2 class="h2" style="font-size:15px">${esc(code)}</h2><span class="fd-n" title="${esc(i.name || "")}">${esc(shortName(i.name || ""))}</span></div><span class="fl"></span><button type="button" class="btn" id="fadd" style="height:32px">Portföye ekle</button></div>
    <form class="fd-add" id="faddf" hidden><label class="lb">Pay<input class="in" id="faq" inputmode="decimal" placeholder="1000" required></label><label class="lb">Birim maliyet (₺)<input class="in" id="fac" inputmode="decimal" value="${i.price != null ? fmt(i.price, 6).replace(/\./g, "") : ""}" required></label><button class="btn">Ekle</button><button type="button" class="btn2" id="faddx">Vazgeç</button></form>
    <div class="fd-k"><div><span class="sub">Fiyat</span><span class="m">${fmt(i.price, 6)} ₺</span><span class="m ${cls(i.daily_return)}" style="font-size:12px;font-weight:400">${pct(i.daily_return)} · ${esc(dayFmt(i.date) || "")}</span></div>
      <div><span class="sub">Fon büyüklüğü</span><span class="m">${i.fund_size != null ? big(i.fund_size) + " ₺" : "—"}</span></div>
      <div><span class="sub">Yatırımcı</span><span class="m">${fmt(i.investor_count, 0)}</span></div>
      <div><span class="sub">Risk değeri <span class="m" style="color:var(--text)">${risk != null ? risk + "/7" : "—"}</span></span><span class="rbar" aria-hidden="true">${rbar}</span></div></div>
    <div class="fd-c"><div class="h3r"><span class="sub">Fiyat</span><span class="fl"></span><span class="sub" id="fpf"></span><div class="seg sm" role="group" aria-label="Dönem" id="fper"></div></div><div class="chart home" id="fch"></div></div>
    <div class="fd-ret">${rets.map(([k, v]) => `<div><span class="sub">${k}</span><span class="m ${cls(v)}">${pct(v)}</span></div>`).join("")}</div>
    <div class="fd-i"><div><h3 class="h3">BİLGİLER</h3><dl class="fd-dl"><div><dt>Kategori</dt><dd>${esc(i.category || i.fund_type || "—")}</dd></div><div><dt>Kurucu</dt><dd>${esc(i.founder || "—")}</dd></div></dl></div>
      <div><h3 class="h3">VARLIK DAĞILIMI</h3>${alloc.length ? `<div class="dlist wide">${alloc.map((a) => `<div><span>${esc(a.name)}</span><span class="dtr"><i style="width:${Math.min(100, a.w)}%;background:var(--blue)"></i></span><span class="m d2">%${fmt(a.w, 1)}</span></div>`).join("")}</div>` : '<div class="sub">Veri yok</div>'}</div></div>
    <div class="pfoot"><span class="sub">Komutla portföye ekle:</span><span class="kbd">FONAL ${esc(code)} 1000 ${esc(pxShort)}</span></div>`;
  $("#fadd").onclick = () => { $("#faddf").hidden = false; $("#faq").focus(); };
  $("#faddx").onclick = () => ($("#faddf").hidden = true);
  $("#faddf").onsubmit = (e) => { e.preventDefault(); run(`FONAL ${code} ${$("#faq").value.trim()} ${$("#fac").value.trim()}`); };
  let per = current.fundPer || "1y";
  const drawP = () => {
    const seg = $("#fper");
    seg.innerHTML = segHtml([["1mo", "1A"], ["3mo", "3A"], ["6mo", "6A"], ["1y", "1Y"], ["5y", "5Y"]], per);
    segBind(seg, (k) => { per = current.fundPer = k; drawP(); });
    api(`/api/history/fund/${code}?period=${per}`).then((pts) => {
      if (!$("#fch") || current.fund !== code) return;
      lineChart($("#fch"), pts, { dec: 4, color: "var(--blue)" });
      const ok = (pts || []).filter((x) => x.v != null);
      $("#fpf").innerHTML = ok.length > 1 ? `${PER_LBL[per] || PER_LBL2[per]} <span class="m ${cls(ok[ok.length - 1].v - ok[0].v)}">${pct((ok[ok.length - 1].v / ok[0].v - 1) * 100, 1)}</span>` : "";
    }).catch(() => { if ($("#fch")) $("#fch").innerHTML = '<div class="empty">Grafik verisi alınamadı</div>'; });
  };
  drawP();
  $("#flist")?.querySelectorAll("tr[data-i]").forEach((tr) => tr.classList.toggle("sel", tr.querySelector(".sym")?.textContent === code));
}

// ============================================================ EKONOMİK TAKVİM
const COUNTRY = { TR: "Türkiye", US: "ABD", EU: "Euro Bölgesi", DE: "Almanya", GB: "İngiltere", CN: "Çin", JP: "Japonya" };
async function viewCalendar() {
  const mode = current.calMode || "ekonomik";
  const topTabs = `<div class="scr-top"><nav class="seg" aria-label="Takvim türü" id="caltabs">${segHtml([["ekonomik", "Ekonomik takvim"], ["kurumsal", "Temettü & Sermaye artırımı"]], mode)}</nav></div><div id="calwrap"></div>`;
  $("#view").innerHTML = topTabs;
  segBind($("#caltabs"), (k) => { current.calMode = k; viewCalendar(); });
  const host = $("#calwrap");
  if (mode === "kurumsal") return viewCorporateCalendar(host);

  current.calPeriod = current.calPeriod || "1w";
  current.calCountries = current.calCountries || ["TR", "US"];
  current.calImp = current.calImp ?? "";
  host.innerHTML = `<div class="pn cal-f">
      <div class="seg" role="group" aria-label="Aralık" id="calp"></div>
      <div class="chips" role="group" aria-label="Ülke"><span class="sub">Ülke</span><span id="calc" class="chips"></span></div>
      <div class="chips"><span class="sub">Önem</span><div class="seg" role="group" aria-label="Önem" id="cali"></div></div>
      <span class="fl"></span><span class="sub">Saatler İstanbul · kaynak doviz.com</span></div>
    <section class="pn cal" aria-label="Ekonomik takvim"><div id="calbody"><div class="empty">yükleniyor…</div></div>
      <p class="sub scr-f">Komut: <span class="kbd">TAKVİM</span> · TCMB faiz kararı ve TÜİK enflasyon gibi yerel veriler TR altında yer alır. Açıklanan değerler veri yayınlandıktan birkaç dakika sonra gelir.</p></section>`;
  const p = $("#calp"); p.innerHTML = segHtml([["1d", "Bugün"], ["1w", "Bu hafta"], ["2w", "2 hafta"], ["1mo", "1 ay"]], current.calPeriod);
  segBind(p, (k) => { current.calPeriod = k; viewCalendar(); });
  const ib = $("#cali"); ib.innerHTML = segHtml([["", "Tümü"], ["mid", "Orta ve yüksek"], ["high", "Yüksek değerli"]], current.calImp);
  segBind(ib, (k) => { current.calImp = k; viewCalendar(); });
  $("#calc").innerHTML = Object.entries(COUNTRY).map(([k, n]) => `<button type="button" class="chip${current.calCountries.includes(k) ? " on" : ""}" aria-pressed="${current.calCountries.includes(k)}" data-k="${k}">${flagSvg(k)}${n}</button>`).join("");
  $("#calc").onclick = (e) => { const b = e.target.closest("button[data-k]"); if (!b) return; const s = new Set(current.calCountries); s.has(b.dataset.k) ? s.delete(b.dataset.k) : s.add(b.dataset.k); current.calCountries = [...s]; viewCalendar(); };
  const rows = await api(`/api/calendar?period=${current.calPeriod}&countries=${current.calCountries.join(",")}&importance=${current.calImp}`).catch(() => []);
  if (!$("#calbody")) return;
  if (!rows.length) { $("#calbody").innerHTML = '<div class="empty">Bu aralıkta etkinlik yok ya da takvim alınamadı</div>'; return; }
  const byDay = {};
  rows.forEach((r) => { const d = String(r.Date || "").slice(0, 10); (byDay[d] = byDay[d] || []).push(r); });
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Istanbul" });
  $("#calbody").innerHTML = `<div style="overflow-x:auto"><table class="t cal-t"><thead><tr><th scope="col">Saat</th><th scope="col" style="text-align:left">Ülke</th><th scope="col" style="text-align:left">Önem</th><th scope="col" style="text-align:left">Olay</th><th scope="col">Dönem</th><th scope="col">Beklenti</th><th scope="col">Önceki</th><th scope="col">Açıklanan</th></tr></thead><tbody>
    ${Object.keys(byDay).sort().map((d) => {
      const dt = new Date(d + "T00:00:00");
      const label = isNaN(dt) ? d : dt.toLocaleDateString("tr-TR", { weekday: "long", day: "numeric", month: "long" }).replace(/^./, (c) => c.toLocaleUpperCase("tr-TR"));
      return `<tr class="day"><td colspan="8">${esc(label)}${d === today ? '<span class="tag acc">BUGÜN</span>' : ""}</td></tr>`
        + byDay[d].sort((a, b) => String(a.Time).localeCompare(String(b.Time))).map((r) => `<tr><td class="d2">${esc(r.Time || "—")}</td><td style="text-align:left">${countryHtml(r.Country)}</td><td style="text-align:left">${importanceHtml(r.Importance)}</td>
          <td style="text-align:left;white-space:normal;font-family:var(--font-ui)">${esc(r.Event || "")}</td><td class="d3">${esc(r.Period || "")}</td><td class="d2">${esc(r.Forecast ?? "—")}</td><td class="d2">${esc(r.Previous ?? "—")}</td><td style="font-weight:600">${esc(r.Actual ?? "—")}</td></tr>`).join("");
    }).join("")}</tbody></table></div>`;
}

// ============================================================ HİSSE SAYFASI SEKMELERİ
const STOCK_TABS = [["ozet", "Özet"], ["mali", "Mali tablolar"], ["sektor", "Sektör"], ["ai", "AI yorumu"], ["analist", "Analist"], ["temettu", "Temettü"], ["ortaklik", "Ortaklık yapısı"], ["not", "Notlarım"]];
function mountStockTabs(el, s, d) {
  // Hisse verisi sonradan gelince sekmeler yeniden çizilir; AI sekmesi veriye ihtiyaç duymaz, süren yorum kesilmesin
  if (d && current.stockTab === "ai" && el.dataset.ai === s && el.querySelector(".ai, .empty")) { el.dataset.ai = ""; mountStockTabs.data = d; return; }
  d = d || (mountStockTabs.sym === s ? mountStockTabs.data : null);
  if (mountStockTabs.sym !== s) stopAi();
  Object.assign(mountStockTabs, { sym: s, data: d });
  if (current.stockTab !== "ai") stopAi();
  el.dataset.ai = current.stockTab === "ai" ? s : "";
  const tab = current.stockTab || "ozet";
  el.innerHTML = `<nav class="stabs" aria-label="Hisse sekmeleri">${STOCK_TABS.map(([k, l]) => `<button type="button" data-k="${k}" class="${k === tab ? "on" : ""}" aria-current="${k === tab ? "page" : "false"}">${l}</button>`).join("")}</nav>
    <section class="pn sbody" id="sbody" aria-label="${esc((STOCK_TABS.find((t) => t[0] === tab) || STOCK_TABS[0])[1])}"></section>`;
  el.querySelector(".stabs").onclick = (e) => { const b = e.target.closest("button[data-k]"); if (b && b.dataset.k !== current.stockTab) { current.stockTab = b.dataset.k; el.dataset.ai = ""; mountStockTabs(el, s, mountStockTabs.data); } };
  const body = $("#sbody");
  ({ ozet: tabSummary, mali: window.tabFinancialsExt || tabFinancials, sektor: window.tabPeers, ai: tabAi, analist: tabAnalyst, temettu: tabDividends, ortaklik: tabHolders, not: tabNotes }[tab] || tabSummary)(body, s, d);
}

// KAP tarihleri: "2026-11-26 18:32:00" ya da "26.11.2026 18:32" -> "26.11 18:32"
function kapDate(x) {
  const t = String(x || "");
  let m = /(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(t);
  if (m) return `${m[3]}.${m[2]}${m[4] ? " " + m[4] + ":" + m[5] : "." + m[1]}`;
  m = /(\d{2})[./](\d{2})[./](\d{4})(?:\s+(\d{2}):(\d{2}))?/.exec(t);
  if (m) return `${m[1]}.${m[2]}${m[4] ? " " + m[4] + ":" + m[5] : "." + m[3]}`;
  return t;
}
const dayFmt = (x) => { const t = String(x || ""); const m = /(\d{4})-(\d{2})-(\d{2})/.exec(t); return m ? `${m[3]}.${m[2]}.${m[1]}` : t; };

function tabSummary(el, s, d) {
  if (!d) { el.innerHTML = '<div class="empty">yükleniyor…</div>'; return; }
  const m = d.metrics || {}, last = d.quote && d.quote.last;
  const tiles = [["F/K", fmt(m.pe)], ["PD/DD", fmt(m.pb)], ["Piyasa değeri", m.market_cap != null ? big(m.market_cap) + " ₺" : "—"],
    ["Yabancı oranı", m.foreign_ratio != null ? "%" + fmt(m.foreign_ratio, 1) : "—"], ["Halka açıklık", m.free_float != null ? "%" + fmt(m.free_float, 1) : "—"],
    ["50 / 200 gün ort.", `${fmt(m.ma50)} <span class="d3">·</span> ${fmt(m.ma200)}`]];
  let range = "";
  if (m.year_low != null && m.year_high != null && m.year_high > m.year_low) {
    const p = last != null ? Math.max(0, Math.min(100, ((last - m.year_low) / (m.year_high - m.year_low)) * 100)) : null;
    range = `<div class="r52"><span class="sub">52 haftalık aralık</span><div class="r52b"><span>${fmt(m.year_low)}</span><span class="r52t">${p != null ? `<i style="left:${p.toFixed(1)}%"></i>` : ""}</span><span>${fmt(m.year_high)}</span></div></div>`;
  }
  const kap = d.kap || [], exp = d.expected || [];
  el.innerHTML = `<div class="sumg">
    <div class="sc1"><h3 class="h3">TEMEL VERİLER <span class="sub">İş Yatırım</span></h3>
      <div class="tiles">${tiles.map(([k, v]) => `<div><span class="sub">${k}</span><span class="m">${v}</span></div>`).join("")}</div>${range}</div>
    <div class="sc2"><div class="h3r"><h3 class="h3">KAP BİLDİRİMLERİ</h3><span class="sub">son ${kap.length}</span><span class="fl"></span><a href="https://www.kap.org.tr" target="_blank" rel="noopener" class="lnk">KAP'ta aç ↗</a></div>
      ${kap.length ? `<ul class="kapl">${kap.map((k) => `<li><a href="${esc(k.url)}" target="_blank" rel="noopener"><span class="m d3">${esc(kapDate(k.date))}</span><span class="kt" title="${esc(k.title)}">${esc(k.title)}</span></a></li>`).join("")}</ul>` : '<div class="empty">Bildirim bulunamadı</div>'}</div>
    <div class="sc3"><h3 class="h3">BEKLENEN BİLDİRİMLER</h3>
      ${exp.length ? exp.map((e) => `<div class="expi"><span>${esc(e.subject || "")}${e.period || e.year ? ` · ${esc([e.year, e.period].filter(Boolean).join("/"))}` : ""}</span><span class="sub">Son tarih <span class="m d2">${esc(dayFmt(e.end || e.start))}</span></span></div>`).join("") : '<div class="sub">Beklenen bildirim yok</div>'}</div>
  </div>`;
}

// ---------------------------------------------------------------- Mali tablolar (tasarım: HisseMali)
// Grafikte iki kalem yan yana çubuk (mavi, turuncu); tablodan bir satıra tıklayınca o kalem grafiğe girer.
const FIN_PAIR = {
  income: [/satış gelir|hasılat|net satış/i, /dönem kar|net kar|ana ortaklık.*kar|dönem net kâr/i],
  balance: [/toplam varlık|aktif toplam|toplam aktif/i, /toplam özkaynak|özkaynaklar|ana ortaklığa ait özkaynak/i],
  cashflow: [/işletme faaliyet|faaliyetlerden.*nakit/i, /serbest nakit|yatırım faaliyet/i],
};
const finPer = (p, q) => {
  const m = /(\d{4})\D*(\d{1,2})?\D*$/.exec(String(p));
  if (!m) return String(p);
  if (!q) return m[1];
  const mo = +(m[2] || 12), qq = /Q|Ç/i.test(String(p)) ? mo : Math.ceil(mo / 3); // İş Yatırım ay yazar: 2026/9 -> 3. çeyrek
  return `${m[1].slice(2)}/Ç${Math.min(4, Math.max(1, qq))}`;
};
async function tabFinancials(el, s) {
  current.finStmt = current.finStmt || "income";
  current.finQ = current.finQ ?? true;
  el.innerHTML = `<div class="fin-h"><div class="seg" role="group" aria-label="Tablo" id="fst"></div><div class="seg" role="group" aria-label="Dönem" id="fq"></div>
      <span class="lg" id="fk1"></span><span class="lg" id="fk2"></span><span class="fl"></span>
      <span class="sub">milyon ₺ · İş Yatırım (KAP raporlarından) · Komut: <span class="kbd">MALİ ${esc(s)}</span></span></div>
    <div class="bc" id="fbar"></div><div id="ftbl" class="fin-t"><div class="empty">yükleniyor…</div></div>`;
  const seg = (box, items, cur, fn) => { box.innerHTML = items.map(([k, l]) => `<button type="button" data-k="${k}" class="${k === cur ? "on" : ""}" aria-pressed="${k === cur}">${l}</button>`).join(""); box.onclick = (e) => { const b = e.target.closest("button[data-k]"); if (b) fn(b.dataset.k); }; };
  seg($("#fst"), [["income", "Gelir tablosu"], ["balance", "Bilanço"], ["cashflow", "Nakit akışı"]], current.finStmt, (k) => { current.finStmt = k; current.finPick = null; tabFinancials(el, s); });
  seg($("#fq"), [["1", "Çeyreklik"], ["0", "Yıllık"]], current.finQ ? "1" : "0", (k) => { current.finQ = k === "1"; current.finPick = null; tabFinancials(el, s); });
  const d = await api(`/api/financials/${s}?stmt=${current.finStmt}&quarterly=${current.finQ}`).catch(() => ({ rows: [], periods: [] }));
  if (!$("#ftbl")) return;
  if (!d.rows.length) { $("#ftbl").innerHTML = `<div class="empty"><span aria-hidden="true">!</span> ${esc(d.error || "Mali tablo bulunamadı")}</div>`; $("#fbar").innerHTML = ""; return; }
  // Eskiden yeniye sırala
  let periods = d.periods.map((p) => String(p)), rows = d.rows.map((r) => ({ ...r, values: r.values.slice() }));
  if (periods.length > 1 && periods[0] > periods[periods.length - 1]) { periods.reverse(); rows.forEach((r) => r.values.reverse()); }
  const labs = periods.map((p) => finPer(p, current.finQ));
  if (!current.finPick) {
    const [r1, r2] = FIN_PAIR[current.finStmt];
    const i1 = rows.findIndex((r) => r1.test(r.item)), i2 = rows.findIndex((r, i) => i !== i1 && r2.test(r.item));
    current.finPick = [i1 >= 0 ? i1 : 0, i2 >= 0 ? i2 : Math.min(1, rows.length - 1)].filter((x, i, a) => a.indexOf(x) === i);
  }
  const mn = (v) => (v == null ? "—" : fmt(v / 1e6, 0));
  const strong = (r) => /[A-ZÇĞİÖŞÜ]{3}/.test(r.item) && r.item === r.item.toLocaleUpperCase("tr-TR");
  const draw = () => {
    const pick = current.finPick, cols = ["blue", "orange"];
    pick.forEach((i, k) => { const el2 = $("#fk" + (k + 1)); if (el2) el2.innerHTML = `<i style="background:var(--${cols[k]})"></i>${esc(rows[i].item)}`; });
    $("#fk2").style.display = pick.length > 1 ? "" : "none";
    // Çubuk grafik
    const series = pick.map((i) => rows[i].values), n = periods.length;
    const all = series.flat().filter((v) => v != null);
    let hi = Math.max(0, ...all), lo = Math.min(0, ...all);
    if (hi === lo) hi = lo + 1;
    const pad = (hi - lo) * 0.12; hi += hi > 0 ? pad : 0; lo -= lo < 0 ? pad : 0;
    const Y = (v) => 40 + ((hi - v) / (hi - lo)) * 960, gw = 1000 / n, bw = gw * (series.length > 1 ? 0.28 : 0.4);
    let bars = ["", ""], grid = "", ticks = "";
    series.forEach((vals, k) => vals.forEach((v, i) => {
      if (v == null) return;
      const x0 = i * gw + (series.length > 1 ? gw * 0.2 + k * (bw + gw * 0.04) : (gw - bw) / 2), y0 = Y(0), y1 = Y(v);
      bars[k] += `M${x0.toFixed(1)} ${y0.toFixed(1)}V${y1.toFixed(1)}h${bw.toFixed(1)}V${y0.toFixed(1)}Z`;
    }));
    const step = niceStep(hi - lo, 4);
    for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) {
      const y = Y(t);
      grid += `M0 ${y.toFixed(1)}H1000`;
      ticks += `<span style="top:${(y / 10).toFixed(2)}%">${big(t)}</span>`;
    }
    $("#fbar").innerHTML = `<div class="bc-p"><svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true"><path class="g" d="${grid || "M0 0"}"/><path class="z" d="M0 ${Y(0).toFixed(1)}H1000"/>
        <path class="hl" d="M0 0"/><path d="${bars[0] || "M0 0"}" style="fill:var(--blue)"/><path d="${bars[1] || "M0 0"}" style="fill:var(--orange)"/></svg><div class="lc-tip"></div></div>
      <div class="lc-ax">${ticks}</div><div class="lc-d">${labs.map((l, i) => `<span class="m" style="left:${(((i + 0.5) * gw) / 10).toFixed(2)}%">${esc(l)}</span>`).join("")}</div><div></div>`;
    const plot = $("#fbar .bc-p"), tip = $("#fbar .lc-tip"), hl = $("#fbar .hl");
    plot.onmousemove = (e) => {
      const r = plot.getBoundingClientRect(), i = Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - r.left) / r.width) * n)));
      hl.setAttribute("d", `M${(i * gw).toFixed(1)} 0h${gw.toFixed(1)}V1000h${(-gw).toFixed(1)}Z`);
      tip.style.display = "flex";
      tip.style.left = Math.min(76, Math.max(0, ((i + 0.5) * gw) / 10 - 8)) + "%";
      tip.innerHTML = `<span style="color:var(--text)">${esc(labs[i])}</span>${pick.map((pi, k) => `<span><i class="sq" style="background:var(--${cols[k]})"></i>${esc(rows[pi].item)} <b>${mn(rows[pi].values[i])}</b></span>`).join("")}`;
    };
    plot.onmouseleave = () => { hl.setAttribute("d", "M0 0"); tip.style.display = "none"; };
    // Tablo
    $("#ftbl").innerHTML = `<div style="overflow-x:auto"><table class="t fin"><thead><tr><th scope="col">Kalem</th>${labs.map((l) => `<th scope="col">${esc(l)}</th>`).join("")}</tr></thead><tbody>
      ${rows.map((r, i) => { const k = pick.indexOf(i); return `<tr class="click${strong(r) || k >= 0 ? " strong" : ""}${k >= 0 ? " sel" : ""}" data-i="${i}" title="Grafiğe ekle"><td>${k >= 0 ? `<i class="sq" style="background:var(--${cols[k]})"></i>` : ""}${esc(r.item)}</td>${r.values.map((v) => `<td class="${v < 0 ? "dn" : ""}">${mn(v)}</td>`).join("")}</tr>`; }).join("")}</tbody></table></div>
      <div class="sub" style="padding:8px 14px 10px">Bir satıra tıkla → grafiğe girer (en fazla iki kalem). Bankalar için UFRS formatı kullanılır.</div>`;
    $("#ftbl").querySelectorAll("tr[data-i]").forEach((tr) => (tr.onclick = () => {
      const i = +tr.dataset.i, p = current.finPick;
      if (p.includes(i)) { if (p.length > 1) current.finPick = p.filter((x) => x !== i); }
      else current.finPick = [p[p.length - 1], i];
      draw();
    }));
  };
  draw();
}

// ---------------------------------------------------------------- Analist (tasarım: HisseAnalist)
async function tabAnalyst(el, s) {
  el.innerHTML = '<div class="empty">yükleniyor…</div>';
  const [a, st] = await Promise.all([api("/api/analyst/" + s).catch(() => ({})), api("/api/stock/" + s).catch(() => null)]);
  if (!el.isConnected) return;
  const t = a.targets || {}, sm = a.summary || {}, isy = a.isy || {};
  const cur = st?.quote?.last ?? t.current;
  const up = (v) => (cur && v ? ((v / cur - 1) * 100) : null);
  let left = '<div class="sub">Hedef fiyat verisi yok</div>';
  if (t.low != null && t.high != null && t.high >= t.low) {
    const lo = Math.min(t.low, cur ?? t.low), hi = Math.max(t.high, cur ?? t.high), P = (v) => (hi > lo ? ((v - lo) / (hi - lo)) * 100 : 50);
    left = `<div class="an-h"><span class="sub">Ortalama hedef fiyat</span><span class="m an-v">${fmt(t.mean)} ₺</span>${up(t.mean) != null ? `<span class="m ${cls(up(t.mean))}">${pct(up(t.mean), 1)} potansiyel</span>` : ""}</div>
      <div class="an-r"><div class="an-tr"><span class="trk"></span><span class="rng" style="left:${P(t.low).toFixed(1)}%;width:${(P(t.high) - P(t.low)).toFixed(1)}%"></span>
        ${cur != null ? `<span class="cur" style="left:${P(cur).toFixed(1)}%" title="Son fiyat ${fmt(cur)}"></span>` : ""}${t.mean != null ? `<span class="avg" style="left:${P(t.mean).toFixed(1)}%" title="Ortalama hedef ${fmt(t.mean)}"></span>` : ""}</div>
        <div class="an-l"><span>Son fiyat <span class="m" style="color:var(--text)">${fmt(cur)}</span></span><span>En düşük <span class="m d2">${fmt(t.low)}</span></span><span>Medyan <span class="m d2">${fmt(t.median)}</span></span><span>En yüksek <span class="m d2">${fmt(t.high)}</span></span></div></div>`;
  }
  const buy = (sm.strongBuy || 0) + (sm.buy || 0), hold = sm.hold || 0, sell = (sm.sell || 0) + (sm.strongSell || 0), tot = buy + hold + sell;
  const dist = tot ? `<div class="an-d"><span class="sub">Öneri dağılımı · ${tot} kurum</span>
      <div class="dbar">${[[buy, "up"], [hold, "gray"], [sell, "down"]].filter((x) => x[0]).map(([v, c]) => `<span style="flex:${v} 1 0;background:var(--${c})"></span>`).join("")}</div>
      <div class="dleg"><span><i style="background:var(--up)"></i>Al <b class="m">${buy}</b></span><span><i style="background:var(--gray)"></i>Tut <b class="m">${hold}</b></span><span><i style="background:var(--down)"></i>Sat <b class="m">${sell}</b></span></div></div>` : "";
  const rec = isy.recommendation, recCls = rec === "AL" ? "pu" : rec === "SAT" ? "pd" : "";
  const isyBox = rec ? `<div class="an-i"><b>İş Yatırım görüşü</b><span class="tag ${recCls}">${esc(rec.charAt(0) + rec.slice(1).toLocaleLowerCase("tr-TR"))}</span><span class="sub">Hedef <span class="m" style="color:var(--text)">${fmt(isy.target_price)}</span></span>${isy.upside != null ? `<span class="sub"><span class="m ${cls(isy.upside)}">${pct(isy.upside, 1)}</span> potansiyel</span>` : ""}</div>` : "";
  const trows = [["En düşük", t.low], ["Medyan", t.median], ["Ortalama", t.mean], ["En yüksek", t.high], ...(isy.target_price ? [["İş Yatırım", isy.target_price]] : [])].filter((r) => r[1] != null);
  el.innerHTML = `<div class="sumg">
    <div class="an-c1">${left}${dist}${isyBox}
      <p class="sub" style="margin:0;line-height:1.5">Hedef fiyatlar ${esc(a.source_targets || "hedeffiyat.com.tr")} derlemesidir; görüşler aracı kurumların kendi değerlendirmesidir, yatırım tavsiyesi değildir. Komut: <span class="kbd">ANALİST ${esc(s)}</span></p></div>
    <div class="an-c2"><h3 class="h3">HEDEF ÖZETİ${t.numberOfAnalysts ? ` <span class="sub">${fmt(t.numberOfAnalysts, 0)} analist</span>` : ""}</h3>
      ${trows.length ? `<div class="bx"><table class="t"><thead><tr><th scope="col">Hedef</th><th scope="col">Fiyat</th><th scope="col">Potansiyel</th></tr></thead><tbody>
        ${trows.map(([k, v]) => `<tr><td style="font-family:var(--font-ui)">${k}</td><td>${fmt(v)}</td><td class="${cls(up(v))}">${pct(up(v), 1)}</td></tr>`).join("")}</tbody></table></div>
        <p class="sub" style="margin:0">Kaynak kurum bazında hedef listesi vermiyor; özet değerler gösteriliyor.</p>` : '<div class="sub">Veri yok</div>'}</div>
  </div>`;
}

// ---------------------------------------------------------------- Temettü (tasarım: HisseTemettu)
async function tabDividends(el, s) {
  el.innerHTML = '<div class="empty">yükleniyor…</div>';
  const d = await api("/api/dividends/" + s).catch(() => ({ dividends: [], splits: [] }));
  if (!el.isConnected) return;
  const price = quoteCache[s]?.last;
  const dv = d.dividends || [], sp = d.splits || [];
  const yr = (x) => String(x || "").slice(0, 4);
  const last = dv[0];
  const byYear = {};
  dv.forEach((r) => { if (r.amount_adj) byYear[yr(r.date)] = (byYear[yr(r.date)] || 0) + r.amount_adj; }); // bedelsize göre düzeltilmiş
  const years = Object.keys(byYear).sort().slice(-6);
  const thisY = new Date().getFullYear(), off = byYear[String(thisY)] ? 0 : 1;
  const paidYears = [0, 1, 2, 3, 4].filter((k) => byYear[String(thisY - off - k)]).length;
  let chart = '<div class="sub">Temettü kaydı yok</div>';
  if (years.length) {
    const mx = Math.max(...years.map((y) => byYear[y])) * 1.25;
    chart = `<div class="dv-c"><div class="dv-p">${years.map((y) => `<div class="dv-b" title="${y}: ${fmt(byYear[y], 4)} ₺"><span class="m">${fmt(byYear[y], 2)}</span><i style="height:${((byYear[y] / mx) * 100).toFixed(1)}%"></i></div>`).join("")}</div>
      <div class="dv-x">${years.map((y) => `<span class="m">${y}</span>`).join("")}</div></div>`;
  }
  const net = (r) => (r.amount != null && r.gross ? r.amount * (r.net / r.gross) : null);
  el.innerHTML = `<div class="sumg">
    <div class="dv-c1"><h3 class="h3">ÖZET</h3>
      <dl class="dv-s"><div><dt class="sub">Son temettü (brüt)</dt><dd class="m">${last ? fmt(last.amount, 4) + " ₺" : "—"}</dd><dd class="sub">${last ? esc(dayFmt(last.date)) : ""}</dd></div>
        <div><dt class="sub">Temettü verimi</dt><dd class="m">${last && price ? "%" + fmt((last.amount_adj / price) * 100, 2) : "—"}</dd><dd class="sub">son fiyata göre</dd></div>
        <div><dt class="sub">Toplam dağıtım</dt><dd class="m">${last && last.total ? big(last.total) + " ₺" : "—"}</dd><dd class="sub">son ödeme</dd></div>
        <div><dt class="sub">Ödeme geçmişi</dt><dd class="m">${paidYears} yıl</dd><dd class="sub">son 5 yılda</dd></div></dl>
      <div style="display:flex;flex-direction:column;gap:6px"><span class="sub">Yıllık brüt temettü, ₺ (bedelsize göre düzeltilmiş, bugünkü hisse başına)</span>${chart}</div></div>
    <div class="dv-c2"><h3 class="h3">NAKİT TEMETTÜ</h3>
      ${dv.length ? `<div class="bx"><table class="t"><thead><tr><th scope="col">Yıl</th><th scope="col">Hak kullanım</th><th scope="col">Brüt / hisse</th><th scope="col">Net / hisse</th><th scope="col">Brüt %</th><th scope="col">Toplam</th><th scope="col">Verim*</th></tr></thead><tbody>
        ${dv.map((r) => `<tr><td>${yr(r.date)}</td><td class="d2">${esc(dayFmt(r.date))}</td><td>${fmt(r.amount, 4)}</td><td class="d2">${fmt(net(r), 4)}</td><td class="d2">${r.gross ? "%" + fmt(r.gross, 2) : "—"}</td><td class="d2">${big(r.total)}</td><td>${r.amount_adj && price ? "%" + fmt((r.amount_adj / price) * 100, 2) : "—"}</td></tr>`).join("")}</tbody></table></div>` : '<div class="sub">Temettü kaydı yok</div>'}
      <p class="sub" style="margin:0;line-height:1.5">Brüt % nominal değere göredir. Net tutar brüt/net oranından hesaplandı. *Verim güncel fiyata göre. Kaynak: İş Yatırım. Komut: <span class="kbd">TEMETTÜ ${esc(s)}</span></p></div>
    <div class="dv-c3"><h3 class="h3">SERMAYE ARTIRIMLARI</h3>
      ${sp.length ? `<div class="bx">${sp.map((r, i) => {
        const tags = [r.bonus_cap ? `Bedelsiz %${fmt(r.bonus_cap, 0)}` : "", r.bonus_div ? `Bedelsiz (temettü) %${fmt(r.bonus_div, 0)}` : "", r.rights ? `Bedelli %${fmt(r.rights, 0)}` : ""].filter(Boolean);
        const prev = sp[i + 1] && sp[i + 1].capital;
        return `<div class="sp-i"><div><span class="m d2">${esc(dayFmt(r.date))}</span>${tags.map((x) => `<span class="tag acc">${x}</span>`).join("")}</div><span class="m">${prev ? fmt(prev, 0) + " → " : ""}${fmt(r.capital, 0)} ₺</span></div>`;
      }).join("")}</div>` : '<div class="sub">Sermaye artırımı kaydı yok</div>'}
      <p class="sub" style="margin:0">Kaynak: İş Yatırım</p></div>
  </div>`;
}

// ---------------------------------------------------------------- Ortaklık yapısı (tasarım: HisseOrtaklik)
async function tabHolders(el, s, d) {
  el.innerHTML = '<div class="empty">yükleniyor…</div>';
  const rest = (r) => /^(diğer|halka açık|diğer ortaklar)/i.test(String(r.holder).trim()); // toplu kalemler sonda
  const rows = (await api("/api/holders/" + s).catch(() => [])).filter((r) => r.pct != null).sort((a, b) => rest(a) - rest(b) || b.pct - a.pct);
  if (!el.isConnected) return;
  if (!rows.length) { el.innerHTML = '<div class="empty"><span aria-hidden="true">!</span> Ortaklık verisi bulunamadı</div>'; return; }
  const m = (d && d.metrics) || {};
  const total = rows.reduce((a, r) => a + r.pct, 0);
  const COL = ["blue", "orange", "gray", "text2", "teal", "gold"];
  const col = (i) => `var(--${COL[Math.min(i, COL.length - 1)]})`;
  el.innerHTML = `<div class="sumg">
    <div class="ho-c1"><h3 class="h3">PAY DAĞILIMI</h3>
      <div class="dbar tall" role="img" aria-label="${esc(rows.map((r) => `${r.holder} yüzde ${fmt(r.pct)}`).join(", "))}">${rows.map((r, i) => `<span style="flex:${r.pct} 1 0;background:${col(i)}"></span>`).join("")}</div>
      <div class="ho-l">${rows.map((r, i) => `<div><i style="background:${col(i)}"></i><span>${esc(r.holder)}</span><span class="m">%${fmt(r.pct)}</span></div>`).join("")}</div>
      ${m.foreign_ratio != null ? `<div class="ho-f"><div><span>Yabancı payı</span><span class="m" style="color:var(--text)">%${fmt(m.foreign_ratio, 1)}</span></div><div class="dtr"><i style="width:${Math.min(100, m.foreign_ratio)}%;background:var(--gray)"></i></div><span class="sub">İş Yatırım</span></div>` : ""}</div>
    <div class="ho-c2"><h3 class="h3">ORTAKLAR</h3>
      <div class="bx"><table class="t"><thead><tr><th scope="col">Ortak</th><th scope="col">Pay</th></tr></thead><tbody>
        ${rows.map((r) => `<tr><td style="font-family:var(--font-ui);white-space:normal">${esc(r.holder)}</td><td>%${fmt(r.pct)}</td></tr>`).join("")}
        <tr class="tot"><td style="font-family:var(--font-ui);font-weight:600">Toplam</td><td style="font-weight:600">%${fmt(total)}</td></tr></tbody></table></div>
      <dl class="ho-dl">${m.free_float != null ? `<div><dt class="d3">Fiili dolaşım</dt><dd class="m">%${fmt(m.free_float)}</dd></div>` : ""}${m.market_cap != null ? `<div><dt class="d3">Piyasa değeri</dt><dd class="m">${big(m.market_cap)} ₺</dd></div>` : ""}</dl>
      <p class="sub" style="margin:0">Kaynak: İş Yatırım ve KAP · payı %5'in altındaki ortaklar genelde "Diğer" ya da halka açık kısımda. Komut: <span class="kbd">ORTAKLIK ${esc(s)}</span></p></div>
  </div>`;
}

// ---------------------------------------------------------------- Notlarım (tasarım: HisseNotlar)
function tabNotes(el, s) {
  state.notes = state.notes || {};
  const others = Object.entries(state.notes).filter(([k, v]) => k !== s && v && v.trim());
  el.innerHTML = `<div class="sumg">
    <div class="no-c1"><div class="h3r"><h3 class="h3"><label for="note">${esc(s)} NOTLARI</label></h3><span class="fl"></span><span class="sub" id="ncnt"></span><span class="nst" id="nst"></span></div>
      <textarea id="note" class="notes" spellcheck="false" placeholder="${esc(s)} hakkında notların: neden aldın, hedefin, takip ettiğin şeyler…">${esc(state.notes[s] || "")}</textarea>
      <div class="h3r"><button type="button" class="btn" id="nsave">Kaydet</button><span class="sub"><span class="kbd">${/Mac/.test(navigator.platform) ? "⌘" : "Ctrl"} S</span> kaydeder · yazdıkça da kaydedilir · notlar yalnızca bu bilgisayarda tutulur · Komut: <span class="kbd">NOT ${esc(s)}</span></span></div></div>
    <div class="no-c2"><h3 class="h3">DİĞER NOTLARIM</h3>
      ${others.length ? `<div class="bx">${others.map(([k, v]) => `<button type="button" class="no-o" data-s="${esc(k)}"><span class="sym">${esc(k)}</span><span class="tx">${esc(v.trim().split("\n")[0])}</span></button>`).join("")}</div>` : '<div class="sub">Başka hissede notun yok.</div>'}</div>
  </div>`;
  const ta = $("#note"), nst = $("#nst"), cnt = $("#ncnt");
  const status = (k) => {
    cnt.textContent = ta.value.length.toLocaleString("tr-TR") + " karakter";
    const now = new Date(), hm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    nst.className = "nst " + (k === "dirty" ? "dirty" : k === "err" ? "err" : "");
    nst.innerHTML = k === "dirty" ? '<span aria-hidden="true" class="m">●</span>Kaydedilmemiş değişiklik' : k === "err" ? '<span aria-hidden="true" class="m">×</span>Kaydedilemedi' : k === "ok" ? `<span aria-hidden="true" class="m">✓</span>Kaydedildi · bugün ${hm}` : "";
  };
  status(state.notes[s] ? "" : "");
  let t;
  const save = async () => {
    clearTimeout(t);
    state.notes[s] = ta.value;
    if (!ta.value.trim()) delete state.notes[s];
    try { await saveState(); if (ta.isConnected) status("ok"); } catch { if (ta.isConnected) status("err"); }
  };
  ta.oninput = () => { status("dirty"); clearTimeout(t); t = setTimeout(save, 700); };
  ta.onkeydown = (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); save(); } };
  $("#nsave").onclick = save;
  el.querySelectorAll(".no-o").forEach((b) => (b.onclick = () => { current.stockTab = "not"; go("hisse", b.dataset.s); }));
}


// ---------------------------------------------------------------- Portföy performansı
// Bugünkü pozisyonların dönem içindeki seyri; BIST 100, USD/TRY ve birikimli TÜFE ile karşılaştırma
const PF_PER = [["1mo", "1A"], ["3mo", "3A"], ["6mo", "6A"], ["1y", "1Y"]];
// [anahtar, ad, renk değişkeni, çizgi tipi (0 düz, 1 noktalı, 2 kesikli)]: beş çizgi renk ve tiple ayrışır
const PF_SERIES = [["portfolio", "Portföy", "blue", 0], ["xu100", "BIST 100", "orange", 0], ["usd", "USD/TRY", "gray", 0], ["gold", "Gram Altın", "text", 2], ["inflation", "TÜFE", "down", 1]];
let pfChart = null;
async function renderPerf() {
  const box = $("#pfpc");
  if (!box) return;
  current.pfPer = current.pfPer || "1y";
  current.pfMode = current.pfMode || "rel";
  const seg = $("#pfper"), mseg = $("#pfmode");
  seg.innerHTML = segHtml(PF_PER, current.pfPer);
  segBind(seg, (k) => { current.pfPer = k; renderPerf(); });
  if (mseg) {
    mseg.innerHTML = segHtml([["rel", "% Kıyasla"], ["usd", "$ Dolar Değeri"], ["gold", "Gram Altın"]], current.pfMode);
    segBind(mseg, (k) => { current.pfMode = k; renderPerf(); });
  }
  if (!state.portfolio.length) {
    if (pfChart) { pfChart.remove(); pfChart = null; }
    box.innerHTML = '<div class="empty">Portföye varlık ekleyince performans grafiği burada görünür</div>';
    $("#pfpk").innerHTML = ""; $("#pfph").innerHTML = "";
    return;
  }
  const per = current.pfPer, mode = current.pfMode;
  $("#pfsel").hidden = true; // çizgi seçimi yalnızca % kıyas grafiğinde, veri gelince görünür
  box.innerHTML = '<div class="empty">Fiyat geçmişi yükleniyor…</div>';
  let d;
  try { d = await api("/api/portfolio/history?period=" + per); }
  catch (e) { if ($("#pfpc")) box.innerHTML = `<div class="empty">Performans hesaplanamadı: ${esc(e.message)}</div>`; return; }
  if (!$("#pfpc") || current.pfPer !== per || current.pfMode !== mode) return;
  if (pfChart) { pfChart.remove(); pfChart = null; }
  if (!d.days.length) { box.innerHTML = '<div class="empty">Pozisyonların fiyat geçmişi alınamadı</div>'; return; }
  const last = (k) => { const a = d.series[k] || []; for (let i = a.length - 1; i >= 0; i--) if (a[i] != null) return a[i]; return null; };
  const pr = last("portfolio"), xu = last("xu100"), gd = last("gold");
  const kp = (lbl, v, extra = "") => `<div class="pfkp"><span class="sub">${lbl}</span><span class="m pv ${cls(v)}">${v == null ? "—" : pct(v, 1)}</span>${extra}</div>`;
  const dv = d.dividends;
  $("#pfpk").innerHTML = kp("Portföy", pr, d.value_start != null ? `<span class="sub m">${fmt(d.value_start, 0)} → ${fmt(d.value_end, 0)} ₺</span>` : "")
    + kp("BIST 100", xu) + kp("USD/TRY", last("usd")) + (gd != null ? kp("Gram Altın", gd) : "") + kp("TÜFE (birikimli)", last("inflation"))
    + kp("BIST 100'e göre", pr != null && xu != null ? pr - xu : null, '<span class="sub">puan fark</span>')
    + `<div class="pfkp"><span class="sub">Son 12 ay temettü</span><span class="m pv">${dv && dv.total ? fmt(dv.total, 0) + " ₺" : "—"}</span><span class="sub">${dv && dv.yield ? "verim " + pct(dv.yield, 1).replace("+", "") + " · brüt" : "brüt, tahmini"}</span></div>`;
  if (mode === "usd" || mode === "gold") {
    const arr = mode === "usd" ? d.usd_values || [] : d.gold_values || [];
    const pts = d.days.map((t, i) => ({ t, v: arr[i] })).filter((x) => x.v != null);
    lineChart(box, pts, mode === "usd" ? { dec: 0, suffix: " $", color: "var(--blue)" } : { dec: 2, suffix: " gr", color: "var(--gold)" });
    $("#pfph").innerHTML = `<div id="pfht"></div>`;
  } else {
    box.innerHTML = "";
    const L = window.LightweightCharts;
    const themeOpts = () => ({ layout: { background: { type: "solid", color: renk("panel") }, textColor: renk("text3"), fontFamily: renk("font-num") || "monospace", fontSize: 11 },
      grid: { vertLines: { color: renk("grid") }, horzLines: { color: renk("grid") } }, rightPriceScale: { borderColor: renk("line") }, timeScale: { borderColor: renk("line") } });
    const chart = L.createChart(box, { autoSize: true, ...themeOpts(), localization: { locale: "tr-TR", priceFormatter: (p) => pct(p, 1) } });
    pfChart = chart;
    const lines = [];
    PF_SERIES.forEach(([k, label, tok, style], i) => {
      const vals = d.series[k];
      if (!vals || !vals.some((v) => v != null)) return;
      const s = chart.addSeries(L.LineSeries, { color: renk(tok), lineWidth: i === 0 ? 3 : 2, lineStyle: style, priceLineVisible: false, lastValueVisible: true, title: label });
      s.setData(d.days.map((t, j) => (vals[j] == null ? null : { time: t, value: vals[j] })).filter(Boolean));
      lines.push({ key: k, label, tok, style, series: s, last: last(k) });
    });
    chart.timeScale().fitContent();
    const onTema = () => {
      if (!box.isConnected || pfChart !== chart) { window.removeEventListener("tema", onTema); return; }
      chart.applyOptions(themeOpts());
      lines.forEach((x) => x.series.applyOptions({ color: renk(x.tok) }));
    };
    window.addEventListener("tema", onTema);
    const sel = $("#pfsel");
    sel.hidden = false;
    mountPerfToggles(sel, lines, () => chart.priceScale("right").applyOptions({ autoScale: true }));
    $("#pfph").innerHTML = `${d.missing && d.missing.length ? `<div class="pflgs"><span class="sub">Geçmişi alınamayan: ${d.missing.map(esc).join(", ")}</span></div>` : ""}<div id="pfht"></div>`;
  }
  const dec = (r, v) => (r.type === "fund" || (v != null && v < 10) ? 4 : 2);
  sortableTable($("#pfht"), [
    { key: "symbol", label: "Varlık", fmt: (v, r) => `<span class="sym">${esc(v)}</span>${r.type === "fund" ? ' <span class="sub">fon</span>' : ""}` },
    { key: "weight", label: "Ağırlık", fmt: (v) => (v == null ? "—" : "%" + fmt(v, 1)), dim: true },
    { key: "start", label: "Dönem başı", fmt: (v, r) => fmt(v, dec(r, v)), dim: true },
    { key: "end", label: "Son", fmt: (v, r) => fmt(v, dec(r, v)) },
    { key: "ret", label: "Getiri", fmt: (v) => (v == null ? "—" : pct(v, 1)), color: true },
    { key: "pl", label: "Katkı", fmt: (v) => (v == null ? "—" : sgn(v, 0) + " ₺"), color: true },
    { key: "div", label: "12 ay temettü", fmt: (v) => (v ? fmt(v, 0) + " ₺" : "—"), dim: true },
  ], d.holdings.map((h) => ({ ...h, div: dv && dv.by ? dv.by[h.symbol] : null })), { sortKey: "pl" });
}

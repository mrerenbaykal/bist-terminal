// EB Terminal - ek özellik modülü:
// 1) Sekmeli çoklu izleme listesi
// 2) Dolar ($) bazlı mali tablolar + çeyreklik marj ve finansal oran grafikleri
// 3) Sektör rakipleriyle çarpan kıyaslaması (Peers)
// 4) Portföy CSV & JSON içe/dışa aktarma çubuğu
// 5) 2x2 Çoklu Grafik ekranı (ÇOKLU)
// 6) BIST genel temettü ve bedelli/bedelsiz sermaye artırımı takvimi

// ============================================================ ONAY PENCERESİ
// Tarayıcının confirm() penceresi uygulama penceresinde her zaman çıkmaz; kendi penceremiz seçilen düğmenin anahtarını döndürür.
// Esc, dışarı tıklama ve Vazgeç null döndürür. html çağıran tarafından esc() ile güvenli hâle getirilmiş olmalı.
// opts.onOpen: pencere açılınca; opts.validate: düğmeye basılınca (false dönerse pencere açık kalır)
function askDialog(title, html, buttons, opts = {}) {
  return new Promise((resolve) => {
    const prev = document.activeElement, box = document.createElement("div");
    box.className = "dlg-bg";
    box.innerHTML = `<div class="dlg pn" role="dialog" aria-modal="true" aria-labelledby="dlgt"><h2 class="h2" id="dlgt">${esc(title)}</h2><div class="dlg-b">${html}</div>
      <div class="dlg-f"><button type="button" class="btn2" data-k="">Vazgeç</button>${buttons.map(([k, l, c]) => `<button type="button" class="${c || "btn"}" data-k="${k}">${esc(l)}</button>`).join("")}</div></div>`;
    const close = (v) => { document.removeEventListener("keydown", onKey, true); box.remove(); if (prev && prev.isConnected) prev.focus(); resolve(v || null); };
    const onKey = (e) => {
      e.stopPropagation();
      if (e.key === "Escape") { e.preventDefault(); return close(null); }
      if (e.key !== "Tab") return;
      const bs = [...box.querySelectorAll("button, input, select")].filter((x) => !x.disabled && x.offsetParent), i = bs.indexOf(document.activeElement);
      e.preventDefault();
      bs[(i + (e.shiftKey ? -1 : 1) + bs.length) % bs.length].focus();
    };
    let busy = false;
    box.onclick = async (e) => {
      if (e.target === box) return close(null);
      const b = e.target.closest(".dlg-f button[data-k]"); // pencere içindeki seçim düğmeleri pencereyi kapatmaz
      if (!b) return;
      if (!b.dataset.k || !opts.validate) return close(b.dataset.k);
      if (busy) return;
      busy = b.disabled = true;
      const ok = await opts.validate().catch(() => false);
      busy = b.disabled = false;
      if (ok && box.isConnected) close(b.dataset.k);
    };
    document.addEventListener("keydown", onKey, true);
    document.body.appendChild(box);
    if (opts.onOpen) opts.onOpen();
    box.querySelector(".dlg-f button").focus(); // varsayılan odak Vazgeç'te: Enter veri değiştirmez
  });
}

// ============================================================ 1. ÇOKLU İZLEME LİSTESİ
function ensureWatchlists() {
  if (!state.watchlists || typeof state.watchlists !== "object" || Array.isArray(state.watchlists)) state.watchlists = {};
  const names = Object.keys(state.watchlists);
  if (!names.length) {
    state.watchlists["Ana Liste"] = Array.isArray(state.watchlist) ? state.watchlist.slice() : [];
    state.active_watchlist = "Ana Liste";
  }
  if (!state.active_watchlist || !Object.hasOwn(state.watchlists, state.active_watchlist)) {
    state.active_watchlist = Object.keys(state.watchlists)[0];
  }
  state.watchlist = state.watchlists[state.active_watchlist];
}

function syncActiveWatchlistBeforeSave() {
  if (!state.watchlists || typeof state.watchlists !== "object") state.watchlists = {};
  const active = state.active_watchlist || "Ana Liste";
  state.active_watchlist = active;
  state.watchlists[active] = Array.isArray(state.watchlist) ? state.watchlist.slice() : [];
}

async function switchWatchlist(name) {
  ensureWatchlists();
  const wanted = cleanListName(name);
  if (!wanted) throw new Error("Bu liste adı kullanılamaz");
  const clean = findListName(state.watchlists, wanted) ?? wanted; // "temettü" yazınca var olan "Temettü" açılır
  if (!Object.hasOwn(state.watchlists, clean)) state.watchlists[clean] = [];
  state.active_watchlist = clean;
  state.watchlist = state.watchlists[clean];
  await saveState();
  if (current.view === "ana") {
    mountWatchlistBar();
    renderWatchlist();
  }
  return clean;
}

function mountWatchlistBar() {
  ensureWatchlists();
  const wlSection = document.querySelector("section.wl");
  if (!wlSection) return;
  let bar = document.getElementById("wltabs");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "wltabs";
    bar.className = "wltabs";
    const wlBox = document.getElementById("wl");
    wlSection.insertBefore(bar, wlBox);
  }
  const names = Object.keys(state.watchlists);
  const active = state.active_watchlist;
  bar.innerHTML = `<span class="sub" style="margin-right:4px">Listeler:</span>`
    + names.map((n) => {
      const on = n === active;
      const cnt = (state.watchlists[n] || []).length;
      const canDel = names.length > 1;
      return `<button type="button" class="chip${on ? " on" : ""}" data-wl="${esc(n)}" aria-pressed="${on}">
        <span>${esc(n)}</span><span class="cnt">${cnt}</span>
        ${canDel && on ? `<span class="wldel" data-wldel="${esc(n)}" title="Bu listeyi sil" aria-label="${esc(n)} listesini sil">×</span>` : ""}
      </button>`;
    }).join("")
    + (current.wlAdding
      ? `<form id="wlnewf" style="display:inline-flex;gap:4px;align-items:center"><input class="in wlin" id="wlnewin" placeholder="Liste adı (ör. Temettü)" maxlength="28" autocomplete="off"><button class="chip on" type="submit">Oluştur</button><button class="chip" type="button" id="wlnewx">Vazgeç</button></form>`
      : `<button type="button" class="chip" id="wlnewb" title="Yeni izleme listesi oluştur">+ Yeni liste</button>`);

  bar.querySelectorAll("button[data-wl]").forEach((b) => {
    b.onclick = async (e) => {
      const del = e.target.closest("[data-wldel]");
      if (!del) return switchWatchlist(b.dataset.wl).catch((err) => toast(err.message));
      e.stopPropagation();
      const target = del.dataset.wldel, items = state.watchlists[target] || [];
      const ok = await askDialog("Listeyi sil", `<p><b>${esc(target)}</b> listesi ve içindeki ${items.length} hisse silinsin mi? Bu işlem geri alınamaz.</p>${items.length ? `<p class="sub m">${items.map(esc).join(" · ")}</p>` : ""}`, [["sil", "Listeyi sil"]]);
      if (!ok || !Object.hasOwn(state.watchlists, target) || Object.keys(state.watchlists).length < 2) return;
      delete state.watchlists[target];
      if (state.active_watchlist === target) state.active_watchlist = Object.keys(state.watchlists)[0];
      ensureWatchlists();
      try { await saveState(); toast(`"${target}" listesi silindi`); } catch (err) { toast("Kaydedilemedi: " + err.message); }
      mountWatchlistBar(); renderWatchlist();
    };
  });
  const addBtn = document.getElementById("wlnewb");
  if (addBtn) addBtn.onclick = () => { current.wlAdding = true; mountWatchlistBar(); document.getElementById("wlnewin")?.focus(); };
  const cancelBtn = document.getElementById("wlnewx");
  if (cancelBtn) cancelBtn.onclick = () => { current.wlAdding = false; mountWatchlistBar(); };
  const form = document.getElementById("wlnewf");
  if (form) form.onsubmit = (e) => {
    e.preventDefault();
    const v = document.getElementById("wlnewin").value.trim();
    current.wlAdding = false;
    if (v) switchWatchlist(v).catch((err) => { toast(err.message); mountWatchlistBar(); });
    else mountWatchlistBar();
  };
}

// ============================================================ 2. DOLAR BAZLI MALİ TABLOLAR & MARJLAR
async function tabFinancialsExt(el, s) {
  current.finStmt = current.finStmt || "income";
  current.finQ = current.finQ ?? true;
  current.finCurr = current.finCurr || "TRY";
  current.finMode = current.finMode || "table";

  el.innerHTML = `<div class="fin-h">
      <div class="seg" role="group" aria-label="Görünüm" id="fmode"></div>
      <div class="seg" role="group" aria-label="Tablo" id="fst"></div>
      <div class="seg" role="group" aria-label="Dönem" id="fq"></div>
      <div class="seg" role="group" aria-label="Para birimi" id="fcur"></div>
      <span class="lg" id="fk1"></span><span class="lg" id="fk2"></span><span class="fl"></span>
      <span class="sub" id="funit"></span>
    </div>
    <div id="fcontent"><div class="empty">yükleniyor…</div></div>`;

  const seg = (box, items, cur, fn) => {
    box.innerHTML = items.map(([k, l]) => `<button type="button" data-k="${k}" class="${k === cur ? "on" : ""}" aria-pressed="${k === cur}">${l}</button>`).join("");
    box.onclick = (e) => { const b = e.target.closest("button[data-k]"); if (b) fn(b.dataset.k); };
  };
  seg($("#fmode"), [["table", "Tablo & Kalemler"], ["ratios", "Marjlar & Oranlar"]], current.finMode, (k) => { current.finMode = k; tabFinancialsExt(el, s); });
  seg($("#fst"), [["income", "Gelir tablosu"], ["balance", "Bilanço"], ["cashflow", "Nakit akışı"]], current.finStmt, (k) => { current.finStmt = k; current.finPick = null; tabFinancialsExt(el, s); });
  seg($("#fq"), [["1", "Çeyreklik"], ["0", "Yıllık"]], current.finQ ? "1" : "0", (k) => { current.finQ = k === "1"; current.finPick = null; tabFinancialsExt(el, s); });
  seg($("#fcur"), [["TRY", "₺ TL"], ["USD", "$ USD"]], current.finCurr, (k) => { current.finCurr = k; tabFinancialsExt(el, s); });

  const isRatios = current.finMode === "ratios";
  $("#fst").style.display = isRatios ? "none" : "";
  $("#fcur").style.display = isRatios ? "none" : "";
  $("#fk1").style.display = isRatios ? "none" : "";
  $("#fk2").style.display = isRatios ? "none" : "";

  const d = await api(`/api/financials_ext/${s}?stmt=${current.finStmt}&quarterly=${current.finQ}`).catch(() => ({ rows: [], periods: [] }));
  if (!$("#fcontent")) return;

  if (isRatios) {
    $("#funit").innerHTML = `Çeyreklik/yıllık finansal marj ve rasyo trendleri · İş Yatırım`;
    const rat = d.ratios || { periods: [], series: [] };
    if (!rat.series || !rat.series.length) {
      $("#fcontent").innerHTML = '<div class="empty"><span aria-hidden="true">!</span> Marj ve oranlar sanayi formatındaki bilançolar için hesaplanır; banka ve finans şirketlerinde gösterilmez</div>';
      return;
    }
    const labs = rat.periods.map((p) => finPer(p, current.finQ));
    $("#fcontent").innerHTML = `<div class="rat-grid">${rat.series.map((sr) => {
      const vals = sr.values;
      const valid = vals.filter((v) => v != null);
      const last = valid.length ? valid[valid.length - 1] : null;
      const mx = Math.max(...valid.map((v) => Math.abs(v)), 1) * 1.15;
      const fmtV = (v) => (v == null ? "—" : sr.unit === "%" ? "%" + fmt(v, 1) : fmt(v, 2) + sr.unit);
      return `<div class="rat-card">
        <div class="rat-top"><span class="lbl">${esc(sr.label)}</span><span class="val">${fmtV(last)}</span></div>
        <div class="rat-bars">${vals.map((v) => {
          if (v == null) return `<div class="rat-col"><span>—</span><i style="height:3px;background:var(--track)"></i></div>`;
          const h = Math.max(4, Math.min(100, (Math.abs(v) / mx) * 100));
          const col = v < 0 ? "var(--down)" : sr.key === "netdebt_eq" ? "var(--orange)" : "var(--blue)";
          return `<div class="rat-col" title="${fmtV(v)}"><span>${fmt(v, sr.unit === "×" ? 2 : 1)}</span><i style="height:${h.toFixed(1)}%;background:${col}"></i></div>`;
        }).join("")}</div>
        <div class="rat-x">${labs.map((l) => `<span>${esc(l.replace("/", "\n"))}</span>`).join("")}</div>
      </div>`;
    }).join("")}</div>
    <div class="sub" style="padding:0 14px 12px">${current.finQ ? "Marjlar tek çeyreğin, ROE son 4 çeyreğin kârıyla hesaplanır." : "Marjlar ve ROE yıl toplamıyla hesaplanır."} FAVÖK = net faaliyet kârı + amortisman. Net borç = finansal borçlar − nakit − kısa vadeli finansal yatırımlar. Enflasyon muhasebesi uygulayan şirketlerde çeyrekler farklı satın alma gücüyle raporlandığından tek çeyrek değerleri yaklaşıktır.</div>`;
    return;
  }

  if (!d.rows || !d.rows.length) {
    $("#fcontent").innerHTML = `<div class="empty"><span aria-hidden="true">!</span> ${esc(d.error || "Mali tablo bulunamadı")}</div>`;
    return;
  }

  let periods = d.periods.map((p) => String(p)), rawRows = d.rows.map((r) => ({ ...r, values: r.values.slice() }));
  if (periods.length > 1 && periods[0] > periods[periods.length - 1]) {
    periods.reverse();
    rawRows.forEach((r) => r.values.reverse());
  }
  const usdMap = d.usd_rates || {};
  const isUsd = current.finCurr === "USD";
  const rateType = current.finStmt === "balance" ? "end" : "avg";
  const rateFor = (p) => (usdMap[p] && (usdMap[p][rateType] || usdMap[p].end)) || null;

  $("#funit").innerHTML = isUsd
    ? `milyon $ (${current.finStmt === "balance" ? "dönem sonu" : "yılbaşından dönem sonuna ortalama"} USD/TRY kuruyla) · Komut: <span class="kbd">MALİ ${esc(s)}</span>`
    : `milyon ₺ · İş Yatırım (KAP raporlarından) · Komut: <span class="kbd">MALİ ${esc(s)}</span>`;

  const rows = rawRows.map((r) => ({
    ...r,
    values: r.values.map((v, i) => {
      if (v == null) return null;
      if (!isUsd) return v;
      const rt = rateFor(periods[i]);
      return rt ? v / rt : null;
    }),
  }));

  const labs = periods.map((p) => finPer(p, current.finQ));
  if (!current.finPick) {
    const [r1, r2] = FIN_PAIR[current.finStmt];
    const i1 = rows.findIndex((r) => r1.test(r.item)), i2 = rows.findIndex((r, i) => i !== i1 && r2.test(r.item));
    current.finPick = [i1 >= 0 ? i1 : 0, i2 >= 0 ? i2 : Math.min(1, rows.length - 1)].filter((x, i, a) => a.indexOf(x) === i);
  }
  const mn = (v) => (v == null ? "—" : fmt(v / 1e6, isUsd && Math.abs(v / 1e6) < 10 ? 1 : 0));
  const strong = (r) => /[A-ZÇĞİÖŞÜ]{3}/.test(r.item) && r.item === r.item.toLocaleUpperCase("tr-TR");

  $("#fcontent").innerHTML = `<div class="bc" id="fbar"></div><div id="ftbl" class="fin-t"></div>`;

  const draw = () => {
    const pick = current.finPick.filter((i) => i >= 0 && i < rows.length);
    if (!pick.length) pick.push(0);
    const cols = ["blue", "orange"];
    pick.forEach((i, k) => { const el2 = $("#fk" + (k + 1)); if (el2) { el2.style.display = ""; el2.innerHTML = `<i style="background:var(--${cols[k]})"></i>${esc(rows[i].item)}`; } });
    if ($("#fk2")) $("#fk2").style.display = pick.length > 1 ? "" : "none";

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
    const symUnit = isUsd ? " mn $" : " mn ₺";
    plot.onmousemove = (e) => {
      const r = plot.getBoundingClientRect(), i = Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - r.left) / r.width) * n)));
      hl.setAttribute("d", `M${(i * gw).toFixed(1)} 0h${gw.toFixed(1)}V1000h${(-gw).toFixed(1)}Z`);
      tip.style.display = "flex";
      tip.style.left = Math.min(74, Math.max(0, ((i + 0.5) * gw) / 10 - 8)) + "%";
      const rt = rateFor(periods[i]);
      tip.innerHTML = `<span style="color:var(--text)">${esc(labs[i])}${isUsd && rt ? ` · Kur ${fmt(rt, 2)}` : ""}</span>`
        + pick.map((pi, k) => `<span><i class="sq" style="background:var(--${cols[k]})"></i>${esc(rows[pi].item)} <b>${mn(rows[pi].values[i])}${symUnit}</b></span>`).join("");
    };
    plot.onmouseleave = () => { hl.setAttribute("d", "M0 0"); tip.style.display = "none"; };

    const rateRow = isUsd ? `<tr class="tot"><td class="d3">Baz alınan USD/TRY (${current.finStmt === "balance" ? "dönem sonu" : "yılbaşından ort."})</td>${periods.map((p) => `<td class="d3">${rateFor(p) ? fmt(rateFor(p), 2) : "—"}</td>`).join("")}</tr>` : "";
    $("#ftbl").innerHTML = `<div style="overflow-x:auto"><table class="t fin"><thead><tr><th scope="col">Kalem (${isUsd ? "mn $" : "mn ₺"})</th>${labs.map((l) => `<th scope="col">${esc(l)}</th>`).join("")}</tr></thead><tbody>
      ${rateRow}
      ${rows.map((r, i) => { const k = pick.indexOf(i); return `<tr class="click${strong(r) || k >= 0 ? " strong" : ""}${k >= 0 ? " sel" : ""}" data-i="${i}" title="Grafiğe ekle"><td>${k >= 0 ? `<i class="sq" style="background:var(--${cols[k]})"></i>` : ""}${esc(r.item)}</td>${r.values.map((v) => `<td class="${v < 0 ? "dn" : ""}">${mn(v)}</td>`).join("")}</tr>`; }).join("")}</tbody></table></div>
      <div class="sub" style="padding:8px 14px 10px">Bir satıra tıkla → grafiğe girer (en fazla iki kalem). Üstten <b>$ USD</b> veya <b>Marjlar &amp; Oranlar</b> görünümüne geçebilirsin.</div>`;
    $("#ftbl").querySelectorAll("tr[data-i]").forEach((tr) => (tr.onclick = () => {
      const i = +tr.dataset.i, p = current.finPick;
      if (p.includes(i)) { if (p.length > 1) current.finPick = p.filter((x) => x !== i); }
      else current.finPick = [p[p.length - 1], i];
      draw();
    }));
  };
  draw();
}

// ============================================================ 3. SEKTÖR RAKİPLERİYLE KIYASLAMA (PEERS)
async function tabPeers(el, s) {
  el.innerHTML = '<div class="empty">Sektör ve rakip çarpanları yükleniyor…</div>';
  const secParam = current.peerSectorFor === s ? (current.peerSector || "") : "";
  let d;
  try { d = await api(`/api/peers/${encodeURIComponent(s)}?sector=${encodeURIComponent(secParam)}`); }
  catch (e) { el.innerHTML = `<div class="empty"><span aria-hidden="true">×</span> ${esc(e.message)}</div>`; return; }
  if (!el.isConnected) return;

  const me = d.target || {}, med = d.median || {}, rel = d.relative_pct || {};
  const used = d.used || {};
  const discBadge = (v) => {
    if (v == null || isNaN(v)) return "";
    return v <= -2 ? `<span class="tag pu">%${fmt(Math.abs(v), 1)} iskontolu</span>`
      : v >= 2 ? `<span class="tag pd">+%${fmt(v, 1)} primli</span>`
      : `<span class="tag">Medyana paralel</span>`;
  };
  const cards = [
    ["F/K", fmt(me.pe), med.pe != null ? `Medyan ${fmt(med.pe)} · ${used.pe} şirket` : "—", discBadge(rel.pe)],
    ["PD/DD", fmt(me.pb), med.pb != null ? `Medyan ${fmt(med.pb)} · ${used.pb} şirket` : "—", discBadge(rel.pb)],
    ["FD/FAVÖK", fmt(me.ev_ebitda), med.ev_ebitda != null ? `Medyan ${fmt(med.ev_ebitda)} · ${used.ev_ebitda} şirket` : "—", discBadge(rel.ev_ebitda)],
    ["ROE (Özsermaye kârlılığı)", me.roe != null ? "%" + fmt(me.roe, 1) : "—", med.roe != null ? `Medyan %${fmt(med.roe, 1)} · ${used.roe} şirket` : "—",
      me.roe != null && med.roe != null && used.roe >= 3 ? (me.roe >= med.roe ? '<span class="tag pu">Medyan üstü</span>' : '<span class="tag">Medyan altı</span>') : ""],
  ];

  el.innerHTML = `<div class="peer-top">
      <div><h3 class="h3">SEKTÖR KIYASLAMASI <span class="sub">${esc(d.sector || "")} · ${d.count || 0} şirket</span></h3></div>
      <span class="fl"></span>
      <label class="sub" style="display:inline-flex;align-items:center;gap:6px">Karşılaştırma grubu
        <select class="in" id="peersec" style="height:28px;font-family:var(--font-ui);font-size:12px">
          ${(d.sectors || []).map((x) => `<option value="${esc(x.key)}"${x.key === secParam ? " selected" : ""}>${esc(x.label)}</option>`).join("")}
        </select>
      </label>
      <span class="sub">Komut: <span class="kbd">SEKTÖR ${esc(s)}</span></span>
    </div>
    <div class="peer-cards">${cards.map(([k, v, subTxt, bdg]) => `<div class="peer-c"><span class="sub">${k}</span><div class="vrow"><span class="mv">${v}</span>${bdg}</div><span class="sub">${subTxt}</span></div>`).join("")}</div>
    <div class="peer-med">
      <span><b>Grup Medyanı:</b></span>
      <span>F/K <b class="m">${fmt(med.pe)}</b></span>
      <span>PD/DD <b class="m">${fmt(med.pb)}</b></span>
      <span>FD/FAVÖK <b class="m">${fmt(med.ev_ebitda)}</b></span>
      <span>ROE <b class="m">${med.roe != null ? "%" + fmt(med.roe, 1) : "—"}</b></span>
      <span>Temettü <b class="m">${med.div_yield != null ? "%" + fmt(med.div_yield, 1) : "—"}</b></span>
      <span>1Y Getiri <b class="m">${med.ret_1y != null ? pct(med.ret_1y, 1) : "—"}</b></span>
    </div>
    <div id="peertbl" class="bx"></div>
    <p class="sub" style="margin:8px 0 0">Negatif veya aşırı uç (>500) çarpanlar medyana girmez. İskonto/prim rozeti için grupta en az 3 şirketin verisi gerekir. Satıra tıklayarak rakip hisseye geçebilirsin.</p>`;

  $("#peersec").onchange = (e) => {
    current.peerSectorFor = s;
    current.peerSector = e.target.value;
    tabPeers(el, s);
  };

  sortableTable($("#peertbl"), [
    { key: "symbol", label: "Sembol", fmt: (v, r) => `${logoHtml(v)}<span class="sym">${esc(v)}</span><span class="nm">${esc(shortName(r.name))}</span>` },
    { key: "price", label: "Son (₺)", fmt: (v) => fmt(v) },
    { key: "mcap", label: "Piyasa Değeri", fmt: (v) => (v != null ? big(v * 1e6) + " ₺" : "—") },
    { key: "pe", label: "F/K", fmt: (v) => (v != null && v > 0 ? fmt(v) : '<span class="d3">—</span>') },
    { key: "pb", label: "PD/DD", fmt: (v) => (v != null && v > 0 ? fmt(v) : '<span class="d3">—</span>') },
    { key: "ev_ebitda", label: "FD/FAVÖK", fmt: (v) => (v != null && v > 0 ? fmt(v) : '<span class="d3">—</span>') },
    { key: "roe", label: "ROE", fmt: (v) => (v != null ? "%" + fmt(v, 1) : "—"), color: true },
    { key: "div_yield", label: "Temettü", fmt: (v) => (v ? "%" + fmt(v, 1) : "—") },
    { key: "upside", label: "Hedef Pot.", fmt: (v) => (v != null ? pct(v, 1) : "—"), color: true },
    { key: "ret_1y", label: "1Y Getiri", fmt: (v) => (v != null ? pct(v, 1) : "—"), color: true },
  ], d.rows || [], {
    sortKey: "mcap",
    cls: "peer-t",
    onRow: (r) => { if (r.symbol !== s) { current.stockTab = "sektor"; go("hisse", r.symbol); } },
    after: (box, data) => {
      box.querySelectorAll("tbody tr[data-i]").forEach((tr) => {
        const row = data[+tr.dataset.i];
        if (row && row.symbol === s) tr.classList.add("me");
      });
    },
  });
}

// ============================================================ 4. PORTFÖY CSV & JSON YEDEKLEME ÇUBUĞU
function downloadBlob(fname, content, mime = "text/csv;charset=utf-8") {
  if (window.pywebview && window.pywebview.api && window.pywebview.api.save_file) {
    window.pywebview.api.save_file(fname, content).then((ok) => ok && toast("Kaydedildi: " + ok)).catch(() => toast("Dosya kaydedilemedi"));
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type: mime }));
  a.download = fname;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function mountPortfolioExtras(computedRows) {
  const posPanel = document.querySelector(".pfpos");
  if (!posPanel) return;

  let tools = document.getElementById("pftools");
  if (!tools) {
    tools = document.createElement("div");
    tools.id = "pftools";
    tools.className = "pf-tools";
    posPanel.insertBefore(tools, posPanel.firstChild);
  }
  const hasPos = state.portfolio && state.portfolio.length > 0;
  tools.innerHTML = `<span class="h2" style="font-size:11.5px">POZİSYONLAR</span><span class="fl"></span>
    <button type="button" class="chip" id="pfcsvout"${hasPos ? "" : " disabled"}>CSV indir</button>
    <button type="button" class="chip" id="pfcsvin" title="Format: Sembol;Adet;BirimMaliyet;Tür(stock/fund)">CSV içe aktar</button>
    <button type="button" class="chip" id="pfjsonout" title="Tüm verileri (izleme listeleri, portföy, çizimler, notlar) JSON olarak yedekle">Yedek indir</button>
    <button type="button" class="chip" id="pfjsonin" title="JSON yedeğini geri yükle">Yedek yükle</button>
    <input type="file" id="pffile" accept=".csv,.txt" hidden>
    <input type="file" id="pfjsonfile" accept=".json" hidden>`;

  document.getElementById("pfcsvout").onclick = () => {
    if (!computedRows || !computedRows.length) return;
    const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const n = (v, d = 2) => (v == null || isNaN(v) ? "" : v.toFixed(d).replace(".", ","));
    const head = ["Sembol", "Tur", "Miktar", "BirimMaliyet", "ToplamMaliyet", "SonFiyat", "GuncelDeger", "KarZarar", "GetiriYuzde"];
    const lines = computedRows.map((r) => [
      q(r.symbol), q(r.type || "stock"), n(r.qty, r.qty % 1 ? 4 : 0), n(r.cost / r.qty, 4),
      n(r.cost, 2), n(r.last, 4), n(r.value, 2), n(r.pl, 2), n(r.plPct, 2),
    ].join(";"));
    downloadBlob(`portfoy-${new Date().toISOString().slice(0, 10)}.csv`, "\uFEFF" + [head.join(";"), ...lines].join("\n"));
  };

  const csvInput = document.getElementById("pffile");
  document.getElementById("pfcsvin").onclick = () => csvInput.click();
  csvInput.onchange = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const parsed = parsePortfolioCsv(await file.text()), errors = parsed.errors;
    if (!parsed.rows.length) return toast(errors[0] || "CSV'de geçerli satır yok (Örnek: THYAO;100;285,50)", 8000);
    // Portföyde zaten olanlar kontrol edilmez: "Değiştir" seçilince var olan pozisyon kaybolmasın
    const rowKey = (r) => (r.type || "stock") + ":" + r.symbol, held = new Set(state.portfolio.map(rowKey));
    const fresh = parsed.rows.filter((r) => !held.has(rowKey(r)));
    if (fresh.length) toast(`${fresh.length} sembol kontrol ediliyor…`, 60000);
    const checked = await Promise.all(["stock", "fund"].map((kind) =>
      symbolRows(fresh.filter((r) => (r.type || "stock") === kind).map((r) => r.symbol), (s) => ({ kind, sym: s }))));
    const bad = checked.flat().filter((r) => r.status !== "ok");
    if (fresh.length) $("#toast").style.display = "none";
    if (bad.some((r) => r.status !== "missing")) { // yarım dosya yüklenmesin
      return toast(symbolProblems(bad.filter((r) => r.status !== "missing"), "dosya yüklenmedi ve portföy değişmedi"), 9000, true);
    }
    const gone = new Set(bad.map((r) => r.kind + ":" + r.symbol));
    const rows = parsed.rows.filter((r) => !gone.has(rowKey(r)));
    errors.push(...bad.map((r) => `${r.symbol}: böyle bir ${SYM_NOUN[r.kind][0]} yok`));
    if (bad.length) toast(symbolProblems(bad, rows.length ? "alınmayacak" : "portföy değişmedi"), 9000, true);
    if (!rows.length) return;
    const num4 = (v) => fmt(v, v % 1 ? 4 : 0);
    const choice = await askDialog("CSV içe aktar", `<p>${rows.length} varlık okundu. Sayıları kontrol et:</p>
      <div class="dlg-t"><table class="t"><thead><tr><th scope="col">Varlık</th><th scope="col">Adet</th><th scope="col">Birim maliyet</th><th scope="col">Toplam</th></tr></thead><tbody>${rows.map((r) =>
        `<tr><td><span class="sym">${esc(r.symbol)}</span>${r.type === "fund" ? ' <span class="sub">fon</span>' : ""}</td><td>${num4(r.qty)}</td><td>${fmt(r.cost / r.qty, 4)}</td><td>${fmt(r.cost, 2)}</td></tr>`).join("")}</tbody></table></div>
      ${errors.length ? `<p class="dn"><span aria-hidden="true">!</span> ${errors.length} satır alınmayacak:</p><ul class="sub">${errors.slice(0, 8).map((x) => `<li>${esc(x)}</li>`).join("")}${errors.length > 8 ? `<li>… ve ${errors.length - 8} satır daha</li>` : ""}</ul>` : ""}
      <p class="sub">${state.portfolio.length ? `<b>Değiştir</b>: şu anki ${state.portfolio.length} pozisyonun ve <b>bütün işlem geçmişinin</b> yerine geçer. CSV'de tarih ve satışlar yoktur; hepsini geri yüklemek için <b>Yedek yükle</b>'yi kullan. <b>Üzerine ekle</b>: adetler mevcut pozisyonlara eklenir. ` : ""}Önce mevcut verinin bir kopyası otomatik saklanır.</p>`,
      state.portfolio.length ? [["ekle", "Üzerine ekle", "btn2"], ["degistir", "Değiştir"]] : [["degistir", "İçe aktar"]]);
    if (!choice) return;
    try { // sunucu önce otomatik kopya alır; hata olursa hiçbir şey değişmez
      applyTrades(await tradeApi("POST", "/api/portfolio/import", { mode: choice, rows }));
      toast(`${rows.length} varlık ${choice === "ekle" ? "eklendi" : "içe aktarıldı"} (tarihsiz başlangıç pozisyonu olarak)`);
    } catch (err) { toast("İçe aktarılamadı, portföy değişmedi: " + err.message, 8000, true); }
  };

  document.getElementById("pfjsonout").onclick = async () => {
    try { downloadBlob(`eb-terminal-yedek-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(await api("/api/backup"), null, 2), "application/json;charset=utf-8"); }
    catch (err) { toast("Yedek alınamadı: " + err.message); }
  };
  const jsonInput = document.getElementById("pfjsonfile");
  document.getElementById("pfjsonin").onclick = () => jsonInput.click();
  jsonInput.onchange = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const post = (url, data) => api(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
    try {
      let data;
      try { data = JSON.parse(await file.text()); } catch { throw new Error("dosya geçerli bir JSON değil"); }
      const c = await post("/api/backup/check", data), row = (l, k) => `<tr><td>${l}</td><td>${c.current[k]}</td><td>${c.backup[k] ?? "değişmez"}</td></tr>`;
      const ok = await askDialog("Yedeği geri yükle", `<p>Şu anki verinin <b>yerine</b> bu yedek geçecek${c.created ? ` (${esc(c.created)})` : ""}:</p>
        <table class="t"><thead><tr><th scope="col">Veri</th><th scope="col">Şu an</th><th scope="col">Yedekte</th></tr></thead><tbody>${row("Portföy pozisyonu", "portfolio")}${row("İzlenen hisse", "watchlist")}${row("Alarm", "alerts")}${row("Not", "notes")}</tbody></table>
        <p class="sub">${c.backup.alerts == null ? "Eski biçimde bir yedek: alarm içermiyor, mevcut alarmların korunur. " : ""}Önce şu anki verinin bir kopyası otomatik saklanır.</p>`, [["yukle", "Geri yükle"]]);
      if (!ok) return;
      const r = await post("/api/backup/restore", data);
      state = await api("/api/state"); // bellekteki durum her zaman diske yazılanla aynı olsun
      state.drawings = state.drawings || {};
      ensureWatchlists();
      toast(`Yedek geri yüklendi. Önceki verin: ${r.copy}`, 8000);
      renderPortfolio(); renderTrades(); renderReal(); renderPerf(); renderPfDividends(); pollAlertEvents(true);
    } catch (err) { toast("Yedek yüklenemedi: " + err.message, 8000); }
  };
}

// Tahmini net temettü geliri: aylık nakit akışı, net verim ve maliyete göre verim (YoC)
async function renderPfDividends() {
  const perf = document.querySelector(".pfperf");
  if (!perf) return;
  let box = document.getElementById("pfdiv");
  if (!box) {
    box = document.createElement("section");
    box.id = "pfdiv";
    box.className = "pn pfdiv";
    box.setAttribute("aria-labelledby", "pfdt");
    perf.after(box);
  }
  const head = `<div class="ph"><h2 class="h2" id="pfdt">TAHMİNİ NET TEMETTÜ</h2><span class="sub">Önümüzdeki 12 ay · bugünkü adetlerle</span></div>`;
  if (!state.portfolio.some((p) => (p.type || "stock") === "stock")) { box.innerHTML = head + '<div class="empty">Portföye hisse ekleyince temettü tahmini burada görünür</div>'; return; }
  if (!box.querySelector("table")) box.innerHTML = head + '<div class="empty">Temettü verisi yükleniyor…</div>';
  const seq = (renderPfDividends.seq = (renderPfDividends.seq || 0) + 1);
  let d;
  try { d = await api("/api/portfolio/dividends"); }
  catch (e) { if (box.isConnected) box.innerHTML = head + `<div class="empty">Temettü tahmini alınamadı: ${esc(e.message)}</div>`; return; }
  if (!box.isConnected || seq !== renderPfDividends.seq) return;
  const pc = (v) => (v == null ? "—" : "%" + fmt(v, 2)), mx = Math.max(...d.monthly.map((m) => m.net), 1);
  const kp = (l, v, n) => `<div class="pfkp"><span class="sub">${l}</span><span class="m pv">${v}</span><span class="sub">${n}</span></div>`;
  const mon = (m) => new Date(+m.slice(0, 4), +m.slice(5) - 1, 1).toLocaleDateString("tr-TR", { month: "short" }) + " " + m.slice(2, 4);
  box.innerHTML = head + `<div class="pfpk">${kp("Yıllık net", fmt(d.total, 0) + " ₺", "stopaj sonrası")}${kp("Aylık ortalama", fmt(d.total / 12, 0) + " ₺", "yıllık tutarın 12'de biri")}${kp("Net verim", pc(d.yield), "hisselerin bugünkü değerine göre")}${kp("Net YoC", pc(d.yoc), "hisselerin maliyetine göre")}</div>
    <div class="pfd-bars">${d.monthly.map((m) => `<div class="pfd-col" title="${mon(m.month)}: ${fmt(m.net, 2)} ₺"><span class="m">${m.net ? fmt(m.net, 0) : ""}</span><i style="height:${m.net ? Math.max(3, (m.net / mx) * 100).toFixed(1) : 0}%"></i><span class="sub">${mon(m.month)}</span></div>`).join("")}</div>
    <div id="pfdtbl"></div>
    <p class="sub pfd-n">${d.missing.length ? `<span class="dn"><span aria-hidden="true">!</span> Verisi alınamadı, toplama dahil değil: ${d.missing.map(esc).join(", ")}.</span> ` : ""}İlan edilmiş ödemeler kesindir. Diğerleri, son 12 aydaki ödemelerin aynı tarihlerde tekrarlanacağı varsayımıdır; şirketler farklı ödeyebilir. Geçmiş tutarlar bedelsize göre düzeltilir. Fonlar dahil değildir.</p>`;
  sortableTable(document.getElementById("pfdtbl"), [
    { key: "symbol", label: "Hisse", fmt: (v) => `${logoHtml(v)}<span class="sym">${esc(v)}</span>` },
    { key: "qty", label: "Adet", fmt: (v) => fmt(v, v % 1 ? 2 : 0), dim: true },
    { key: "net_per_share", label: "Net / hisse", fmt: (v) => fmt(v, 4) + " ₺", dim: true },
    { key: "net", label: "Yıllık net", fmt: (v) => fmt(v, 2) + " ₺" },
    { key: "yield", label: "Net verim", fmt: pc },
    { key: "yoc", label: "Net YoC", fmt: pc },
    { key: "payments", label: "Ödemeler", left: true, fmt: (v) => v.map((x) => `${esc(dayFmt(x.date))}${x.status === "ilan" ? ' <span class="tag pu">İLAN</span>' : ' <span class="sub">tahmin</span>'}`).join(" · ") || "—" },
  ], d.rows, { sortKey: "net", onRow: (r) => { current.stockTab = "temettu"; go("hisse", r.symbol); } });
}

// ============================================================ 5. 2x2 ÇOKLU GRAFİK EKRANI (ÇOKLU)
const DEFAULT_QUAD = ["XU100", "THYAO", "XBANK", "ASELS"];
function loadQuadSyms() {
  if (current.quadSyms && current.quadSyms.length) return current.quadSyms;
  try {
    const saved = JSON.parse(localStorage.getItem("eb-coklu-semboller") || "null");
    if (Array.isArray(saved) && saved.length === 4) return (current.quadSyms = saved);
  } catch {}
  return (current.quadSyms = DEFAULT_QUAD.slice());
}
function saveQuadSyms(arr) {
  current.quadSyms = arr;
  try { localStorage.setItem("eb-coklu-semboller", JSON.stringify(arr)); } catch {}
}
const quadSym = (s) => ({ kind: quadKind(s), sym: s });
function quadKind(sym) {
  return /^X[A-Z0-9]{4}$/.test(sym) ? "index" : "stock";
}

function viewMultiChart() {
  const syms = loadQuadSyms();
  current.quadCols = current.quadCols || 2;
  current.quadPer = current.quadPer || "6mo";
  const count = current.quadCols === 1 ? 2 : 4;
  const controllers = [];

  $("#view").innerHTML = `<div class="pn mg-bar">
      <h2 class="h2">ÇOKLU GRAFİK EKRANI</h2>
      <span class="sub">Tüm panellerin dönemini eşitle:</span>
      <div class="seg sm" role="group" aria-label="Ortak dönem" id="mgper"></div>
      <div class="seg sm" role="group" aria-label="Düzen" id="mglay"></div>
      <span class="fl"></span>
      <span class="sub">Komut: <span class="kbd">ÇOKLU THYAO ASELS XU100 XBANK</span></span>
    </div>
    <div class="mg-grid${current.quadCols === 1 ? " cols1" : ""}" id="mggrid">
      ${syms.slice(0, count).map((s, i) => `<section class="pn cpn mg-cell" data-idx="${i}">
        <div class="mg-head">
          <input class="in mgsym" data-idx="${i}" value="${esc(s)}" aria-label="Panel ${i + 1} sembolü" spellcheck="false" title="Sembol yazıp Enter'a bas (ör. THYAO, XU100, XBANK)">
          <span class="nm" id="mgnm${i}">${esc(nameCache[s] ? shortName(nameCache[s]) : "")}</span>
          <span class="fl"></span>
          <button type="button" class="chip" data-open="${i}" style="height:24px;padding:0 8px;font-size:11px">Tam ekran ↗</button>
        </div>
        <div id="mgbox${i}"></div>
      </section>`).join("")}
    </div>`;

  const perSeg = document.getElementById("mgper");
  const drawPer = () => {
    perSeg.innerHTML = segHtml([["1d", "1G"], ["5d", "1H"], ["1mo", "1A"], ["3mo", "3A"], ["6mo", "6A"], ["1y", "1Y"], ["5y", "5Y"]], current.quadPer);
    segBind(perSeg, (p) => {
      current.quadPer = p;
      drawPer();
      controllers.forEach((c) => c && c.setPeriod && c.setPeriod(p));
    });
  };
  drawPer();

  const laySeg = document.getElementById("mglay");
  laySeg.innerHTML = segHtml([["2", "2×2 Dörtlü"], ["1", "1×2 İkili"]], String(current.quadCols));
  segBind(laySeg, (k) => { current.quadCols = +k; viewMultiChart(); });

  const mountCell = (i, sym) => {
    const kind = quadKind(sym);
    const box = document.getElementById("mgbox" + i);
    if (!box) return;
    controllers[i] = ProChart.mount(box, kind, sym, sym, { compact: true, height: current.quadCols === 1 ? 340 : 285, period: current.quadPer });
    if (kind === "stock") {
      loadNames([sym]).then(() => {
        const nmEl = document.getElementById("mgnm" + i);
        if (nmEl && current.quadSyms[i] === sym) nmEl.textContent = shortName(nameCache[sym] || "");
      }).catch(() => {});
    } else {
      const nmEl = document.getElementById("mgnm" + i);
      if (nmEl) nmEl.textContent = sym === "XU100" ? "BIST 100" : sym === "XU030" ? "BIST 30" : "Endeks";
    }
  };

  syms.slice(0, count).forEach((s, i) => mountCell(i, s));

  document.querySelectorAll(".mgsym").forEach((inp) => {
    inp.onkeydown = async (e) => {
      if (e.key !== "Enter" || inp.disabled) return;
      e.preventDefault();
      const idx = +inp.dataset.idx;
      const val = norm(inp.value.trim()).replace(/\.IS$/, "");
      if (!val) return;
      inp.disabled = true;
      const { error } = await checkSymbols([val], quadSym);
      if (error) toast(error, 7000, true);
      if (!inp.isConnected) return;
      inp.disabled = false;
      if (error) { inp.value = syms[idx]; inp.focus(); return; } // eski grafik kalır
      inp.value = val;
      syms[idx] = val;
      saveQuadSyms(syms);
      mountCell(idx, val);
      inp.blur();
    };
  });
  document.querySelectorAll("[data-open]").forEach((btn) => {
    btn.onclick = () => {
      const s = syms[+btn.dataset.open];
      if (quadKind(s) === "index") showChart("index", s, s);
      else go("hisse", s);
    };
  });
}

// ============================================================ 6. GENEL TEMETTÜ VE SERMAYE ARTIRIMI TAKVİMİ
async function viewCorporateCalendar(hostEl) {
  const idx = current.corpCalIdx || "XU100";
  const seq = (viewCorporateCalendar.seq = (viewCorporateCalendar.seq || 0) + 1);
  hostEl.innerHTML = `<div class="pn cal-f" style="margin-top:12px">
      <span class="sub">Evren</span>
      <div class="seg" role="group" aria-label="Endeks" id="ccidx">${segHtml([["XU030", "BIST 30"], ["XU050", "BIST 50"], ["XU100", "BIST 100"]], idx)}</div>
      <span class="sub">Yaklaşan hak kullanım tarihleri ve son ödemeler · İş Yatırım / KAP</span>
      <span class="fl"></span>
      <span class="sub">Komut: <span class="kbd">TEMETTÜTAKVİM</span> · <span class="kbd">BEDELSİZ</span></span>
    </div>
    <div class="cc-grid">
      <section class="pn" aria-labelledby="ccdt">
        <div class="ph"><h2 class="h2" id="ccdt">NAKİT TEMETTÜ TAKVİMİ</h2><span class="sub" id="ccds"></span></div>
        <div id="ccdiv"><div class="empty">Temettü takvimi taranıyor… </div></div>
      </section>
      <div class="cc-side">
        <section class="pn" aria-labelledby="ccst">
          <div class="ph"><h2 class="h2" id="ccst">SERMAYE ARTIRIMLARI (BEDELSİZ / BEDELLİ)</h2></div>
          <div id="ccsplit"><div class="empty">yükleniyor…</div></div>
        </section>
        <section class="pn" aria-labelledby="ccyt">
          <div class="ph"><h2 class="h2" id="ccyt">TEMETTÜ VERİMİ LİDERLERİ</h2><span class="sub">${esc(idx)}</span></div>
          <div id="ccyield"><div class="empty">yükleniyor…</div></div>
        </section>
      </div>
    </div>`;

  segBind(document.getElementById("ccidx"), (k) => { current.corpCalIdx = k; viewCorporateCalendar(hostEl); });

  // Sunucu hazır olan hisseleri hemen döndürür; kalan varsa aynı sayfada tamamlanana kadar yeniden sorulur
  const alive = () => seq === viewCorporateCalendar.seq && !!document.getElementById("ccdiv");
  for (let first = true; ; first = false) {
    let data;
    try { data = await api("/api/corporate-calendar?index=" + idx); }
    catch (e) {
      if (alive()) { if (first) document.getElementById("ccdiv").innerHTML = `<div class="empty">${esc(e.message)}</div>`; else document.getElementById("ccds").textContent += " · kalanlar alınamadı"; }
      return;
    }
    if (!alive()) return;
    drawCorporateCalendar(data);
    if (!data.pending) return;
    await new Promise((r) => setTimeout(r, 1500));
    if (!alive()) return;
  }
}

function drawCorporateCalendar(data) {
  const divs = data.dividends || [];
  const upCnt = divs.filter((x) => x.upcoming).length;
  document.getElementById("ccds").textContent = [
    upCnt ? `${upCnt} yaklaşan ödeme` : "son ödemeler",
    data.pending ? `${data.done}/${data.total} hisse tarandı…` : `${data.done}/${data.total} hisse`,
    data.failed && data.failed.length ? `alınamayan: ${data.failed.join(", ")}` : "",
  ].filter(Boolean).join(" · ");

  sortableTable(document.getElementById("ccdiv"), [
    { key: "symbol", label: "Hisse", fmt: (v, r) => `${logoHtml(v)}<span class="sym">${esc(v)}</span><span class="nm">${esc(shortName(r.name))}</span>` },
    { key: "date", label: "Tarih", fmt: (v, r) => `${esc(dayFmt(v))}${r.upcoming ? ' <span class="tag pu">YAKLAŞAN</span>' : ""}` },
    { key: "net_amount", label: "Net / hisse", fmt: (v) => fmt(v, 4) + " ₺" },
    { key: "amount", label: "Brüt / hisse", fmt: (v) => fmt(v, 4) + " ₺", dim: true },
    { key: "yield_pct", label: "Verim*", fmt: (v) => (v != null ? "%" + fmt(v, 2) : "—"), color: true },
  ], divs, {
    onRow: (r) => { current.stockTab = "temettu"; go("hisse", r.symbol); },
    empty: "Temettü kaydı bulunamadı",
  });

  const splits = data.splits || [];
  sortableTable(document.getElementById("ccsplit"), [
    { key: "symbol", label: "Hisse", fmt: (v) => `${logoHtml(v)}<span class="sym">${esc(v)}</span>` },
    { key: "date", label: "Tarih", fmt: (v, r) => `${esc(dayFmt(v))}${r.upcoming ? ' <span class="tag pu">YAKLAŞAN</span>' : ""}` },
    { key: "bonus_cap", label: "Tür / Oran", left: true, fmt: (_, r) => [
      r.bonus_cap ? `<span class="tag acc">Bedelsiz %${fmt(r.bonus_cap, 0)}</span>` : "",
      r.bonus_div ? `<span class="tag acc">Bedelsiz (Kâr payı) %${fmt(r.bonus_div, 0)}</span>` : "",
      r.rights ? `<span class="tag pd">Bedelli %${fmt(r.rights, 0)}</span>` : "",
    ].filter(Boolean).join(" ") || "—" },
  ], splits, {
    onRow: (r) => { current.stockTab = "temettu"; go("hisse", r.symbol); },
    empty: "Sermaye artırımı kaydı yok",
  });

  sortableTable(document.getElementById("ccyield"), [
    { key: "symbol", label: "Hisse", fmt: (v, r) => `${logoHtml(v)}<span class="sym">${esc(v)}</span><span class="nm">${esc(shortName(r.name))}</span>` },
    { key: "price", label: "Son", fmt: (v) => fmt(v) },
    { key: "div_yield", label: "Temettü verimi", fmt: (v) => "%" + fmt(v, 2), color: true },
    { key: "pe", label: "F/K", fmt: (v) => (v && v > 0 ? fmt(v) : "—"), dim: true },
  ], data.top_yielders || [], {
    sortKey: "div_yield",
    onRow: (r) => { current.stockTab = "temettu"; go("hisse", r.symbol); },
    empty: "Veri yok",
  });
}

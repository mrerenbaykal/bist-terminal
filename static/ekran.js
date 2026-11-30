// BIST Terminal - bayraklar, önem etiketi, şirket logoları, fiyat parlaması, ana ekran panelleri, AI yorumu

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
  const el = sec.querySelector(".chart");
  fillPanelHead(sec, p);
  api(`/api/history/${p.kind}/${encodeURIComponent(p.symbol)}?period=${p.period}`).then((pts) => {
    if (!el.isConnected) return;
    const ok = (pts || []).filter((x) => x.v != null), lastV = ok.length ? ok[ok.length - 1].v : null;
    lineChart(el, pts, { dec: p.kind === "fund" || (p.kind === "fx" && lastV != null && lastV < 100) ? 4 : 2, ...(p.kind === "fx" || p.kind === "fund" ? { color: "var(--blue)" } : {}) });
    const pf = sec.querySelector("[data-pf]");
    if (pf && ok.length > 1) pf.innerHTML = `${PER_LBL[p.period]} <span class="m" style="color:var(--text)">${pct((lastV / ok[0].v - 1) * 100)}</span>`;
  }).catch(() => { if (el.isConnected) el.innerHTML = '<div class="empty">Grafik verisi alınamadı</div>'; });
}
const refreshPanelHeads = () => document.querySelectorAll("#hpanels section[data-i]").forEach((sec) => { const p = homePanels()[+sec.dataset.i]; if (p) fillPanelHead(sec, p); });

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
      try { await api(`/api/panel/${asked}/${encodeURIComponent(symbol)}`); }
      catch (e) { if ($("#ppm")) $("#ppm").textContent = e.message; return false; }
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

async function tabAi(el, s) {
  stopAi();
  el.innerHTML = '<div class="empty">yükleniyor…</div>';
  let st;
  try { st = await api("/api/ai/status"); } catch (e) { if (el.isConnected) el.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  if (!el.isConnected || current.symbol !== s || current.stockTab !== "ai") return;
  if (!st.configured) return aiSetup(el, s, st);
  el.innerHTML = `<div class="ai">
    <form class="ai-f" id="aif"><input class="in" id="aiq" maxlength="500" autocomplete="off" aria-label="Soru (isteğe bağlı)" placeholder="İsteğe bağlı soru: ör. Borçluluğu riskli mi?"><button class="btn" id="aigo">Yorumla</button><button type="button" class="btn2" id="aistop" hidden>Durdur</button></form>
    <div class="sub ai-st" id="aist" role="status"></div>
    <div class="ai-o" id="aio"></div>
    <p class="sub ai-n">Bilgilendirme amaçlıdır, <b>yatırım tavsiyesi değildir</b>. Yapay zekâ hata yapabilir; önemli rakamları diğer sekmelerden kontrol et. Anthropic'e yalnızca hissenin verileri ve sorun gönderilir; portföyün, notların ve alarmların gönderilmez. Her yorum kendi API hesabından ücretlendirilir. <button type="button" class="lnkb" id="aidel">API anahtarını sil</button></p></div>`;
  const out = $("#aio"), status = $("#aist"), goBtn = $("#aigo"), stopBtn = $("#aistop");
  const show = (r) => { out.innerHTML = aiHtml(r.text); status.textContent = r.note; $("#aiq").value = r.question; goBtn.textContent = "Yeniden yorumla"; };
  if (aiResults[s]) show(aiResults[s]);
  else out.innerHTML = `<div class="empty">${esc(st.model)}; fiyat, bilanço, sektör, temettü, analist ve KAP verilerini birlikte değerlendirir.</div>`;
  $("#aidel").onclick = async () => {
    if (!(await askDialog("API anahtarını sil", "<p>Anahtar bu bilgisayarın parola kasasından silinsin mi? Yeniden yorum almak için tekrar girmen gerekir.</p>", [["sil", "Anahtarı sil"]]))) return;
    stopAi();
    try { const r = await api("/api/ai/key", { method: "DELETE" }); toast(r.configured ? "Kayıtlı anahtar silindi; ortam değişkenindeki anahtar kullanılmaya devam ediyor" : "API anahtarı silindi", 6000); tabAi(el, s); }
    catch (e) { toast(e.message); }
  };
  stopBtn.onclick = stopAi;
  $("#aif").onsubmit = async (e) => {
    e.preventDefault();
    if (aiRun) return;
    const question = $("#aiq").value.trim(), ctl = (aiRun = new AbortController());
    let text = "", finished = false;
    const alive = () => out.isConnected && aiRun === ctl;
    goBtn.disabled = true; stopBtn.hidden = false; out.innerHTML = ""; status.textContent = "Başlıyor…";
    const onEvent = (ev) => {
      if (ev.t === "status") status.textContent = ev.v;
      else if (ev.t === "text") { if (!text) status.textContent = "Yazıyor…"; text += ev.v; out.innerHTML = aiHtml(text); }
      else if (ev.t === "error") { finished = true; if (ev.discard) { text = ""; out.innerHTML = ""; } status.textContent = "× " + ev.v + (text ? " · yukarıdaki yorum yarım kaldı" : ""); }
      else if (ev.t === "done") {
        finished = true;
        const note = [new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" }) + "'de oluşturuldu", `${fmt(ev.input + ev.output, 0)} token${ev.cost != null ? ` (yaklaşık ${fmt(ev.cost, 3)} $)` : ""}`,
          ev.truncated ? "! yorum uzunluk sınırında kesildi" : "", ev.missing.length ? "! alınamayan veri: " + ev.missing.map((k) => AI_PARTS[k] || k).join(", ") : ""].filter(Boolean).join(" · ");
        aiResults[s] = { text, note, question };
        show(aiResults[s]);
      }
    };
    try {
      const r = await fetch("/api/ai/analyze", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ symbol: s, question }), signal: ctl.signal });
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
      if (out.isConnected) status.textContent = err.name === "AbortError" ? "Durduruldu" + (text ? " · yorum eksik. O ana kadar kullanılan token'lar ücretlendirilebilir." : "") : "× " + (err.message || "Bağlantı hatası");
    } finally {
      if (aiRun === ctl) aiRun = null;
      if (out.isConnected) { goBtn.disabled = false; stopBtn.hidden = true; }
    }
  };
}
const AI_PARTS = { ozet: "fiyat ve temel veriler", teknik: "teknik göstergeler", mali: "bilanço", sektor_kiyasi: "sektör kıyası", temettu: "temettü", analistler: "analist görüşleri", makro: "makro" };

function aiSetup(el, s, st) {
  el.innerHTML = `<div class="ai ai-k"><h3 class="h3">YAPAY ZEKÂ YORUMUNU AÇ</h3>
    <p>Yorumları <b>${esc(st.model)}</b> hazırlar. Bunun için kendi Claude API anahtarın gerekir. API, Claude aboneliğinden ayrıdır ve kullandıkça ücretlendirilir.</p>
    <ol><li><a href="https://platform.claude.com/" target="_blank" rel="noopener">platform.claude.com</a> adresinde hesap aç ve bakiye yükle.</li><li><b>API Keys</b> bölümünde anahtar oluştur. Harcama sınırı koyman iyi olur.</li><li>Anahtarı buraya yapıştır:</li></ol>
    <form class="ai-f" id="aikf"><input class="in" id="aik" type="password" autocomplete="off" spellcheck="false" placeholder="sk-ant-…" aria-label="Claude API anahtarı" required minlength="20"><button class="btn" id="aiks">Doğrula ve kaydet</button></form>
    <div class="sub ai-st" id="aist" role="status"></div>
    <p class="sub ai-n">Anahtar bu bilgisayarın parola kasasında saklanır (Mac: Anahtar Zinciri, Windows: Kimlik Bilgisi Yöneticisi). Yedek dosyalarına yazılmaz. Anahtarını kimseyle paylaşma; arkadaşların kendi anahtarlarını girer. Doğrulama ücretsizdir.</p></div>`;
  $("#aikf").onsubmit = async (e) => {
    e.preventDefault();
    const inp = $("#aik"), btn = $("#aiks"), key = inp.value.trim();
    inp.value = "";
    btn.disabled = true;
    $("#aist").textContent = "Anahtar doğrulanıyor…";
    try {
      await api("/api/ai/key", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key }) });
      toast("API anahtarı kaydedildi");
      if (el.isConnected && current.stockTab === "ai") tabAi(el, s);
    } catch (err) { if (btn.isConnected) { $("#aist").textContent = "× " + err.message; btn.disabled = false; inp.focus(); } }
  };
}

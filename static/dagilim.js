// EB Terminal · Portföy dağılımı: hisseler ve fonlar için ayrı halka grafikler.
// Her halka yalnızca kendi grubunun toplamına göre yüzde gösterir. Renkler tokens.css'teki --d1…--d5;
// beşten fazla varlık olursa en küçükleri gri "Diğer" diliminde toplanır.

const DILIM_MAX = 5;

/** [{symbol, value}] -> [{label, value, pct, color}] büyükten küçüğe; değeri olmayanlar atlanır. */
function dilimler(rows, max = DILIM_MAX) {
  const list = rows.filter((r) => r.value > 0).sort((a, b) => b.value - a.value);
  const total = list.reduce((s, r) => s + r.value, 0);
  if (!total) return [];
  const head = list.length > max ? list.slice(0, max) : list;
  const out = head.map((r, i) => ({ label: r.symbol, value: r.value, color: `var(--d${i + 1})` }));
  const rest = list.slice(head.length).reduce((s, r) => s + r.value, 0);
  if (rest > 0) out.push({ label: `Diğer (${list.length - head.length})`, value: rest, color: "var(--gray)", other: true });
  out.forEach((d) => (d.pct = (d.value / total) * 100));
  return out;
}

// Halka dilimi: merkez (c,c), dış yarıçap R, iç yarıçap r, açılar radyan (0 = tepe, saat yönü)
function halkaYolu(c, R, r, a0, a1) {
  const p = (rad, a) => `${(c + rad * Math.sin(a)).toFixed(2)} ${(c - rad * Math.cos(a)).toFixed(2)}`;
  const big = a1 - a0 > Math.PI ? 1 : 0;
  return `M${p(R, a0)}A${R} ${R} 0 ${big} 1 ${p(R, a1)}L${p(r, a1)}A${r} ${r} 0 ${big} 0 ${p(r, a0)}Z`;
}

/** Bir grubun halkası ve açıklaması. share: grubun tüm portföydeki payı (%). */
function halkaHtml(baslik, share, ds, fmtFn, escFn) {
  const S = 112, c = S / 2, R = 54, r = 36;
  let a = 0, paths = "";
  ds.forEach((d, i) => {
    const span = (d.pct / 100) * Math.PI * 2;
    // Tek dilim tam halkadır: yay çizilemediği için iki yarım halka olarak çizilir
    const yol = ds.length === 1 ? halkaYolu(c, R, r, 0, Math.PI) + halkaYolu(c, R, r, Math.PI, Math.PI * 2) : halkaYolu(c, R, r, a, a + span);
    paths += `<path d="${yol}" fill="${d.color}" data-di="${i}"></path>`;
    a += span;
  });
  const items = ds.map((d, i) => `<li data-di="${i}"><i style="background:${d.color}"></i><span class="m">${escFn(d.label)}</span><b class="m">%${fmtFn(d.pct, 1)}</b></li>`).join("");
  return `<figure class="dpie" data-g="${escFn(baslik)}">
    <div class="dpie-g"><svg viewBox="0 0 ${S} ${S}" width="${S}" height="${S}" role="img" aria-label="${escFn(baslik)} dağılımı: ${ds.map((d) => `${escFn(d.label)} yüzde ${fmtFn(d.pct, 1)}`).join(", ")}">${paths}</svg>
      <div class="dpie-c"><span>${escFn(baslik)}</span><b class="m">%${fmtFn(share, 1)}</b></div></div>
    <ul class="dpie-l">${items}</ul></figure>`;
}

/** Fare dilim ya da açıklama satırının üstündeyken ipucu gösterir ve o dilimi öne çıkarır. */
function halkaEtkilesim(root, fmtFn) {
  if (root.dataset.dpie) return;
  root.dataset.dpie = "1";
  let tip = null;
  const off = () => {
    root.querySelectorAll(".dpie.hl").forEach((f) => f.classList.remove("hl"));
    root.querySelectorAll("[data-di].on").forEach((e) => e.classList.remove("on"));
    if (tip) tip.style.display = "none";
  };
  root.addEventListener("mouseover", (e) => {
    const el = e.target.closest("[data-di]"), fig = el && el.closest(".dpie");
    off();
    if (!fig) return;
    const i = el.dataset.di, d = (root._dpie || {})[fig.dataset.g]?.[i];
    if (!d) return;
    fig.classList.add("hl");
    fig.querySelectorAll(`[data-di="${i}"]`).forEach((x) => x.classList.add("on"));
    if (!tip) { tip = document.createElement("div"); tip.className = "tip"; root.style.position = "relative"; root.appendChild(tip); }
    tip.textContent = `${d.label} · %${fmtFn(d.pct, 1)} · ${fmtFn(d.value, 0)} ₺`;
    const rr = root.getBoundingClientRect(), br = el.getBoundingClientRect();
    tip.style.display = "block";
    tip.style.left = `${Math.max(0, Math.min(br.left - rr.left, rr.width - tip.offsetWidth))}px`;
    tip.style.top = `${br.top - rr.top - tip.offsetHeight - 6}px`;
  });
  root.addEventListener("mouseleave", off);
}

if (typeof module !== "undefined") module.exports = { dilimler, halkaYolu, halkaHtml };

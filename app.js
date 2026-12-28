(() => {
  const STORAGE_KEY = "tri_m_coach_state_v1";
  const DAYS_FR = ["Dim", "Lun", "Mar", "Mer", "Jeu", "Ven", "Sam"];
  const MONTHS_FR = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

  let planData = null;
  let state = {
    ftp_w: null,
    overrides: {} // { [workoutId]: { date?, done?, note?, reason? } }
  };
  let activeFilter = "all";
  let activeWorkoutId = null;

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          state = { ftp_w: parsed.ftp_w || null, overrides: parsed.overrides || {} };
        }
      }
    } catch (_) {}
  }

  function saveState() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (_) {}
  }

  function getFtp() {
    return Number(state.ftp_w || (planData && planData.default_ftp_w) || 150);
  }

  function parseIsoDate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d);
  }

  function toIsoDate(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function addDays(iso, delta) {
    const d = parseIsoDate(iso);
    d.setDate(d.getDate() + delta);
    return toIsoDate(d);
  }

  function formatDateFr(iso) {
    const d = parseIsoDate(iso);
    return `${DAYS_FR[d.getDay()]} ${d.getDate()} ${MONTHS_FR[d.getMonth()]}`;
  }

  function formatDuration(sec) {
    const total = Math.round(sec || 0);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    if (h > 0) return `${h}h${String(m).padStart(2, "0")}`;
    return `${m} min`;
  }

  function formatPace(sec) {
    const t = Math.round(sec);
    const m = Math.floor(t / 60);
    const s = t % 60;
    return `${m}'${String(s).padStart(2, "0")}"/km`;
  }

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function getEffectiveWorkouts() {
    return planData.workouts.map((w) => {
      const ov = state.overrides[w.id] || {};
      const effDate = ov.date || w.default_date;
      return {
        ...w,
        date: effDate,
        moved: effDate !== w.default_date,
        done: ov.done !== undefined ? Boolean(ov.done) : (ov.skipped ? false : Boolean(w.default_done)),
        skipped: ov.skipped !== undefined ? Boolean(ov.skipped) : (ov.done ? false : Boolean(w.default_skipped)),
        note: ov.note || "",
        reason: ov.reason || ""
      };
    }).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  }

  function badgeLabel(w) {
    if (w.discipline === "indoor_bike") return "MyWhoosh · ERG";
    if (w.discipline === "run") return `Garmin · ±${planData.pace_tolerance_sec}s`;
    if (w.discipline === "open_water_swim") return "Garmin · Mer (sans palmes)";
    return "Maison · Renfo";
  }

  function flattenSteps(steps) {
    const out = [];
    for (const s of steps) {
      if (s.steps && s.steps.length) {
        const rep = s.repeat || 1;
        for (let i = 0; i < rep; i++) out.push(...flattenSteps(s.steps));
      } else {
        out.push(s);
      }
    }
    return out;
  }

  function bikeColor(pct) {
    if (pct < 56) return "#94a3b8";
    if (pct < 76) return "#3b82f6";
    if (pct < 88) return "#10b981";
    if (pct < 105) return "#f59e0b";
    if (pct < 120) return "#f97316";
    return "#ef4444";
  }

  function runColor(center) {
    if (center >= 390) return "#64748b";
    if (center >= 380) return "#0ea5e9";
    if (center >= 370) return "#0d9488";
    return "#6366f1";
  }

  function renderSvg(w) {
    const flat = flattenSteps(w.steps);
    const width = 320, height = 84, padTop = 12, padBot = 4, usableH = height - padTop - padBot;

    if (w.discipline === "indoor_bike") {
      const total = flat.reduce((a, s) => a + (s.duration_sec || 0), 0);
      if (!total) return "";
      let maxPct = 105;
      flat.forEach((s) => {
        [s.power_pct, s.power_low_pct, s.power_high_pct].forEach((v) => {
          if (v && v > maxPct) maxPct = v + 8;
        });
      });
      const yFtp = padTop + usableH * (1 - 100 / maxPct);
      let shapes = `<line x1="0" y1="${yFtp.toFixed(1)}" x2="${width}" y2="${yFtp.toFixed(1)}" stroke="#cbd5e1" stroke-dasharray="3 3" stroke-width="1"/>`;
      let x = 0;
      for (const s of flat) {
        const dur = s.duration_sec || 0;
        if (!dur) continue;
        const bw = (dur / total) * width;
        if (s.power_low_pct != null && s.power_high_pct != null) {
          const y1 = padTop + usableH * (1 - s.power_low_pct / maxPct);
          const y2 = padTop + usableH * (1 - s.power_high_pct / maxPct);
          const col = bikeColor((s.power_low_pct + s.power_high_pct) / 2);
          shapes += `<polygon points="${x.toFixed(1)},${height - padBot} ${x.toFixed(1)},${y1.toFixed(1)} ${(x + bw).toFixed(1)},${y2.toFixed(1)} ${(x + bw).toFixed(1)},${height - padBot}" fill="${col}" fill-opacity="0.88"/>`;
        } else {
          const p = s.power_pct || 60;
          const y = padTop + usableH * (1 - p / maxPct);
          const bh = Math.max(2, height - padBot - y);
          shapes += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(1, bw - 0.6).toFixed(1)}" height="${bh.toFixed(1)}" rx="2" fill="${bikeColor(p)}" fill-opacity="0.9"/>`;
        }
        x += bw;
      }
      return `<svg viewBox="0 0 ${width} ${height}" class="profile-svg">${shapes}</svg>`;
    }

    if (w.discipline === "run") {
      const weights = flat.map((s) => s.distance_m || (s.duration_sec || 0) * 2.6);
      const total = weights.reduce((a, b) => a + b, 0);
      if (!total) return "";
      const slowRef = 425, fastRef = 345;
      let shapes = "", x = 0;
      flat.forEach((s, i) => {
        const bw = (weights[i] / total) * width;
        const isFree = s.pace_center_sec == null;
        const c = s.pace_center_sec || 395;
        const ratio = isFree
          ? ((s.section || "main") === "main" ? 0.45 : 0.28)
          : Math.max(0.18, Math.min(0.95, (slowRef - c) / (slowRef - fastRef)));
        const bh = usableH * ratio;
        const y = height - padBot - bh;
        shapes += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(1.5, bw - 1).toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="${isFree ? "#94a3b8" : runColor(c)}" fill-opacity="0.88"/>`;
        if (bw >= 48) {
          const lbl = isFree ? "Libre" : formatPace(c).replace("/km", "");
          shapes += `<text x="${(x + bw / 2).toFixed(1)}" y="${(y - 3).toFixed(1)}" text-anchor="middle" font-size="9" font-weight="700" fill="#334155">${lbl}</text>`;
        }
        x += bw;
      });
      return `<svg viewBox="0 0 ${width} ${height}" class="profile-svg">${shapes}</svg>`;
    }

    const total = flat.reduce((a, s) => a + (s.duration_sec || 0), 0);
    if (!total) return "";
    let shapes = "", x = 0;
    const isSwim = w.discipline === "open_water_swim";
    for (const s of flat) {
      const dur = s.duration_sec || 0;
      if (!dur) continue;
      const bw = (dur / total) * width;
      const sec = (s.section || "main").toLowerCase();
      const note = (s.note || "").toLowerCase();
      let ratio = 0.72, col = isSwim ? "#0ea5e9" : "#7c3aed";
      if (sec === "warmup" || sec === "cooldown") {
        ratio = 0.42; col = isSwim ? "#38bdf8" : "#a78bfa";
      } else if (note.includes("récup") || note.includes("calme")) {
        ratio = 0.30; col = "#cbd5e1";
      }
      const bh = usableH * ratio;
      const y = height - padBot - bh;
      shapes += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(1.5, bw - 1).toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="${col}" fill-opacity="0.88"/>`;
      x += bw;
    }
    return `<svg viewBox="0 0 ${width} ${height}" class="profile-svg">${shapes}</svg>`;
  }

  function formatSingleStepHtml(s, discipline, ftp) {
    const qty = s.duration_sec
      ? formatDuration(s.duration_sec)
      : (s.distance_m ? (s.distance_m >= 1000 ? `${(s.distance_m / 1000).toFixed(1)} km` : `${s.distance_m} m`) : "");

    if (discipline === "run" && s.pace_fast_sec != null && s.pace_slow_sec != null) {
      const target = `<span class="metric">${formatPace(s.pace_fast_sec)} – ${formatPace(s.pace_slow_sec)}</span>`;
      const note = s.note ? ` <span class="muted">— ${esc(s.note)}</span>` : "";
      return `${esc(qty)} à ${target}${note}`;
    }
    if (discipline === "indoor_bike" || discipline === "outdoor_bike") {
      let target = "";
      if (s.power_low_pct != null && s.power_high_pct != null) {
        const w1 = Math.round((ftp * s.power_low_pct) / 100);
        const w2 = Math.round((ftp * s.power_high_pct) / 100);
        target = `<span class="metric">rampe ${Math.round(s.power_low_pct)}→${Math.round(s.power_high_pct)}% (${w1}→${w2} W)</span>`;
      } else {
        const p = s.power_pct || 65;
        const w = Math.round((ftp * p) / 100);
        target = `<span class="metric">${Math.round(p)}% (${w} W)</span>`;
      }
      const cad = s.cadence ? ` <span class="cad">${s.cadence} rpm</span>` : "";
      const note = s.note ? ` <span class="muted">— ${esc(s.note)}</span>` : "";
      return `${esc(qty)} à ${target}${cad}${note}`;
    }
    const namePart = s.name ? ` <span class="metric">${esc(s.name)}</span>` : "";
    const notePart = s.note ? ` <span class="muted">— ${esc(s.note)}</span>` : "";
    return `${esc(qty)}${namePart}${notePart}`;
  }

  function getSeaByDate() {
    const map = new Map();
    if (planData && planData.sea_weather && Array.isArray(planData.sea_weather.days)) {
      for (const d of planData.sea_weather.days) {
        if (d && d.date) map.set(d.date, d);
      }
    }
    return map;
  }

  function shortTitle(name) {
    return String(name || "")
      .replace(/^B\d+-S\d+\s+[A-Z0-9-]+\s*[—–-]\s*/i, "")
      .replace(/\s*\((?:1h|45\s*min|50\s*min|55\s*min)\)\s*$/i, "")
      .trim();
  }

  function shortBadgeLabel(w) {
    if (w.discipline === "indoor_bike" || w.discipline === "outdoor_bike") return "Vélo";
    if (w.discipline === "run") return "CAP";
    if (w.discipline === "open_water_swim") return "Mer";
    return "Renfo";
  }

  function renderSeaPillHtml(d, extraClass = "") {
    if (!d) return "";
    const statusLabel = d.status === "GREEN" ? "Feu vert" : (d.status === "ORANGE" ? "Limite" : "Agité");
    const seaT = d.sea_temp_c != null ? `${d.sea_temp_c}°C` : "?";
    const tip = `Vent ${d.best_wind_kmh} km/h ${d.best_wind_dir} (${d.best_hour}) · Eau ${seaT}`;
    return `
      <div class="day-sea ${extraClass}" title="${esc(tip)}">
        <div class="day-sea-top">
          <span>${d.wave_min_cm}–${d.wave_max_cm} cm</span>
          <span class="sea-status sea-${esc(d.status)}">${statusLabel}</span>
        </div>
      </div>
    `;
  }

  const DONE_STAMP_HTML = `<div class="done-stamp" aria-label="Séance réalisée"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></div>`;
  const SKIP_STAMP_HTML = `<div class="skip-stamp" aria-label="Séance non faite"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></div>`;

  function renderCompactCardHtml(w) {
    const kpi = (w.discipline === "run" && w.distance_m)
      ? `${(w.distance_m / 1000).toFixed(1)} km`
      : formatDuration(w.duration_sec);
    const movedMark = w.moved ? `<span class="tag-moved">↔</span>` : "";
    const stamp = w.done ? DONE_STAMP_HTML : (w.skipped ? SKIP_STAMP_HTML : "");
    const statusCls = w.done ? "is-done" : (w.skipped ? "is-skipped" : "");
    return `
      <article class="card card-${esc(w.discipline)} ${statusCls}" data-wid="${esc(w.id)}">
        <div class="card-top">
          <span class="badge badge-${esc(w.discipline)}">${esc(shortBadgeLabel(w))}</span>
          <div style="display:flex;align-items:center;gap:4px;">
            ${movedMark}
            <span class="card-kpi-inline">${esc(kpi)}</span>
          </div>
        </div>
        <h3 class="card-title">${esc(shortTitle(w.name))}</h3>
        <div class="chart-box">${renderSvg(w)}${stamp}</div>
      </article>
    `;
  }

  function renderCardHtml(w) {
    const kpi = (w.discipline === "run" && w.distance_m)
      ? `${(w.distance_m / 1000).toFixed(1)} km · ~${formatDuration(w.duration_sec)}`
      : formatDuration(w.duration_sec);

    const movedTag = w.moved ? `<span class="tag-moved">Déplacée</span>` : "";
    const doneTag = w.done ? `<span class="tag-done">✓ Fait</span>` : "";
    const noteHtml = w.note ? `<div class="card-note-preview">📝 ${esc(w.note)}</div>` : "";
    const seaDay = getSeaByDate().get(w.date);
    const cardSeaHtml = seaDay ? renderSeaPillHtml(seaDay, "card-sea") : "";
    const stamp = w.done ? DONE_STAMP_HTML : (w.skipped ? SKIP_STAMP_HTML : "");
    const statusCls = w.done ? "is-done" : (w.skipped ? "is-skipped" : "");

    return `
      <article class="card card-${esc(w.discipline)} ${statusCls}" data-wid="${esc(w.id)}">
        <div class="card-top">
          <div class="card-date-wrap">
            <span class="card-date">${esc(formatDateFr(w.date))}</span>
            ${movedTag}${doneTag}
          </div>
          <span class="badge badge-${esc(w.discipline)}">${esc(shortBadgeLabel(w))}</span>
        </div>
        <h3 class="card-title">${esc(shortTitle(w.name))}</h3>
        <div class="card-meta">${esc(kpi)}</div>
        ${cardSeaHtml}
        <div class="chart-box">${renderSvg(w)}${stamp}</div>
        ${noteHtml}
      </article>
    `;
  }

  function checkRunConflict(workoutId, newDateIso) {
    const all = getEffectiveWorkouts();
    const target = all.find((w) => w.id === workoutId);
    if (!target || target.discipline !== "run") return null;
    const prev = addDays(newDateIso, -1);
    const next = addDays(newDateIso, 1);
    const clash = all.find(
      (w) => w.id !== workoutId && w.discipline === "run" && (w.date === newDateIso || w.date === prev || w.date === next)
    );
    if (clash) {
      return `Attention névrome : une autre séance CAP (${clash.name}) est prévue le ${formatDateFr(clash.date)}. Laissez si possible 48 h entre deux sorties CAP.`;
    }
    return null;
  }

  function getMondayIso(iso) {
    const d = parseIsoDate(iso);
    const day = d.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    d.setDate(d.getDate() + diff);
    return toIsoDate(d);
  }

  function renderAll() {
    const workouts = getEffectiveWorkouts();
    const ftp = getFtp();
    const todayIso = toIsoDate(new Date());

    // Header
    document.getElementById("blockTitle").textContent = planData.block_name;
    document.getElementById("raceEyebrow").textContent = planData.race_target;
    const daysLeft = Math.ceil((parseIsoDate(planData.race_date) - parseIsoDate(todayIso)) / 86400000);
    document.getElementById("countdownBadge").textContent = `J-${daysLeft}`;
    document.getElementById("ftpBadge").textContent = `FTP ${ftp} W`;

    const doneCount = workouts.filter((w) => w.done).length;
    const skippedCount = workouts.filter((w) => w.skipped).length;
    const movedCount = workouts.filter((w) => w.moved).length;
    document.getElementById("progressLabel").textContent = `${doneCount} / ${workouts.length} séances réalisées`;
    const metaBits = [];
    if (skippedCount) metaBits.push(`${skippedCount} non faite(s)`);
    if (movedCount) metaBits.push(`${movedCount} déplacée(s)`);
    document.getElementById("movedCountLabel").textContent = metaBits.join(" · ");
    document.getElementById("progressFill").style.width = `${Math.round((doneCount / Math.max(1, workouts.length)) * 100)}%`;

    const seaByDate = getSeaByDate();

    // Vue 1 : Planning complet par semaine
    const filtered = activeFilter === "all" ? workouts : workouts.filter((w) => w.discipline === activeFilter);
    const groups = new Map();
    for (const w of filtered) {
      const mon = getMondayIso(w.date);
      if (!groups.has(mon)) groups.set(mon, []);
      groups.get(mon).push(w);
    }

    const sortedMondays = Array.from(groups.keys()).sort();
    const currentMondayIso = getMondayIso(todayIso);
    const firstIsOpening = sortedMondays.length > 0 && parseIsoDate(groups.get(sortedMondays[0])[0].date).getDay() >= 5;

    let weeksHtml = "";
    let prevMetrics = null;
    function fmtDelta(cur, prev) {
      if (prev == null || prev <= 0 || cur <= 0) return "";
      const pct = Math.round(((cur - prev) / prev) * 100);
      const cls = pct > 0 ? "delta-pos" : (pct < 0 ? "delta-neg" : "delta-zero");
      const sign = pct >= 0 ? "+" : "";
      return ` <span class="${cls}">(${sign}${pct} %)</span>`;
    }

    sortedMondays.forEach((mon, idx) => {
      const items = groups.get(mon);
      const isOpening = firstIsOpening && idx === 0;
      const title = isOpening
        ? "Ouverture — Dès aujourd'hui"
        : `Semaine ${firstIsOpening ? idx : idx + 1}`;
      const monDate = parseIsoDate(mon);
      const sunDate = new Date(monDate);
      sunDate.setDate(monDate.getDate() + 6);
      const startFr = formatDateFr(toIsoDate(monDate));
      const endFr = formatDateFr(toIsoDate(sunDate));

      const htSec = items.filter((w) => w.discipline === "indoor_bike").reduce((a, w) => a + w.duration_sec, 0);
      const runKm = items.filter((w) => w.discipline === "run").reduce((a, w) => a + w.distance_m, 0) / 1000;
      const swimSec = items.filter((w) => w.discipline === "open_water_swim").reduce((a, w) => a + w.duration_sec, 0);
      const strSec = items.filter((w) => w.discipline === "strength").reduce((a, w) => a + w.duration_sec, 0);
      const totSec = items.reduce((a, w) => a + w.duration_sec, 0);

      const dHt = isOpening ? "" : fmtDelta(htSec, prevMetrics && prevMetrics.htSec);
      const dRun = isOpening ? "" : fmtDelta(runKm, prevMetrics && prevMetrics.runKm);
      const dSwim = isOpening ? "" : fmtDelta(swimSec, prevMetrics && prevMetrics.swimSec);
      const dStr = isOpening ? "" : fmtDelta(strSec, prevMetrics && prevMetrics.strSec);
      const dTot = isOpening ? "" : fmtDelta(totSec, prevMetrics && prevMetrics.totSec);

      if (!isOpening) {
        prevMetrics = { htSec, runKm, swimSec, strSec, totSec };
      }

      const weekDatesIso = [];
      for (let dOff = 0; dOff < 7; dOff++) {
        const cur = new Date(monDate);
        cur.setDate(monDate.getDate() + dOff);
        weekDatesIso.push(toIsoDate(cur));
      }
      const weekHasSea = weekDatesIso.some((iso) => seaByDate.has(iso));

      let colsHtml = "";
      for (const curIso of weekDatesIso) {
        const dayItems = items.filter((w) => w.date === curIso);
        const isEmpty = dayItems.length === 0;
        let seaHtml = "";
        if (weekHasSea) {
          if (seaByDate.has(curIso)) {
            seaHtml = renderSeaPillHtml(seaByDate.get(curIso));
          } else {
            const phLabel = curIso > todayIso ? "Météo à venir" : "—";
            seaHtml = `<div class="day-sea day-sea-placeholder">${phLabel}</div>`;
          }
        }
        const isToday = curIso === todayIso;
        const todayPill = isToday ? `<span class="today-tag">Aujourd'hui</span>` : "";
        colsHtml += `
          <div class="day-col ${isEmpty ? "is-empty" : ""} ${isToday ? "is-today" : ""}" data-date="${curIso}">
            <div class="day-col-head"><span>${esc(formatDateFr(curIso))}</span>${todayPill}</div>
            ${seaHtml}
            ${isEmpty ? `<div class="day-rest">Repos</div>` : dayItems.map(renderCompactCardHtml).join("")}
          </div>
        `;
      }

      const isCurrentWeek = mon === currentMondayIso;
      weeksHtml += `
        <section class="week-block" data-monday="${mon}" ${isCurrentWeek ? 'data-current-week="1"' : ""}>
          <div class="week-header">
            <div>
              <h2>${esc(title)}</h2>
              <div class="muted">${esc(startFr)} → ${esc(endFr)}</div>
            </div>
            <div class="week-kpis">
              ${htSec ? `<span class="pill">HT <strong>${formatDuration(htSec)}</strong>${dHt}</span>` : ""}
              ${runKm ? `<span class="pill">CAP <strong>${runKm.toFixed(1)} km</strong>${dRun}</span>` : ""}
              ${swimSec ? `<span class="pill">Mer <strong>${formatDuration(swimSec)}</strong>${dSwim}</span>` : ""}
              ${strSec ? `<span class="pill">Renfo <strong>${formatDuration(strSec)}</strong>${dStr}</span>` : ""}
              <span class="pill">Total <strong>${formatDuration(totSec)}</strong>${dTot}</span>
            </div>
          </div>
          <div class="week-7cols">${colsHtml}</div>
        </section>
      `;
    });
    document.getElementById("weeksContainer").innerHTML = weeksHtml;

    // Input FTP
    document.getElementById("ftpInput").value = ftp;

    // Bind card clicks
    document.querySelectorAll(".card[data-wid]").forEach((el) => {
      el.addEventListener("click", () => openSheet(el.getAttribute("data-wid")));
    });
  }

  function openSheet(wid) {
    const w = getEffectiveWorkouts().find((x) => x.id === wid);
    if (!w) return;
    activeWorkoutId = wid;
    const ftp = getFtp();

    const badge = document.getElementById("sheetBadge");
    badge.className = `badge badge-${w.discipline}`;
    badge.textContent = badgeLabel(w);

    document.getElementById("sheetTitle").textContent = w.name;
    const kpi = (w.discipline === "run" && w.distance_m)
      ? `${(w.distance_m / 1000).toFixed(1)} km · ~${formatDuration(w.duration_sec)}`
      : formatDuration(w.duration_sec);
    document.getElementById("sheetMeta").textContent = `${formatDateFr(w.date)} · ${kpi}` + (w.zwo_file ? ` · Fichier .zwo prêt` : "");
    document.getElementById("sheetChart").innerHTML = renderSvg(w);
    document.getElementById("sheetDesc").textContent = w.description;

    const stepsHtml = w.steps.map((s) => {
      if (s.steps && s.steps.length) {
        const sub = s.steps.map((c) => formatSingleStepHtml(c, w.discipline, ftp)).join(" + ");
        return `<li><strong>${s.repeat}× ${esc(s.name || "Bloc")} :</strong> ${sub}</li>`;
      }
      return `<li>${formatSingleStepHtml(s, w.discipline, ftp)}</li>`;
    }).join("");
    document.getElementById("sheetSteps").innerHTML = stepsHtml;

    const sheetMedia = document.getElementById("sheetMedia");
    const isLegRenfo = w.discipline === "strength" && ((w.tags || []).includes("bas-corps") || (w.name || "").includes("RENFO2"));
    if (isLegRenfo) {
      sheetMedia.classList.remove("hidden");
      sheetMedia.innerHTML = `
        <h3>Planche &amp; Vidéos des mouvements</h3>
        <a href="./assets/renfo_jambes.jpg" target="_blank" rel="noopener">
          <img src="./assets/renfo_jambes.jpg" alt="Planche des 4 exercices jambes" class="media-poster" loading="lazy" />
        </a>
        <div class="video-links">
          <a class="video-btn" href="https://www.youtube.com/watch?v=pf2rQT3LvIQ" target="_blank" rel="noopener">▶ 1. Soulevé de terre</a>
          <a class="video-btn" href="https://www.youtube.com/watch?v=e5R9EKNmAJw" target="_blank" rel="noopener">▶ 2. Goblet Squat</a>
          <a class="video-btn" href="https://www.youtube.com/watch?v=T-a6-369Rrg" target="_blank" rel="noopener">▶ 3. Fentes arrière</a>
          <a class="video-btn" href="https://www.youtube.com/watch?v=X8YvR4rrZvM" target="_blank" rel="noopener">▶ 4. Chaise au mur</a>
        </div>
      `;
    } else {
      sheetMedia.classList.add("hidden");
      sheetMedia.innerHTML = "";
    }

    document.getElementById("moveDateInput").value = w.date;
    const curStatus = w.done ? "done" : (w.skipped ? "skipped" : "todo");
    document.querySelectorAll("#statusSegmented .status-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.status === curStatus);
    });
    document.getElementById("noteInput").value = w.note;

    document.querySelectorAll(".reason-pill").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.reason === w.reason);
    });

    const restoreBtn = document.getElementById("restoreDateBtn");
    restoreBtn.classList.toggle("hidden", !w.moved);
    restoreBtn.textContent = `Remettre à la date d'origine (${formatDateFr(w.default_date)})`;

    updateMoveWarning(wid, w.date);

    const backdrop = document.getElementById("modalBackdrop");
    backdrop.classList.remove("hidden");
    backdrop.setAttribute("aria-hidden", "false");
  }

  function updateMoveWarning(wid, dateIso) {
    const warn = checkRunConflict(wid, dateIso);
    const box = document.getElementById("moveWarning");
    if (warn) {
      box.textContent = warn;
      box.classList.remove("hidden");
    } else {
      box.classList.add("hidden");
    }
  }

  function closeSheet() {
    const backdrop = document.getElementById("modalBackdrop");
    backdrop.classList.add("hidden");
    backdrop.setAttribute("aria-hidden", "true");
    activeWorkoutId = null;
  }

  function updateOverride(wid, patch) {
    const cur = state.overrides[wid] || {};
    state.overrides[wid] = { ...cur, ...patch };
    saveState();
    renderAll();
  }

  function bindEvents() {
    // Tabs
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tab = btn.dataset.tab;
        document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
        document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${tab}`));
        window.scrollTo({ top: 0, behavior: "instant" });
      });
    });

    // Discipline filters
    document.querySelectorAll(".filter-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeFilter = btn.dataset.filter;
        document.querySelectorAll(".filter-btn").forEach((b) => b.classList.toggle("active", b === btn));
        renderAll();
      });
    });

    // Modal close
    document.getElementById("closeSheetBtn").addEventListener("click", closeSheet);
    document.getElementById("modalBackdrop").addEventListener("click", (e) => {
      if (e.target.id === "modalBackdrop") closeSheet();
    });

    // Move date
    const applyDate = (newDate) => {
      if (!activeWorkoutId || !newDate) return;
      updateOverride(activeWorkoutId, { date: newDate });
      openSheet(activeWorkoutId);
    };
    document.getElementById("moveDateInput").addEventListener("change", (e) => applyDate(e.target.value));
    document.getElementById("movePrevBtn").addEventListener("click", () => {
      const cur = document.getElementById("moveDateInput").value;
      if (cur) applyDate(addDays(cur, -1));
    });
    document.getElementById("moveNextBtn").addEventListener("click", () => {
      const cur = document.getElementById("moveDateInput").value;
      if (cur) applyDate(addDays(cur, 1));
    });
    document.getElementById("restoreDateBtn").addEventListener("click", () => {
      if (!activeWorkoutId) return;
      const orig = planData.workouts.find((x) => x.id === activeWorkoutId);
      if (orig) applyDate(orig.default_date);
    });

    document.querySelectorAll(".reason-pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!activeWorkoutId) return;
        const cur = (state.overrides[activeWorkoutId] || {}).reason || "";
        const next = cur === btn.dataset.reason ? "" : btn.dataset.reason;
        updateOverride(activeWorkoutId, { reason: next });
        openSheet(activeWorkoutId);
      });
    });

    document.querySelectorAll("#statusSegmented .status-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!activeWorkoutId) return;
        const st = btn.dataset.status;
        updateOverride(activeWorkoutId, {
          done: st === "done",
          skipped: st === "skipped"
        });
        document.querySelectorAll("#statusSegmented .status-btn").forEach((b) => {
          b.classList.toggle("active", b === btn);
        });
      });
    });

    document.getElementById("noteInput").addEventListener("input", (e) => {
      if (!activeWorkoutId) return;
      updateOverride(activeWorkoutId, { note: e.target.value });
    });

    // Settings
    const toast = (msg) => {
      const el = document.getElementById("settingsToast");
      el.textContent = msg;
      setTimeout(() => { if (el.textContent === msg) el.textContent = ""; }, 3500);
    };

    document.getElementById("saveFtpBtn").addEventListener("click", () => {
      const val = parseInt(document.getElementById("ftpInput").value, 10);
      if (val >= 80 && val <= 450) {
        state.ftp_w = val;
        saveState();
        renderAll();
        toast(`FTP mise à jour à ${val} W — watts recalculés.`);
      }
    });

    document.getElementById("copyChangesBtn").addEventListener("click", async () => {
      const moved = getEffectiveWorkouts().filter((w) => w.moved || w.done || w.skipped || w.note);
      const lines = [`Suivi Triathlon M (FTP ${getFtp()} W) :`];
      if (!moved.length) {
        lines.push("Aucune modification par rapport au planning d'origine.");
      } else {
        moved.forEach((w) => {
          const parts = [`- ${w.name}`];
          if (w.moved) parts.push(`déplacée du ${w.default_date} au ${w.date}` + (w.reason ? ` (${w.reason})` : ""));
          if (w.done) parts.push("[FAIT]");
          if (w.skipped) parts.push("[NON FAIT]");
          if (w.note) parts.push(`Note : ${w.note}`);
          lines.push(parts.join(" · "));
        });
      }
      try {
        await navigator.clipboard.writeText(lines.join("\n"));
        toast("Résumé copié dans le presse-papiers !");
      } catch (_) {
        toast("Copie impossible sur ce navigateur — utilisez l'export JSON.");
      }
    });

    document.getElementById("exportJsonBtn").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify({ ftp_w: getFtp(), overrides: state.overrides }, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `tri-m-modifications-${toIsoDate(new Date())}.json`;
      a.click();
      toast("Fichier JSON téléchargé.");
    });

    document.getElementById("resetAllBtn").addEventListener("click", () => {
      if (confirm("Remettre toutes les séances à leurs dates d'origine ?")) {
        state.overrides = {};
        saveState();
        renderAll();
        toast("Planning réinitialisé.");
      }
    });
  }

  function scrollToCurrentPosition() {
    const todayIso = toIsoDate(new Date());
    const currentMondayIso = getMondayIso(todayIso);
    const isMobile = window.innerWidth < 1024;
    let target = null;

    if (isMobile) {
      const dayCols = Array.from(document.querySelectorAll(".day-col[data-date]")).filter((el) => el.offsetParent !== null);
      target = dayCols.find((el) => el.dataset.date === todayIso)
        || dayCols.find((el) => el.dataset.date > todayIso)
        || dayCols[dayCols.length - 1]
        || null;
    }

    if (!target) {
      const weeks = Array.from(document.querySelectorAll(".week-block[data-monday]"));
      target = document.querySelector('.week-block[data-current-week="1"]')
        || weeks.find((el) => el.dataset.monday >= currentMondayIso)
        || weeks[weeks.length - 1]
        || null;
    }

    if (!target) return;
    const header = document.querySelector(".app-header");
    const headerH = header ? header.getBoundingClientRect().height : 0;
    const top = target.getBoundingClientRect().top + window.scrollY - headerH - 12;
    window.scrollTo({ top: Math.max(0, top), behavior: "instant" });
  }

  async function init() {
    loadState();
    bindEvents();
    const res = await fetch("./data/plan.json?v=20261228110722", { cache: "no-store" });
    planData = await res.json();
    renderAll();
    requestAnimationFrame(() => {
      requestAnimationFrame(scrollToCurrentPosition);
    });

    if ("serviceWorker" in navigator && location.protocol === "https:") {
      let reloading = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!reloading) {
          reloading = true;
          location.reload();
        }
      });
      navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" })
        .then((reg) => reg.update())
        .catch(() => {});
    }
  }

  init();
})();

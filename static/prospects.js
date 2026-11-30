(function () {
  const SUPPORTED_NA_LEAGUES = new Set(["AHL", "OHL", "WHL", "QMJHL", "LHJMQ", "ECHL", "USHL"]);
  const _prospectCache = new Map();

  function esc(v) {
    return typeof escapeHtml === "function"
      ? escapeHtml(v)
      : String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function pluralYearsRu(n) {
    const mod100 = n % 100;
    const mod10 = n % 10;
    if (mod100 >= 11 && mod100 <= 14) return `${n} лет`;
    if (mod10 === 1) return `${n} год`;
    if (mod10 >= 2 && mod10 <= 4) return `${n} года`;
    return `${n} лет`;
  }

  function calcAgeYears(birthDateStr) {
    if (!birthDateStr || typeof birthDateStr !== "string") return null;
    const m = birthDateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return null;
    const by = Number(m[1]), bm = Number(m[2]), bd = Number(m[3]);
    const now = new Date();
    let age = now.getFullYear() - by;
    const curM = now.getMonth() + 1;
    const curD = now.getDate();
    if (curM < bm || (curM === bm && curD < bd)) {
      age -= 1;
    }
    return age >= 0 && age < 100 ? age : null;
  }

  function formatBirthWithAge(birthDateStr) {
    if (!birthDateStr) return "—";
    const age = calcAgeYears(birthDateStr);
    return age !== null ? `${birthDateStr} (${pluralYearsRu(age)})` : birthDateStr;
  }

  function detectNorthAmericanLeague(player) {
    if (!player || typeof player !== "object") return null;
    const totals = Array.isArray(player.seasonTotals) ? player.seasonTotals : [];
    if (!totals.length) return null;

    const regular = totals.filter(s => s && (s.gameTypeId === 2 || s.gameTypeCode === 2 || !s.gameTypeId));
    const sorted = [...(regular.length ? regular : totals)].sort((a, b) => Number(b.season || 0) - Number(a.season || 0));

    // Смотрим последний/текущий сезон игрока (исключая саму NHL и сборные)
    const latestSeasonNum = Number(sorted[0]?.season || 0);
    const recentRows = sorted.filter(s => Number(s.season || 0) >= latestSeasonNum - 10001);

    for (const row of recentRows) {
      const lg = String(row.leagueAbbrev || row.leagueName || "").trim().toUpperCase();
      if (SUPPORTED_NA_LEAGUES.has(lg)) {
        const tName = typeof row.teamName === "object" ? (row.teamName?.default || "") : (row.teamName || "");
        return {
          league: lg,
          teamName: tName,
          season: String(row.season || ""),
        };
      }
    }
    return null;
  }

  async function fetchProspectData(player) {
    if (!player) return null;
    const first = typeof nameStr === "function" ? nameStr(player.firstName) : (player.firstName?.default || player.firstName || "");
    const last = typeof nameStr === "function" ? nameStr(player.lastName) : (player.lastName?.default || player.lastName || "");
    const fullName = `${first} ${last}`.trim() || player.fullName || player.name || "";
    if (!fullName) return null;

    const naInfo = detectNorthAmericanLeague(player);
    if (!naInfo) return null;

    const birth = player.birthDate || "";
    const cacheKey = `${fullName.toLowerCase()}|${naInfo.league}|${naInfo.teamName.toLowerCase()}|${birth}`;
    if (_prospectCache.has(cacheKey)) {
      return _prospectCache.get(cacheKey);
    }

    try {
      const qs = new URLSearchParams({
        name: fullName,
        league: naInfo.league,
        team: naInfo.teamName,
        birth,
      });
      const res = await fetch(`${API_BASE}/api/na/prospect?${qs}`);
      if (!res.ok) return null;
      const data = await res.json();
      if (data && data.found) {
        _prospectCache.set(cacheKey, data);
        return data;
      }
    } catch (_) {}
    return null;
  }

  function renderProspectGameLog(naData, position) {
    const games = Array.isArray(naData?.gameLog) ? naData.gameLog : [];
    if (!games.length) return "";

    const rows = games.slice(0, 10);
    const isGoalie = position === "G";
    const isAhl = naData.league === "AHL";
    let sumG = 0, sumA = 0, sumPts = 0, sumPm = 0, sumSog = 0, sumPim = 0;
    let sumSa = 0, sumSv = 0, sumGa = 0;

    let html = `
      <div class="table-scroll">
        <table class="stat-table">
          <thead>
            <tr>
              <th>Дата</th>
              <th>Соперник</th>
              ${isGoalie
                ? "<th>Бр</th><th>ОБ</th><th>ПШ</th><th>%ОБ</th>"
                : "<th>Г</th><th>П</th><th>О</th><th>+/-</th><th>Б</th><th>Штр</th>"}
            </tr>
          </thead>
          <tbody>
    `;

    rows.forEach(g => {
      const dStr = g.gameDate
        ? new Date(g.gameDate).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" })
        : "—";
      const clickAttr = (isAhl && g.gameId) ? `class="clickable-row" data-ahl-game-id="${esc(g.gameId)}"` : "";

      if (isGoalie) {
        const sa = Number(g.shotsAgainst || 0);
        const sv = Number(g.saves || 0);
        const ga = Number(g.goalsAgainst || 0);
        sumSa += sa; sumSv += sv; sumGa += ga;
        html += `
          <tr ${clickAttr}>
            <td class="num">${esc(dStr)}</td>
            <td>${esc(g.opponent || "—")}</td>
            <td class="num">${sa}</td>
            <td class="num" style="color:#fff;font-weight:700;">${sv}</td>
            <td class="num">${ga}</td>
            <td class="num">${g.savePctg != null ? Number(g.savePctg).toFixed(3) : "—"}</td>
          </tr>
        `;
      } else {
        const gl = Number(g.goals || 0);
        const as = Number(g.assists || 0);
        const pt = Number(g.points ?? (gl + as));
        const pm = Number(g.plusMinus || 0);
        const sg = Number(g.shots || 0);
        const pmMin = Number(g.pim || 0);
        sumG += gl; sumA += as; sumPts += pt; sumPm += pm; sumSog += sg; sumPim += pmMin;
        html += `
          <tr ${clickAttr}>
            <td class="num">${esc(dStr)}</td>
            <td>${esc(g.opponent || "—")}</td>
            <td class="num">${gl}</td>
            <td class="num">${as}</td>
            <td class="num" style="color:#fff;font-weight:700;">${pt}</td>
            <td class="num">${pm > 0 ? `+${pm}` : pm}</td>
            <td class="num">${sg}</td>
            <td class="num">${pmMin}</td>
          </tr>
        `;
      }
    });

    if (isGoalie) {
      const totSv = sumSa > 0 ? (sumSv / sumSa).toFixed(3) : "—";
      html += `
        <tr style="background:var(--surface-2);font-weight:700;">
          <td colspan="2" style="color:#fff;">Итого (${rows.length} и)</td>
          <td class="num" style="color:#fff;">${sumSa}</td>
          <td class="num" style="color:#2ecc71;">${sumSv}</td>
          <td class="num" style="color:#fff;">${sumGa}</td>
          <td class="num" style="color:#2ecc71;">${totSv}</td>
        </tr>
      `;
    } else {
      html += `
        <tr style="background:var(--surface-2);font-weight:700;">
          <td colspan="2" style="color:#fff;">Итого (${rows.length} и)</td>
          <td class="num" style="color:#2ecc71;">${sumG}</td>
          <td class="num" style="color:#3a86ff;">${sumA}</td>
          <td class="num" style="color:#fff;">${sumPts}</td>
          <td class="num" style="color:${sumPm >= 0 ? "#2ecc71" : "#ff4d4d"};">${sumPm > 0 ? `+${sumPm}` : sumPm}</td>
          <td class="num" style="color:#fff;">${sumSog}</td>
          <td class="num" style="color:var(--silver-dim);">${sumPim}</td>
        </tr>
      `;
    }

    html += "</tbody></table></div>";
    return html;
  }

  function formatLastGameLine(player, nhlGameLog, naData) {
    const pos = player?.positionCode || player?.position || "";
    const isGoalie = pos === "G";

    const nhlLast = Array.isArray(nhlGameLog) && nhlGameLog.length ? nhlGameLog[0] : null;
    const naLast = Array.isArray(naData?.gameLog) && naData.gameLog.length ? naData.gameLog[0] : null;

    let useNa = false;
    if (naLast && !nhlLast) useNa = true;
    else if (naLast && nhlLast && (naLast.gameDate || "") > (nhlLast.gameDate || "")) useNa = true;

    const chosen = useNa ? naLast : nhlLast;
    if (!chosen) return "";

    const dStr = chosen.gameDate
      ? new Date(chosen.gameDate).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" })
      : "";
    const prefix = useNa ? `${naData.league} · ${dStr}` : dStr;

    if (isGoalie) {
      const sa = Number(chosen.shotsAgainst || 0);
      const sv = chosen.saves != null ? Number(chosen.saves) : Math.max(0, sa - Number(chosen.goalsAgainst || 0));
      const pct = chosen.savePctg != null ? Number(chosen.savePctg).toFixed(3) : (sa > 0 ? (sv / sa).toFixed(3) : "—");
      return `${prefix}: ${sv}/${sa} (${pct})`;
    }

    const g = Number(chosen.goals || 0);
    const a = Number(chosen.assists || 0);
    const pts = Number(chosen.points ?? (g + a));
    const pim = Number(chosen.pim || 0);
    return `${prefix}: <span style="color:#2ecc71;">${g}+${a}=${pts}</span>, <span style="color:var(--silver-dim);">${pim} штр</span>`;
  }

  window.Prospects = {
    formatBirthWithAge,
    detectNorthAmericanLeague,
    fetchProspectData,
    renderProspectGameLog,
    formatLastGameLine,
  };
})();

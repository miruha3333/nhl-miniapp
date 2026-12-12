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

  function parseBirthParts(birthDateStr) {
    if (!birthDateStr || typeof birthDateStr !== "string") return null;
    const clean = birthDateStr.trim();
    const iso = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) {
      return { y: Number(iso[1]), m: Number(iso[2]), d: Number(iso[3]) };
    }
    const parsed = new Date(clean);
    if (!Number.isNaN(parsed.getTime())) {
      return { y: parsed.getFullYear(), m: parsed.getMonth() + 1, d: parsed.getDate() };
    }
    return null;
  }

  function calcAgeYears(birthDateStr) {
    const parts = parseBirthParts(birthDateStr);
    if (!parts) return null;
    const now = new Date();
    let age = now.getFullYear() - parts.y;
    const curM = now.getMonth() + 1;
    const curD = now.getDate();
    if (curM < parts.m || (curM === parts.m && curD < parts.d)) {
      age -= 1;
    }
    return age >= 0 && age < 100 ? age : null;
  }

  function formatBirthWithAge(birthDateStr) {
    if (!birthDateStr) return "—";
    const parts = parseBirthParts(birthDateStr);
    const age = calcAgeYears(birthDateStr);
    if (!parts || age === null) return String(birthDateStr);
    const dd = String(parts.d).padStart(2, "0");
    const mm = String(parts.m).padStart(2, "0");
    return `${dd}.${mm}.${parts.y} (${pluralYearsRu(age)})`;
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

  function formatLastGameBadge(player, nhlGameLog, naData) {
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

    if (isGoalie) {
      const sa = Number(chosen.shotsAgainst || 0);
      const sv = chosen.saves != null ? Number(chosen.saves) : Math.max(0, sa - Number(chosen.goalsAgainst || 0));
      const pct = chosen.savePctg != null ? Number(chosen.savePctg).toFixed(3) : (sa > 0 ? (sv / sa).toFixed(3) : "—");
      return `<span style="color:#2ecc71;font-weight:700;">${dStr}</span>: ${sv}/${sa} (${pct})`;
    }

    const g = Number(chosen.goals || 0);
    const a = Number(chosen.assists || 0);
    const pts = Number(chosen.points ?? (g + a));
    const sog = chosen.shots != null ? ` (${chosen.shots} бр)` : "";
    return `<span style="color:#3a86ff;font-weight:700;">${dStr}</span>: <span style="color:#2ecc71;font-weight:700;">${g}+${a}=${pts}</span>${sog}`;
  }

  let naTeamData = null;
  let naTeamSortKey = "points";
  let naTeamSortAsc = false;

  function formatNaPos(pos) {
    const s = String(pos || "").trim().toUpperCase();
    const map = { "1": "D", "2": "C", "3": "LW", "4": "RW", "5": "G", "L": "LW", "R": "RW" };
    return map[s] || s;
  }

  function renderNaTeamRoster() {
    const container = document.getElementById("na-team-container");
    if (!container || !naTeamData) return;

    const skaters = [...(naTeamData.skaters || [])].sort((a, b) => {
      const va = Number(a[naTeamSortKey] ?? 0);
      const vb = Number(b[naTeamSortKey] ?? 0);
      return naTeamSortAsc ? va - vb : vb - va;
    });
    const goalies = [...(naTeamData.goalies || [])].sort((a, b) => (b.gamesPlayed || 0) - (a.gamesPlayed || 0));

    if (!skaters.length && !goalies.length) {
      container.innerHTML = '<div class="empty">Нет данных состава за этот сезон</div>';
      return;
    }

    const arrow = (col) => naTeamSortKey === col ? `<span class="sort-arrow">${naTeamSortAsc ? "▲" : "▼"}</span>` : "";

    let html = `
      <div class="section-title">Полевые игроки (${esc(naTeamData.league)})</div>
      <div class="table-scroll"><table class="stat-table">
        <thead>
          <tr>
            <th>Игрок</th>
            <th class="sortable" data-na-tsort="gamesPlayed">И${arrow("gamesPlayed")}</th>
            <th class="sortable" data-na-tsort="goals">Г${arrow("goals")}</th>
            <th class="sortable" data-na-tsort="assists">П${arrow("assists")}</th>
            <th class="sortable" data-na-tsort="points">О${arrow("points")}</th>
            <th class="sortable" data-na-tsort="plusMinus">+/-${arrow("plusMinus")}</th>
            <th class="sortable" data-na-tsort="penaltyMinutes">Штр${arrow("penaltyMinutes")}</th>
          </tr>
        </thead>
        <tbody>
          ${skaters.map(p => {
            const numHtml = p.sweaterNumber != null
              ? `<span style="color:var(--silver-dim);font-family:'Roboto Mono',monospace;font-size:10px;display:inline-block;min-width:24px;">#${esc(p.sweaterNumber)}</span>`
              : "";
            const pos = formatNaPos(p.position);
            const posHtml = pos ? ` <span style="color:var(--silver-dim);font-size:10px;font-weight:400;">${esc(pos)}</span>` : "";
            const rowAttr = p.id
              ? `data-ht-player-id="${esc(p.id)}" data-ht-league="${esc(naTeamData.league)}"`
              : `data-find-player="${esc(p.name)}" data-team="${esc(naTeamData.team?.name || "")}" data-pos="${esc(pos)}"`;
            return `
              <tr class="clickable-row" ${rowAttr}>
                <td>${numHtml}${esc(p.name)}${posHtml}</td>
                <td class="num">${p.gamesPlayed}</td>
                <td class="num">${p.goals}</td>
                <td class="num">${p.assists}</td>
                <td class="num" style="color:#fff;font-weight:700;">${p.points}</td>
                <td class="num">${p.plusMinus}</td>
                <td class="num">${p.penaltyMinutes}</td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table></div>
    `;

    if (goalies.length) {
      html += `
        <div class="section-title" style="margin-top:16px;">Вратари</div>
        <div class="table-scroll"><table class="stat-table">
          <thead><tr><th>Вратарь</th><th>И</th><th>В</th><th>П</th><th>%ОБ</th><th>ГКИ</th></tr></thead>
          <tbody>
            ${goalies.map(g => {
              const numHtml = g.sweaterNumber != null ? `<span style="color:var(--silver-dim);font-family:'Roboto Mono',monospace;font-size:10px;display:inline-block;min-width:24px;">#${esc(g.sweaterNumber)}</span>` : "";
              const gAttr = g.id
                ? `data-ht-player-id="${esc(g.id)}" data-ht-league="${esc(naTeamData.league)}"`
                : `data-find-player="${esc(g.name)}" data-team="${esc(naTeamData.team?.name || "")}" data-pos="G"`;
              return `
                <tr class="clickable-row" ${gAttr}>
                  <td>${numHtml}${esc(g.name)} <span style="color:var(--silver-dim);font-size:10px;font-weight:400;">G</span></td>
                  <td class="num">${g.gamesPlayed}</td>
                  <td class="num">${g.wins}</td>
                  <td class="num">${g.losses}</td>
                  <td class="num" style="color:#fff;font-weight:700;">${Number(g.savePctg || 0).toFixed(3)}</td>
                  <td class="num">${Number(g.gaa || 0).toFixed(2)}</td>
                </tr>
              `;
            }).join("")}
          </tbody>
        </table></div>
      `;
    }

    container.innerHTML = html;
    container.querySelectorAll("th[data-na-tsort]").forEach(th => {
      th.onclick = () => {
        const col = th.dataset.naTsort;
        naTeamSortAsc = naTeamSortKey === col ? !naTeamSortAsc : false;
        naTeamSortKey = col;
        renderNaTeamRoster();
      };
    });
  }

  function renderNaTeamSchedule() {
    const container = document.getElementById("na-team-container");
    if (!container || !naTeamData) return;
    const games = Array.isArray(naTeamData.schedule) ? naTeamData.schedule : [];
    if (!games.length) {
      container.innerHTML = '<div class="empty">Матчи не найдены</div>';
      return;
    }

    const abbr = naTeamData.team?.abbrev || "";
    container.innerHTML = `<div class="section-title">Матчи сезона</div><div class="card" style="padding:0;">` +
      games.map(g => {
        const dStr = g.date ? new Date(g.date).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" }) : "";
        const fin = g.isFinal || (g.awayScore != null && g.homeScore != null);
        return `
          <div class="h2h-game-row">
            <div style="font-family:'Roboto Mono',monospace;font-size:10px;color:var(--silver-dim);width:66px;">${esc(dStr)}</div>
            <div class="h2h-team-cell left" style="${g.awayAbbrev === abbr ? "color:#fff;font-weight:700;" : ""}">${esc(g.awayAbbrev || "AWAY")}</div>
            <div class="h2h-center-cell"><span class="h2h-score-val">${fin ? `${g.awayScore} : ${g.homeScore}` : "vs"}</span></div>
            <div class="h2h-team-cell right" style="${g.homeAbbrev === abbr ? "color:#fff;font-weight:700;" : ""}">${esc(g.homeAbbrev || "HOME")}</div>
          </div>
        `;
      }).join("") + `</div>`;
  }

  async function openNaTeamDetail(teamName, leagueUpper, seasonId = "") {
    if (typeof openDetail === "function") {
      openDetail({ type: "na-team", fn: () => openNaTeamDetail(teamName, leagueUpper, seasonId) });
    }
    const body = document.getElementById("detail-body");

    try {
      const qs = new URLSearchParams({ team: teamName, league: leagueUpper });
      if (seasonId) qs.set("season", seasonId);

      const res = await fetch(`${API_BASE}/api/na/team?${qs}`);
      const data = await res.json();
      if (data?.error) {
        if (body) body.innerHTML = `<div class="empty">${esc(data.error)}</div>`;
        return;
      }

      naTeamData = data;
      naTeamSortKey = "points";
      naTeamSortAsc = false;
      const t = data.team || {};
      const seasonLabel = /^\d{8}$/.test(seasonId) ? `Сезон ${seasonId.slice(0, 4)}-${seasonId.slice(6, 8)}` : "";
      const sub = [t.abbrev, leagueUpper, seasonLabel].filter(Boolean).join(" · ");

      if (body) {
        body.innerHTML = `
          <div class="detail-head">
            <img class="team-logo" src="${esc(t.logo || "")}" alt="" onerror="this.style.visibility='hidden'">
            <div>
              <div class="title">${esc(t.name || teamName)}</div>
              ${sub ? `<div class="subtitle">${esc(sub)}</div>` : ""}
            </div>
          </div>
          <div class="cat-row" style="margin-top:12px;">
            <button id="na-btn-roster" class="active">Состав</button>
            <button id="na-btn-sched">Расписание</button>
          </div>
          <div id="na-team-container"></div>
        `;
      }

      if (typeof safeOn === "function") {
        safeOn("na-btn-roster", "click", () => {
          document.getElementById("na-btn-roster")?.classList.add("active");
          document.getElementById("na-btn-sched")?.classList.remove("active");
          renderNaTeamRoster();
        });
        safeOn("na-btn-sched", "click", () => {
          document.getElementById("na-btn-sched")?.classList.add("active");
          document.getElementById("na-btn-roster")?.classList.remove("active");
          renderNaTeamSchedule();
        });
      }

      renderNaTeamRoster();
    } catch (_) {
      if (body) body.innerHTML = `<div class="empty">Не удалось загрузить данные клуба ${esc(teamName)}</div>`;
    }
  }

  window.Prospects = {
    formatBirthWithAge,
    detectNorthAmericanLeague,
    fetchProspectData,
    renderProspectGameLog,
    formatLastGameBadge,
    openNaTeamDetail,
    SUPPORTED_NA_LEAGUES,
  };
})();

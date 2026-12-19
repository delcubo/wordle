import { useEffect, useId, useState } from "react";
import WinterDecor from "../components/WinterDecor.jsx";
import { useParams, Link } from "react-router-dom";
import { fetchTheme, themeVars } from "../theme.js";
import PlayerResults from "./PlayerResults.jsx";
import "./myTournaments.css";

const STATUS_LABEL = { draft: "не начался", active: "идёт", tiebreak: "тай-брейк", playoff: "плей-офф", finished: "завершён" };
const RESULTS_LABEL = { standard: "Таблица" };

export default function MyTournaments() {
  const { token } = useParams();
  const [tournaments, setTournaments] = useState(null);
  const [error, setError] = useState("");
  const [theme, setTheme] = useState("dark");
  const [hallAvailable, setHallAvailable] = useState(false);
  const [stats, setStats] = useState(null);
  const [statsExpanded, setStatsExpanded] = useState(false);
  const [resultsTournament, setResultsTournament] = useState(null);
  const statsContentId = useId();

  useEffect(() => {
    setStatsExpanded(false);
    setResultsTournament(null);
    // личная статистика по всем розыгрышам; блок скрыт, если админ его выключил или игр ещё нет
    fetch(`/api/game/stats?token=${encodeURIComponent(token)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setStats(d && d.enabled && d.games > 0 ? d : null))
      .catch(() => setStats(null));
  }, [token]);

  useEffect(() => {
    // ссылка на зал славы показывается, только когда он открыт для этого игрока
    fetch(`/api/game/hall/status?token=${encodeURIComponent(token)}`)
      .then((r) => (r.ok ? r.json() : { available: false }))
      .then((d) => setHallAvailable(!!d.available))
      .catch(() => setHallAvailable(false));
  }, [token]);

  useEffect(() => {
    fetch(`/api/game/my-tournaments?token=${encodeURIComponent(token)}`)
      .then((r) => {
        if (!r.ok) throw new Error("Ссылка недействительна");
        return r.json();
      })
      .then(setTournaments)
      .catch((e) => setError(e.message));
  }, [token]);

  useEffect(() => {
    fetchTheme().then(setTheme);
  }, []);

  return (
    <div className={theme === "winter" ? "winter-page" : undefined}
      style={{ ...pageStyle, ...themeVars(theme), ...(theme === "winter" && { background: undefined, paddingTop: 54 }) }}>
      {theme === "winter" && <WinterDecor />}
      <h2>Мои игры</h2>
      {error && <div style={{ color: "var(--error)" }}>{error}</div>}
      {tournaments && tournaments.length === 0 && <div style={{ opacity: 0.7 }}>Вы пока не подключены ни к одному розыгрышу.</div>}
      <div className="my-games-content" style={theme === "light" ? cardsLight : theme === "winter" ? cardsWinter : cardsDark}>
        <div className="my-games-list">
          {tournaments?.map((t) => (
            <div className="my-games-card" data-has-results={t.player_results_enabled || undefined} key={t.tournament_id}>
              <Link className="my-games-link" to={`/play/${token}/${t.tournament_id}`}>
                <div className="my-games-heading">
                  <span className="my-games-title" title={t.title}>{t.title}</span>
                  {t.bonus_available && (
                    <span className="my-games-bonus" title="Открыто бонусное слово — его можно сыграть только сегодня">
                      🎁 бонус
                    </span>
                  )}
                </div>
                <div className="my-games-meta">
                  <span>{STATUS_LABEL[t.status] || t.status} · ваш позывной:</span>
                  <span className="my-games-callsign" title={t.callsign}>{t.callsign}</span>
                </div>
              </Link>
              {t.player_results_enabled && (
                <button
                  type="button" className="my-games-results-action" aria-haspopup="dialog"
                  aria-label={`${RESULTS_LABEL[t.type] ?? "Результаты"}: ${t.title}`} onClick={() => setResultsTournament(t)}
                >
                  {RESULTS_LABEL[t.type] ?? "Результаты"}
                </button>
              )}
            </div>
          ))}
        </div>
        {(stats || hallAvailable) && tournaments?.length > 0 && (
          <div style={{ borderTop: "1px solid var(--border)", margin: "18px 0" }} />
        )}
        {stats && (
          <div style={statsStyle}>
            <button
              type="button"
              aria-expanded={statsExpanded}
              aria-controls={statsContentId}
              onClick={() => setStatsExpanded((expanded) => !expanded)}
              style={statsToggleStyle}
            >
              Моя статистика
              <span aria-hidden="true" style={{
                width: 7,
                height: 7,
                border: "solid currentColor",
                borderWidth: "0 2px 2px 0",
                transform: statsExpanded ? "rotate(225deg)" : "rotate(45deg)",
              }} />
            </button>
            <div id={statsContentId} hidden={!statsExpanded} style={{ padding: "0 14px 12px" }}>
              <div style={{ fontSize: 12, opacity: 0.6, marginBottom: 6 }}>По всем розыгрышам</div>
              <StatRow label="Успешных игр" value={stats.success_percent != null ? `${stats.success_percent}%` : "—"} theme={theme} />
              <StatRow label="В среднем попыток" value={stats.avg_attempts != null ? String(stats.avg_attempts) : "—"} theme={theme} />
              <StatRow label="Всего отгадано слов" value={String(stats.solved)} theme={theme} />
            </div>
          </div>
        )}
        {hallAvailable && (
          <Link to={`/play/${token}/hall`} style={{ ...hallStyle, marginTop: stats ? 10 : 0 }}>
            <img src="/hall-emblem.webp" alt="" style={{ ...emblemStyle, boxShadow: `0 0 0 1.5px ${theme === "light" ? "#c9a24c" : "#a98a3f"}` }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 15, color: "var(--fg)" }}>Зал славы</div>
              <div style={{ fontSize: 12, marginTop: 2, color: theme === "light" ? "#5f6b5b" : "#8f9c8f" }}>Хроника чемпионов</div>
            </div>
            <span style={{ fontSize: 20, color: "#6f8a63" }}>›</span>
          </Link>
        )}
      </div>
      {resultsTournament && (
        <PlayerResults token={token} tournament={resultsTournament} onClose={() => setResultsTournament(null)} />
      )}
    </div>
  );
}

function StatRow({ label, value, theme }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", padding: "5px 0", fontSize: 14 }}>
      <span>{label}</span>
      <span style={{ fontWeight: 600, fontSize: 16, color: theme === "light" ? "#9a7b00" : theme === "winter" ? "#ffda89" : "#f2d249" }}>{value}</span>
    </div>
  );
}

const statsStyle = {
  borderRadius: 8,
  border: "1px solid var(--border)",
  background: "var(--bg-secondary)",
  color: "var(--fg)",
  boxSizing: "border-box",
};

const statsToggleStyle = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  width: "100%",
  minHeight: 44,
  padding: "0 16px 0 14px",
  border: 0,
  borderRadius: 8,
  background: "transparent",
  color: "inherit",
  font: "inherit",
  fontWeight: 600,
  fontSize: 15,
  cursor: "pointer",
};

const pageStyle = {
  minHeight: "100vh",
  background: "var(--bg)",
  color: "var(--fg)",
  fontFamily: "system-ui, sans-serif",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  paddingTop: 24,
  gap: 16,
};

// Зал славы — спокойный баннер: выше карточек розыгрышей, с эмблемой, приглушённые
// зелёные тона вместо ярких цветов самой страницы зала.
const hallStyle = {
  display: "flex",
  alignItems: "center",
  gap: 12,
  minHeight: 64,
  padding: "12px 14px",
  borderRadius: 10,
  textDecoration: "none",
  boxSizing: "border-box",
  border: "1px solid var(--hall-border)",
  background: "var(--hall-surface)",
};
const cardsLight = {
  "--hall-border": "#bccdb3", "--hall-surface": "#eef3ea",
  "--results-border": "#d1d5db", "--results-surface": "#e8e8e8", "--results-text": "#404040",
};
const cardsWinter = {
  "--hall-border": "#3d5a50", "--hall-surface": "#1d3331",
  "--results-border": "#455461", "--results-surface": "#2e3b46", "--results-text": "#ffe2a1",
};
const cardsDark = {
  "--hall-border": "#3d4f3f", "--hall-surface": "#192119",
  "--results-border": "#3d4f3f", "--results-surface": "#192119", "--results-text": "#b9d1ab",
};
const emblemStyle = { width: 42, height: 42, borderRadius: "50%", objectFit: "cover", flex: "none", background: "#0b0f0c" };

import { Fragment, useEffect, useRef, useState } from "react";
import { api, useModes, useIsMobile, panelStyle, ghostButtonStyle } from "./adminShared.jsx";
import WordActions from "./WordActions.jsx";
import AttemptCheckDialog from "./AttemptCheck.jsx";

const REFRESH_MS = 60000;
const RESULTS_SHOWN = 12;
const TONE_COLOR = { good: "#2f4d2c", fail: "#5a2a2a", playing: "#4d4326", skip: "#3a3a3c" };
const SORTS = { rank: "по результату", time: "по времени", duration: "по длительности", name: "по позывному" };
const touch = (isMobile) => (isMobile ? { minHeight: 40 } : {});

function formatClock(date) {
  return date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}

// Длительность игры (от первой попытки до конца): «2:35», от часа — «1 ч 05 м».
function formatDuration(seconds) {
  if (seconds == null) return "";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h} ч ${String(m).padStart(2, "0")} м`;
  return `${m}:${String(seconds % 60).padStart(2, "0")}`;
}

function Chip({ children, color = "#3a3a3c", title }) {
  return (
    <span title={title} style={{ fontSize: 12, padding: "2px 8px", borderRadius: 4, background: color, whiteSpace: "nowrap" }}>
      {children}
    </span>
  );
}

// Слово на завтра: те же действия над словом, что и на странице розыгрыша (WordActions), но прямо с карточки.
function NextWord({ word, onChange, onOpenWords, isMobile }) {
  const post = (path, body) => api(path, { method: "POST", ...(body ? { body: JSON.stringify(body) } : {}) });
  const confirmed = word.status === "confirmed";
  return (
    <div style={{ marginTop: 10, paddingTop: 10, borderTop: "1px solid #2a2a2c" }}>
      <div style={{ fontSize: 12, opacity: 0.7, marginBottom: 4 }}>
        Слово на день {word.day_number} ({word.calendar_date.split("-").reverse().slice(0, 2).join(".")})
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 8 }}>
        <span style={{ fontSize: 22, fontWeight: 700, textTransform: "uppercase", letterSpacing: 2 }}>{word.word}</span>
        <Chip color={confirmed ? "#538d4e" : "#b59f3b"}>{confirmed ? "подтверждено" : "предложено системой"}</Chip>
      </div>
      <WordActions
        word={word.word}
        onConfirm={confirmed ? undefined : async () => onChange(await post(`/api/admin/words/${word.id}/confirm`, { override_word: null }))}
        onReroll={async () => onChange(await post(`/api/admin/words/${word.id}/reroll`))}
        onReplace={async (text) => onChange(await post(`/api/admin/words/${word.id}/confirm`, { override_word: text }))}
      >
        <button onClick={onOpenWords} style={{ ...ghostButtonStyle, ...touch(isMobile), opacity: 0.7 }}>Все слова →</button>
      </WordActions>
    </div>
  );
}

function ProgressBar({ done, inProgress, total }) {
  const pct = (n) => (total > 0 ? `${(n / total) * 100}%` : "0%");
  return (
    <div style={{ height: 8, borderRadius: 4, background: "#2a2a2c", overflow: "hidden", display: "flex" }}>
      <div style={{ width: pct(done), background: "#538d4e" }} />
      <div style={{ width: pct(inProgress), background: "#b59f3b" }} />
    </div>
  );
}

// Сводка вместо списка имён: сколько игроков с каким результатом (в марафоне — ещё и лучшие по очкам).
function Distribution({ summary }) {
  return (
    <div style={{ marginTop: 8 }}>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {summary.buckets.map((b) => (
          <Chip key={b.label} color={TONE_COLOR[b.tone]}>{b.label} · <b>{b.count}</b></Chip>
        ))}
      </div>
      {summary.top.length > 0 && (
        <div style={{ fontSize: 12, opacity: 0.8, marginTop: 6, overflowWrap: "anywhere" }}>
          Лучшие: {summary.top.map((t) => `${t.callsign} (${t.text.replace("все слова · ", "")})`).join(", ")}
        </div>
      )}
    </div>
  );
}

const guessClock = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit", second: "2-digit",
});

const LETTER_COLORS = { correct: "#7dc778", present: "#f3ce51", absent: "#fff" };

function GuessHistory({ history }) {
  if (!history?.length) {
    return <div style={{ padding: "6px 12px 12px", opacity: 0.7 }}>Попытки не сохранены.</div>;
  }
  const cell = { padding: "4px 0", borderTop: "1px solid #39393c" };
  return (
    <div style={{ background: "#262628", border: "1px solid #414145", borderRadius: 8, padding: "6px 12px", margin: "2px 0 10px" }}>
      <table aria-label="История попыток" style={{ width: "100%", borderCollapse: "collapse", textAlign: "left", fontSize: 13 }}>
        <thead style={{ color: "#b2b2b7", fontSize: 12 }}>
          <tr><th>Попытка</th><th>Слово</th><th style={{ textAlign: "right" }}>Время (МСК)</th></tr>
        </thead>
        <tbody>
          {history.map((g, index) => (
            <Fragment key={index}>
              {g.label && g.number === 1 && <tr><th colSpan={3} style={{ ...cell, color: "#bbb" }}>{g.label}</th></tr>}
              <tr>
                <td style={cell}>{g.number}</td>
                <td style={{ ...cell, textTransform: "uppercase", fontWeight: 600, letterSpacing: "0.04em" }}>
                  {Array.from(g.word).map((letter, i) => (
                    <span key={i} style={{ color: LETTER_COLORS[g.letters?.[i]] ?? (g.correct ? LETTER_COLORS.correct : "#fff") }}>{letter}</span>
                  ))}
                </td>
                <td style={{ ...cell, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                  {g.at ? guessClock.format(new Date(g.at)) : "—"}
                </td>
              </tr>
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Полный список результатов: поиск по позывному и сортировка; на телефоне — на весь экран.
function ResultsDialog({ title, results: daily, bonus, startOnBonus, onClose, isMobile }) {
  const [selectedBonus, setSelectedBonus] = useState(startOnBonus);
  const showingBonus = Boolean(bonus && selectedBonus);
  const results = showingBonus ? bonus.results : daily;
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("rank");
  const [checking, setChecking] = useState(null);   // {entryId, wordId} — открыто окно «Проверка»
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && !checking) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, checking]);

  const hasDuration = results.some((r) => r.duration != null);
  const sorts = Object.entries(SORTS).filter(([k]) => k !== "duration" || hasDuration || bonus);
  const q = query.trim().toLowerCase();
  const rows = results.filter((r) => !q || r.callsign.toLowerCase().includes(q));
  if (sort === "time") rows.sort((a, b) => (b.at || "").localeCompare(a.at || "") || a.callsign.localeCompare(b.callsign));
  if (sort === "duration") rows.sort((a, b) => (a.duration ?? Infinity) - (b.duration ?? Infinity) || a.callsign.localeCompare(b.callsign, "ru"));
  if (sort === "name") rows.sort((a, b) => a.callsign.localeCompare(b.callsign, "ru"));
  const clock = (r) => (r.at ? `${r.done ? "" : "с "}${formatClock(new Date(r.at))}` : "");
  const colHead = { opacity: 0.5, fontSize: 11 };

  return (
    <div
      onClick={onClose}
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 50, display: "flex", alignItems: isMobile ? "stretch" : "center", justifyContent: "center" }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          ...panelStyle, display: "flex", flexDirection: "column", boxSizing: "border-box",
          width: isMobile ? "100%" : 560, maxHeight: isMobile ? "100%" : "80vh", borderRadius: isMobile ? 0 : undefined,
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: 10 }}>
          <div style={{ fontWeight: 700, overflowWrap: "anywhere" }}>{title} · {results.length}</div>
          <button onClick={onClose} style={{ ...ghostButtonStyle, ...touch(isMobile) }}>Закрыть</button>
        </div>
        {bonus && (
          <div role="group" aria-label="Выбор слова" style={{ display: "flex", padding: 3, gap: 4, marginBottom: 10, background: "#131315", border: "1px solid #38383c", borderRadius: 9 }}>
            {[false, true].map(isBonus => {
              const active = showingBonus === isBonus;
              return (
                <button key={String(isBonus)} aria-pressed={active} onClick={() => setSelectedBonus(isBonus)}
                  style={{ ...ghostButtonStyle, ...touch(isMobile), flex: 1, padding: "7px 3px", fontSize: 13,
                    fontWeight: active ? 600 : 400, color: active ? (isBonus ? "#ffdb91" : "#fff") : "#aaa",
                    border: "1px solid " + (active && isBonus ? "#7c6334" : "transparent"),
                    background: active ? (isBonus ? "#3f3522" : "#363639") : "transparent" }}>
                  {isBonus ? `🎁 Бонус №${bonus.bonus} (${bonus.results.length})` : `Слово дня (${daily.length})`}
                </button>
              );
            })}
          </div>
        )}
        {showingBonus && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", marginBottom: 12, fontSize: 13, color: "#ccc" }}>
            <span>Доступ получили <b>{bonus.unlocked}</b></span>
            <span>Угадали <b style={{ color: "#7dc778" }}>{bonus.solved}</b></span>
            <span>Не угадали <b style={{ color: "#f37c78" }}>{bonus.done - bonus.solved}</b></span>
            <span>Играют <b style={{ color: "#e2bb4d" }}>{bonus.in_progress}</b></span>
            <span>Не начали <b>{bonus.unlocked - results.length}</b></span>
          </div>
        )}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
          <input
            value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Поиск по позывному" autoFocus={!isMobile}
            style={{ flex: "1 1 160px", minWidth: 0, padding: "6px 10px", borderRadius: 6, border: "1px solid #3a3a3c", background: "#1a1a1c", color: "inherit", ...touch(isMobile) }}
          />
          <select
            value={sort} onChange={(e) => setSort(e.target.value)}
            style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid #3a3a3c", background: "#1a1a1c", color: "inherit", ...touch(isMobile) }}
          >
            {sorts.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        {hasDuration && (
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, paddingBottom: 4, ...colHead }}>
            <span style={{ minWidth: 40, textAlign: "right" }}>результат</span>
            <span style={{ minWidth: 48, textAlign: "right" }} title="Во сколько закончил (у играющих — начал)">время</span>
            <span style={{ minWidth: 56, textAlign: "right" }} title="От первой попытки до конца игры">длительность</span>
          </div>
        )}
        <div key={showingBonus ? "bonus" : "daily"} style={{ overflowY: "auto", minHeight: 0 }}>
          {rows.length === 0 && <div style={{ opacity: 0.7, padding: "8px 0" }}>
            {showingBonus && !results.length ? "Бонусное слово ещё никто не начал." : "Никого не найдено."}
          </div>}
          {rows.map((r) => (
            <details key={r.entry_id ?? r.callsign} style={{ borderTop: "1px solid #2a2a2c", fontSize: 14 }}>
              <summary style={{ cursor: "pointer", padding: "7px 0" }}>
                <span style={{ display: "inline-flex", verticalAlign: "middle", width: "calc(100% - 22px)", justifyContent: "space-between", gap: 6 }}>
                  <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                    {r.callsign}
                    {r.text === "1/6" && r.entry_id && (
                      <button
                        onClick={(event) => {
                          event.preventDefault();
                          setChecking({ entryId: r.entry_id, wordId: r.word_id });
                        }}
                        title="С первой попытки — проверить, насколько это объяснимо"
                        style={{ ...ghostButtonStyle, marginLeft: 8, padding: "0 8px", fontSize: 12 }}
                      >
                        🔍 проверка
                      </button>
                    )}
                    {r.team_name && (
                      <span style={{ display: "block", fontSize: 12, opacity: 0.75, marginTop: 2 }}>
                        Команда «{r.team_name}»
                      </span>
                    )}
                  </span>
                  <span style={{ display: "flex", gap: 10, flexShrink: 0, textAlign: "right" }}>
                    <span style={{ color: r.done ? "#7dc778" : "#d9c36a", ...(hasDuration ? { minWidth: 40 } : {}) }}>{r.text}</span>
                    <span style={{ opacity: 0.55, minWidth: 48 }}>{clock(r)}</span>
                    {hasDuration && <span style={{ opacity: 0.8, minWidth: 56 }}>{formatDuration(r.duration)}</span>}
                  </span>
                </span>
              </summary>
              <GuessHistory history={r.history} />
            </details>
          ))}
        </div>
      </div>
      {checking && (
        <AttemptCheckDialog entryId={checking.entryId} wordId={checking.wordId} onClose={() => setChecking(null)} isMobile={isMobile} />
      )}
    </div>
  );
}

const shortDate = (iso) => iso.split("-").reverse().slice(0, 2).join(".");

// Что показываем в карточке: null — сегодня, «d5» — день 5, «b2» — бонусное слово 2.
const viewQuery = (view) => (view[0] === "b" ? `bonus=${view.slice(1)}` : `day=${view.slice(1)}`);

// Выбор дня или бонусного слова в карточке: сегодня или любой прошедший (результаты грузятся отдельно).
// Бонус k играют в день его открытия после слова дня — поэтому в списке он стоит над этим днём.
function DayPicker({ today, bonuses, value, onChange, isMobile }) {
  const bonusAt = {};
  bonuses.forEach((b) => { (bonusAt[b.opening_day] ||= []).push(b.number); });
  const bonusOptions = (d) => (bonusAt[d] || []).slice().reverse().map((n) => (
    <option key={`b${n}`} value={`b${n}`}>Бонус {n} (день {d})</option>
  ));
  const days = Array.from({ length: today - 1 }, (_, i) => today - 1 - i);
  return (
    <select
      value={value ?? "today"} onChange={(e) => onChange(e.target.value === "today" ? null : e.target.value)}
      title="Результаты за другой день или по бонусному слову"
      style={{ padding: "4px 8px", borderRadius: 6, border: "1px solid #3a3a3c", background: "#1a1a1c", color: "inherit", fontSize: 12, ...touch(isMobile) }}
    >
      <option value="today">Сегодня (день {today})</option>
      {bonusOptions(today)}
      {days.map((d) => (
        <Fragment key={d}>
          {bonusOptions(d)}
          <option value={`d${d}`}>День {d}</option>
        </Fragment>
      ))}
    </select>
  );
}

function Card({ card: todayCard, onOpen, onWordChange, isMobile }) {
  const { label } = useModes();
  const [dialog, setDialog] = useState(null);
  const [view, setView] = useState(null);         // null — сегодняшняя карточка; «d5» — день 5; «b2» — бонус 2
  const [past, setPast] = useState(null);         // результаты за выбранный день / бонус
  const [pastError, setPastError] = useState("");
  const bonuses = todayCard.bonuses || [];
  const bonus = todayCard.today_bonus;
  const currentBonusView = bonus && view === `b${bonus.bonus}`;
  const withBonus = bonus && (view === null || currentBonusView);

  useEffect(() => {
    if (view === null) { setPast(null); setPastError(""); return; }
    let cancelled = false;
    setPastError("");
    api(`/api/admin/tournaments/${todayCard.id}/day-results?${viewQuery(view)}`)
      .then((d) => { if (!cancelled) setPast(d); })
      .catch((e) => { if (!cancelled) { setPast(null); setPastError(e.message); } });
    return () => { cancelled = true; };
  }, [view, todayCard.id]);

  const viewingPast = view !== null && past !== null
    && (view[0] === "b" ? past.bonus === Number(view.slice(1)) : past.bonus == null && past.day === Number(view.slice(1)));
  const card = viewingPast ? { ...todayCard, ...past } : todayCard;
  const isPast = viewingPast && card.past;   // у сегодняшнего бонуса «не доиграл» ещё рано
  const chips = card.results.slice(0, RESULTS_SHOWN);
  const started = card.status !== "draft";
  const needsConfirm = todayCard.next_word && todayCard.next_word.status !== "confirmed";
  return (
    <div style={{ ...panelStyle, border: needsConfirm ? "1px solid #b59f3b" : "1px solid transparent" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 16, overflowWrap: "anywhere" }}>{card.title}</div>
          <div style={{ fontSize: 12, opacity: 0.7, marginTop: 2 }}>
            {label(card.type)}{card.label ? ` · ${card.label}` : ""}
          </div>
        </div>
        <button onClick={() => onOpen(card.id, "participants")} style={{ ...ghostButtonStyle, ...touch(isMobile), flexShrink: 0 }}>Открыть →</button>
      </div>

      {card.attention.length > 0 && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
          {card.attention.map((a) => <Chip key={a} color="#7a5a1c">⚠ {a}</Chip>)}
        </div>
      )}

      {started && (todayCard.day > 1 || bonuses.length > 0) && (
        <div style={{ marginTop: 10 }}>
          <DayPicker today={todayCard.day} bonuses={bonuses} value={view} onChange={setView} isMobile={isMobile} />
          {viewingPast && (
            <span style={{ fontSize: 12, opacity: 0.8, marginLeft: 8, overflowWrap: "anywhere" }}>
              {card.bonus ? `бонус ${card.bonus} · ` : ""}
              {card.calendar_date && shortDate(card.calendar_date)}
              {card.word && <> · слово <b style={{ textTransform: "uppercase", letterSpacing: 1 }}>{card.word}</b></>}
            </span>
          )}
          {view !== null && !viewingPast && !pastError && <span style={{ fontSize: 12, opacity: 0.6, marginLeft: 8 }}>Загрузка…</span>}
          {pastError && <span style={{ fontSize: 12, color: "#e5484d", marginLeft: 8 }}>{pastError}</span>}
        </div>
      )}

      {started && (
        <div style={{ marginTop: 10 }}>
          <div style={{ fontSize: 13, marginBottom: 4 }}>
            Закончили <b>{card.done}</b>{card.players_total ? ` из ${card.players_total}` : ""}
            {card.in_progress > 0 && <span style={{ opacity: 0.7 }}> · {isPast ? "не доиграли" : "играют"} {card.in_progress}</span>}
            {viewingPast && card.not_played > 0 && <span style={{ opacity: 0.7 }}> · {isPast ? "не играли" : "ещё не играли"} {card.not_played}</span>}
            {viewingPast && card.not_eligible > 0 && (
              <span style={{ opacity: 0.7 }} title="Пропустили день в блоке бонуса — права на него нет"> · без права на бонус {card.not_eligible}</span>
            )}
          </div>
          <ProgressBar done={card.done} inProgress={card.in_progress} total={card.players_total} />
          {card.summary ? (
            <Distribution summary={card.summary} />
          ) : (
            card.results.length > 0 && (
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                {chips.map((r) => (
                  <Chip key={r.callsign} color={r.done ? "#2f4d2c" : "#4d4326"}>{r.callsign} · {r.text}</Chip>
                ))}
              </div>
            )
          )}
          {bonus && view === null && (
            <button onClick={() => setDialog("bonus")} style={{ ...ghostButtonStyle, ...touch(isMobile),
              display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%", gap: 8,
              marginTop: 12, padding: "10px 12px", background: "#302a1e", border: "1px solid #554832",
              color: "#f4d18c", fontSize: 13, textAlign: "left" }}>
              <span>🎁 <b>Бонус №{bonus.bonus}</b> · сыграли <b>{bonus.done} из {bonus.unlocked}</b>
                {bonus.in_progress > 0 && ` · ${bonus.in_progress === 1 ? "играет" : "играют"} ${bonus.in_progress}`}
              </span>
              <span aria-hidden="true">→</span>
            </button>
          )}
          {(card.results.length > 0 || withBonus) && (
            <button onClick={() => setDialog(currentBonusView ? "bonus" : "daily")} style={{ ...ghostButtonStyle, ...touch(isMobile), marginTop: 8, fontSize: 12 }}>
              Все результаты ({card.results.length}) →
            </button>
          )}
        </div>
      )}

      {dialog && (
        <ResultsDialog
          title={viewingPast && !withBonus ? `${card.title} · ${card.bonus ? `бонус ${card.bonus}` : `день ${card.day}`}` : card.title}
          bonus={withBonus ? bonus : null} startOnBonus={dialog === "bonus"}
          results={withBonus ? todayCard.results : card.results} onClose={() => setDialog(null)} isMobile={isMobile}
        />
      )}

      {todayCard.next_word && (
        <NextWord
          word={todayCard.next_word} isMobile={isMobile}
          onChange={(w) => onWordChange(todayCard.id, w)} onOpenWords={() => onOpen(todayCard.id, "words")}
        />
      )}
    </div>
  );
}

export default function TodayPanel({ onOpen, onNeedConfirmChange }) {
  const isMobile = useIsMobile();
  const [cards, setCards] = useState(null);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState(null);
  const timer = useRef(null);

  async function refresh() {
    try {
      setCards(await api("/api/admin/today"));
      setUpdatedAt(new Date());
      setError("");
    } catch (e) {
      if (e.message !== "unauthorized") setError(e.message);
    }
  }

  useEffect(() => {
    refresh();
    // обновляем раз в минуту, пока вкладка на экране
    timer.current = setInterval(() => { if (!document.hidden) refresh(); }, REFRESH_MS);
    return () => clearInterval(timer.current);
  }, []);

  const needConfirm = cards ? cards.filter((c) => c.next_word && c.next_word.status !== "confirmed").length : 0;
  useEffect(() => {
    if (onNeedConfirmChange) onNeedConfirmChange(needConfirm);
  }, [needConfirm]);

  function handleWordChange(cardId, word) {
    setCards((prev) => prev.map((c) => (c.id === cardId ? { ...c, next_word: { ...c.next_word, ...word, length: word.word.length } } : c)));
  }

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 18 }}>Сегодня</h2>
          <div style={{ fontSize: 13, opacity: 0.7, marginTop: 2 }}>
            {needConfirm > 0 ? `Слов на завтра к подтверждению: ${needConfirm}` : cards ? "Все слова на завтра подтверждены" : ""}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {updatedAt && <span style={{ fontSize: 12, opacity: 0.6 }}>обновлено {formatClock(updatedAt)}</span>}
          <button onClick={refresh} style={{ ...ghostButtonStyle, ...touch(isMobile) }}>Обновить</button>
        </div>
      </div>
      {error && <div style={{ color: "#e5484d", marginBottom: 8 }}>{error}</div>}
      {!cards && !error && <div style={{ opacity: 0.7 }}>Загрузка…</div>}
      {cards && cards.length === 0 && <div style={{ opacity: 0.7 }}>Сейчас нет идущих розыгрышей.</div>}
      {cards && (
        <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(auto-fill, minmax(360px, 1fr))", gap: 12, alignItems: "start" }}>
          {cards.map((card) => (
            <Card key={card.id} card={card} onOpen={onOpen} onWordChange={handleWordChange} isMobile={isMobile} />
          ))}
        </div>
      )}
    </div>
  );
}

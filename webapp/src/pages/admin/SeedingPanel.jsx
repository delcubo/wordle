import { useEffect, useState } from "react";
import { api, buttonStyle, ghostButtonStyle, inputStyle } from "../adminShared.jsx";
import { askConfirm } from "../confirmDialog.jsx";
import { roundLabel } from "./BracketImage.jsx";

const line = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 };
const field = { ...inputStyle, maxWidth: "100%", minWidth: 0 };
const green = { background: "rgba(102,169,96,.14)", padding: 10, borderRadius: 8 };

// В случайном режиме у всех place = null. В остальных перемешиваем только общие места.
function draw(players) {
  const result = [...players];
  for (let start = 0; start < result.length;) {
    let end = start + 1;
    while (end < result.length && result[end].place === result[start].place) end++;
    for (let i = end - 1; i > start; i--) {
      const j = start + Math.floor(Math.random() * (i - start + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    start = end;
  }
  return result;
}

export default function SeedingPanel({ tournament, onCreated, children }) {
  const [mode, setMode] = useState("manual");
  const [sources, setSources] = useState(null);
  const [source, setSource] = useState("");
  const [data, setData] = useState(null);
  const [order, setOrder] = useState([]);
  const [limit, setLimit] = useState("");
  const [editing, setEditing] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const ranked = mode === "ranked";
  const path = "/api/admin/tournaments/" + tournament.id + "/bracket/seeding";

  useEffect(() => {
    if (!ranked) return;
    let live = true;
    api("/api/admin/bracket/sources").then(list => {
      if (live) setSources(list);
    }).catch(e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [ranked, reload]);

  useEffect(() => {
    if (mode === "manual" || (ranked && !source)) return;
    let live = true;
    api(path + (ranked ? "?source_id=" + source : "")).then(result => {
      if (!live) return;
      setData(result);
      setOrder(draw(result.players));
      setLimit(Math.min(tournament.bracket_size, result.players.length));
    }).catch(e => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [path, mode, ranked, source, reload, tournament.bracket_size]);

  function reset() {
    setData(null);
    setOrder([]);
    setError("");
    setAccepted(false);
    setEditing(false);
  }

  const count = ranked ? Number(limit) : order.length;
  const valid = Number.isInteger(count) && count >= 2 && count <= order.length;
  const size = valid ? 2 ** Math.ceil(Math.log2(count)) : 0;
  const byes = size - count;
  const pairs = (data?.layouts[size] || []).map(pair => pair.filter(n => n <= count));
  const cuts = ranked && valid ? [byes, count].filter(i => i > 0 && i < order.length &&
    data.players[i-1].place === data.players[i].place) : [];
  const ties = ranked && data?.players.some((p,i) => i < count && p.place === data.players[i+1]?.place);

  function player(rank) {
    const p = order[rank-1];
    const label = item => (item.place ? item.place + " · " : "") + item.callsign;
    if (!editing) return <span key={rank} style={{ overflowWrap: "anywhere" }}>
      {p.place && <small style={{ background: "#8882", borderRadius: 5, padding: "2px 6px", marginRight: 5 }}>{p.place}</small>}
      {p.callsign}
    </span>;
    return <select key={rank} aria-label={"Посев " + rank} style={{ ...field, width: "100%" }}
      value={p.id} onChange={e => {
        const i = order.findIndex(item => item.id === Number(e.target.value));
        const next = [...order];
        [next[i], next[rank-1]] = [p, next[i]];
        setOrder(next);
        setAccepted(false);
      }}>
      {data.players.map(item => <option key={item.id} value={item.id}>{label(item)}</option>)}
    </select>;
  }

  async function approve() {
    if (!await askConfirm("Утвердить сетку на " + size + " мест для " + count +
      " игроков? После утверждения изменить пары здесь уже не получится.")) return;
    setBusy(true);
    setError("");
    try {
      await api(path, { method: "POST", body: JSON.stringify({
        source_id: ranked ? Number(source) : null, version: data.version,
        accept_ties: accepted, entry_ids: order.slice(0, count).map(p => p.id),
      }) });
      await onCreated();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }

  const rows = [];
  for (let i = 0; i < pairs.length; i += byes ? 2 : 1) {
    let left = pairs[i], right = byes ? pairs[i+1] : null;
    if (left.length === 1 && right?.length === 2) [left, right] = [right, left];
    rows.push(<div key={i} style={{ display: "grid", alignItems: "center", gap: 8,
      gridTemplateColumns: byes ? "minmax(0,1.3fr) auto minmax(0,1fr)" : "1fr",
      padding: "8px 0", borderBottom: "1px solid #8884" }}>
      {[left,right].map((pair,j) => pair && <div key={j} style={{ ...line, gap: 6,
        gridColumn: j ? 3 : 1, gridRow: 1, ...(pair.length === 1 ? green : {}) }}>
        {player(pair[0])}
        {pair.length === 2 && <><span style={{ opacity: .6 }}>—</span>{player(pair[1])}</>}
      </div>)}
      {right && <span style={{ gridColumn: 2, gridRow: 1 }}>{left.length !== right.length ? "→" : "×"}</span>}
    </div>);
  }

  return <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0, display: "grid", gap: 14 }}>
    <strong>Формирование сетки</strong>
    <div style={line}>
      {[["manual","Вручную"],["random","Случайная жеребьёвка"],["ranked","По результатам другого розыгрыша"]]
        .map(([id,title]) => <label key={id}><input type="radio" name="seeding" checked={mode === id}
          onChange={() => { reset(); setMode(id); }} /> {title}</label>)}
    </div>
    {mode === "manual" && children}
    {ranked && <label>Источник результатов
      <select style={{ ...field, width: "100%", marginTop: 6 }} value={source}
        onChange={e => { reset(); setSource(e.target.value); }}>
        <option value="">{sources?.length === 0 ? "Нет завершённых розыгрышей" : "Выберите розыгрыш"}</option>
        {sources?.map(t => <option key={t.id} value={t.id}>{t.title} · {t.type === "standard" ? "Стандартный" : "Марафон"} · {t.date}</option>)}
      </select>
    </label>}
    {data && order.length < 2 && <div>Для сетки нужно минимум два игрока. Доступно {order.length}.</div>}
    {data && order.length >= 2 && <div style={line}>
      {ranked ? <label>Участников плей-офф <input type="number" min={2} max={order.length} value={limit}
        style={{ ...field, width: 84 }} onChange={e => { setLimit(e.target.value); setAccepted(false); }} /> из {order.length}</label>
        : <span>Подключено игроков · {count}</span>}
      {valid && <strong>Размер сетки · {size}</strong>}
    </div>}
    {valid && <>
      {size !== tournament.bracket_size && <div>При утверждении размер сетки изменится с {tournament.bracket_size} до {size}.</div>}
      <div style={green}>
        {byes > 0 ? <>Без игры в первый день проходят {byes} из {count}. Они начнут со второго раунда ({roundLabel(size/4)}).
          В первом раунде пар с игрой — {count-size/2}.</> : <>Все участники играют в первом раунде.</>}
        {order.length > count && <div>Вне сетки · {order.length-count}</div>}
        {ranked && <small>При утверждении выбранные игроки подключатся по своим ссылкам. Исходный розыгрыш сохранится.</small>}
      </div>
      <div style={{ ...line, justifyContent: "space-between" }}>
        <strong>Предварительная сетка</strong>
        <button style={ghostButtonStyle} onClick={() => setEditing(!editing)}>{editing ? "Готово" : "Изменить пары"}</button>
      </div>
      {editing && <small>Выберите игрока для обмена местами или замены из резерва.</small>}
      {byes > 0 && <small>Зелёным выделены сеяные. Во втором раунде встретятся победители пар и участники, прошедшие напрямую.</small>}
      {ties && <small>При общем месте порядок определён жеребьёвкой. Его можно изменить вручную.</small>}
      {byes > 0 && byes === size/4 && <div style={{ display: "grid", gridTemplateColumns: "1.3fr 1fr", gap: 20 }}>
        <strong>Первый раунд</strong><strong>{roundLabel(size/4)}</strong>
      </div>}
      <div>{rows}</div>
      {order.length > count && <details><summary>Вне сетки ({order.length-count})</summary>
        {order.slice(count).map(p => <div key={p.id}>{p.place} · {p.callsign}</div>)}</details>}
      {cuts.length > 0 && <label style={{ color: "#db9d3e" }}>
        <input type="checkbox" checked={accepted} onChange={e => setAccepted(e.target.checked)} />
        {" "}Подтверждаю порядок при равенстве на границе {cuts.map(i =>
          (i === count ? "отбора" : "посева") + " (места " + data.players[i].place + ")").join(" и ")}
      </label>}
      <div style={{ ...line, justifyContent: "space-between" }}>
        <button style={ghostButtonStyle} onClick={() => { setOrder(draw(data.players)); setAccepted(false); }}>Сформировать заново</button>
        <button style={buttonStyle} disabled={cuts.length > 0 && !accepted} onClick={approve}>Утвердить сетку</button>
      </div>
    </>}
    {error && <div role="alert">{error} <button style={ghostButtonStyle} onClick={() => {
      reset(); setReload(reload+1);
    }}>Обновить данные</button></div>}
  </fieldset>;
}

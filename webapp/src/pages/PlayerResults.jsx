import { useEffect, useRef, useState } from "react";

export default function PlayerResults({ token, tournament, onClose }) {
  const dialogRef = useRef(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = dialogRef.current;
    const opener = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      opener?.focus();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ token });
    fetch(`/api/game/tournaments/${tournament.tournament_id}/results?${query}`, {
      signal: controller.signal, cache: "no-store",
    })
      .then((response) => {
        if (!response.ok) throw new Error();
        return response.json();
      })
      .then(setData)
      .catch(() => {
        if (!controller.signal.aborted) setError("Не удалось загрузить результаты.");
      });
    return () => controller.abort();
  }, [token, tournament.tournament_id]);

  const personalRow = data?.rows.find((row) => row.is_viewer);
  const isStandard = tournament.type === "standard";
  const tableCaption = data?.as_of_day > 0
    ? `Таблица по итогам #д${data.as_of_day}`
    : data?.as_of_day === 0
      ? "Таблица по итогам дня"
      : `${data?.finished ? "Итоговая таблица" : "Текущая таблица"}${data?.current_day ? ` · #д${data.current_day}` : ""}`;
  const personalMatch = data?.matches.slice().reverse().find((match) => match.is_viewer);
  const personalMatchResult = personalMatch
    ? [personalMatch.stage, personalMatch.result_a || personalMatch.result_b
      ? `${personalMatch.result_a ?? "—"} · ${personalMatch.result_b ?? "—"}` : null].filter(Boolean).join(" · ")
    : null;

  return (
    <dialog
      className="player-results-panel"
      ref={dialogRef}
      aria-labelledby="player-results-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="player-results-header">
        <div>
          {!isStandard && (
            <div className="player-results-caption">{data?.finished ? "Итоги розыгрыша" : "Результаты розыгрыша"}</div>
          )}
          <h3 id="player-results-title">{isStandard ? tournament.base_title ?? tournament.title : tournament.title}</h3>
          {isStandard && data && <div className="player-results-caption">{tableCaption}</div>}
        </div>
        <button type="button" className="my-games-results-button player-results-close" aria-label="Закрыть результаты" onClick={onClose}>×</button>
      </header>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">Загружаем результаты…</p>}
      {data && (
        <>
          {personalRow?.place && personalRow.place !== "—" && (
            <p className="player-results-summary">
              {data.name_label === "Команда" ? "Место вашей команды" : "Ваше место"}: {personalRow.place}
              {personalRow.result && ` · ${personalRow.result}${data.result_label === "Очки" ? " очк." : ""}`}
            </p>
          )}
          {personalMatchResult && <p className="player-results-summary">{personalMatchResult}</p>}
          {data.rows.length > 0 && (
            <table className="player-results-table">
              <thead><tr><th scope="col">Место</th><th scope="col">{data.name_label}</th><th scope="col">{data.result_label}</th></tr></thead>
              <tbody>
                {data.rows.map((row, index) => (
                  <tr key={index} className={row.is_viewer ? "player-results-current" : undefined}>
                    <td>{row.place ?? "—"}</td><td>{row.name}</td><td>{row.result ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {isStandard && data.ranked_by_skips && (
            <div className="player-results-note" role="note">
              <span aria-hidden="true">ⓘ</span>
              При равенстве очков выше располагается игрок, пропустивший меньше дней.
            </div>
          )}
          {data.matches.length > 0 && (
            <ul className="player-results-matches">
              {data.matches.map((match, index) => (
                <li key={index} className={match.is_viewer ? "player-results-current" : undefined}>
                  <div className="player-results-caption">
                    {match.stage}{match.game_number != null && ` · игра ${match.game_number}`}
                  </div>
                  <div className="player-results-match">
                    <span>{match.player_a ?? "—"} — {match.player_b ?? "—"}</span>
                    <span>{match.result_a ?? "—"} · {match.result_b ?? "—"}</span>
                  </div>
                  {match.winner && <div className="player-results-caption">Победитель: {match.winner}</div>}
                </li>
              ))}
            </ul>
          )}
          {data.rows.length === 0 && data.matches.length === 0 && (
            <p>{data.as_of_day === 0 ? "Первый игровой день ещё не завершён." : "Результатов пока нет."}</p>
          )}
        </>
      )}
    </dialog>
  );
}

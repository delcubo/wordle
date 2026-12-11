import { useEffect, useRef } from "react";

export default function DayRolloverDialog({ finished, loading, error, onContinue }) {
  const dialogRef = useRef(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="day-rollover-title"
      aria-describedby="day-rollover-text"
      onCancel={(event) => event.preventDefault()}
      style={{
        boxSizing: "border-box", width: "min(360px, calc(100% - 32px))",
        padding: 20, border: "1px solid var(--border)", borderRadius: 12,
        background: "var(--bg-secondary)", color: "var(--fg)",
      }}
    >
      <h2 id="day-rollover-title" style={{ fontSize: 20, margin: 0 }}>Начался новый игровой день</h2>
      <p id="day-rollover-text" style={{ margin: "10px 0 16px" }}>
        Эта попытка не засчитана. {finished ? "Розыгрыш завершён." : "На новое слово даётся 6 попыток."}
      </p>
      {error && <p role="alert" style={{ color: "var(--error)" }}>{error}</p>}
      <button
        type="button" onClick={onContinue} disabled={loading}
        style={{
          width: "100%", minHeight: 44, padding: 8, border: 0, borderRadius: 8,
          background: "#386b36", color: "#fff", font: "inherit", fontWeight: 600, cursor: "pointer",
        }}
      >
        {loading ? "Загрузка…" : finished ? "Обновить игру" : "Перейти к новому слову"}
      </button>
    </dialog>
  );
}

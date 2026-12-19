import { useLayoutEffect, useRef, useState } from "react";

const COLORS = {
  correct: "var(--correct)",
  present: "var(--present)",
  absent: "var(--absent)",
  empty: "var(--absent)",
};

// Сколько длится тряска + красные буквы при слове, которого нет в словаре
// (см. invalidShake и PlayerGame.jsx) — вместо надписи об ошибке, чтобы
// появление текста не меняло размер поля.
export const INVALID_SHAKE_MS = 600;

const FLIP_DURATION_MS = 450;
const FLIP_STAGGER_MS = 300;
// Сколько всего идёт переворот всей строки из wordLength букв — чтобы модалка с
// итогом (см. PlayerGame.jsx) не перекрывала грид раньше, чем доиграет анимация.
export function flipTotalMs(wordLength = 5) {
  return FLIP_DURATION_MS + FLIP_STAGGER_MS * (wordLength - 1);
}

// Зазор между клетками; в строках из 6-7 букв он меньше, чтобы клетки не
// становились слишком мелкими на узких телефонах (320-375 px).
const gapFor = (wordLength) => (wordLength > 5 ? 6 : 8);
const PAD_V = 16;
const MIN_TILE = 32;
const MAX_TILE = 72;
const MAX_GRID_WIDTH = 400; // 5 клеток по MAX_TILE + зазоры — не растягивать шире и на просторном десктопе (и при 6-7 буквах)
// Запас поверх расчёта из getBoundingClientRect — на реальных телефонах
// (в отличие от тестирования в десктопном браузере) расчёт "впритык" пару раз
// давал на глаз нулевой зазор до клавиатуры (см. пункт бэклога) — не удалось
// до конца локализовать причину без доступа к устройству, поэтому вместо
// точного 0 сознательно занижаем доступную высоту на фиксированную величину.
const SAFETY_MARGIN = 24;

/**
 * wordLength: сколько букв в слове (5, 6 или 7) — столько клеток в строке.
 * rows: массив по 6 строк, каждая — { letters: string[wordLength], statuses: string[wordLength] | null }
 * currentGuess: то, что игрок вводит прямо сейчас (для незавершённой строки)
 * animateRowIndex: индекс строки, которую только что отправили в этом сеансе —
 * для неё буквы переворачиваются по очереди, раскрывая цвет в середине переворота
 * (как на wordle.belousov.one); строки, уже пришедшие готовыми (при загрузке
 * страницы), просто показываются раскрашенными без анимации.
 * invalidShake: { row, key } | null — строка row, на которую только что
 * отправили слово, которого нет в словаре: её буквы краснеют и строка трясётся
 * (key меняется при каждом новом срабатывании, чтобы анимация проигралась заново).
 * keyboardRef: ref на обёртку клавиатуры (см. PlayerGame.jsx) — она держится
 * через position:fixed внизу экрана, поэтому её getBoundingClientRect().top
 * — это уже правильная, посчитанная браузером граница видимой области (в
 * отличие от window.innerHeight/visualViewport.height/CSS dvh, которые в
 * мобильных Safari и Chrome на деле включали то, что реально закрыто нижней
 * панелью инструментов браузера — см. пункт бэклога, клавиатура уезжала под
 * панель). Используем её напрямую вместо попытки самим вычислить высоту
 * экрана.
 *
 * Размер клетки не фиксирован — подбирается так, чтобы все 6 строк и 5
 * столбцов поместились в промежуток между низом шапки (где начинается это
 * поле — обычный поток документа) и верхом клавиатуры.
 */
export default function WordGrid({ rows, currentGuess, activeRowIndex, animateRowIndex, invalidShake, keyboardRef, wordLength = 5 }) {
  const GAP = gapFor(wordLength);
  const wordLengthRef = useRef(wordLength);
  wordLengthRef.current = wordLength;
  const containerRef = useRef(null);
  const [tileSize, setTileSize] = useState(56);
  // Довесок к нижнему отступу — выталкивает поле, чтобы его низ ровно упирался
  // в верх (зафиксированной) клавиатуры, а не оставлял зазор выше неё.
  const [bottomGap, setBottomGap] = useState(0);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    function recompute() {
      const rect = el.getBoundingClientRect();
      const keyboardTop = keyboardRef?.current
        ? keyboardRef.current.getBoundingClientRect().top
        : window.innerHeight;
      const availableHeight = Math.max(0, keyboardTop - rect.top - SAFETY_MARGIN);

      const width = Math.min(rect.width, MAX_GRID_WIDTH);
      const usableHeight = Math.max(0, availableHeight - PAD_V * 2);
      const n = wordLengthRef.current;
      const gap = gapFor(n);
      const fromWidth = (width - gap * (n - 1)) / n;
      const fromHeight = (usableHeight - gap * 5) / 6;
      const size = Math.max(MIN_TILE, Math.min(fromWidth, fromHeight, MAX_TILE));

      const contentHeight = size * 6 + gap * 5 + PAD_V * 2;
      setTileSize(size);
      setBottomGap(Math.max(0, availableHeight - contentHeight));
    }

    recompute();
    // Один отложенный пересчёт подстраховывает от того, что на реальных
    // телефонах панель браузера/safe-area иногда устаканивается уже после
    // первого кадра, не всегда посылая событие resize, которое мы слушаем.
    const settleTimer = setTimeout(recompute, 300);

    const resizeObserver = new ResizeObserver(recompute);
    resizeObserver.observe(el);
    if (keyboardRef?.current) resizeObserver.observe(keyboardRef.current);
    window.addEventListener("resize", recompute);
    const vv = window.visualViewport;
    if (vv) vv.addEventListener("resize", recompute);

    return () => {
      clearTimeout(settleTimer);
      resizeObserver.disconnect();
      window.removeEventListener("resize", recompute);
      if (vv) vv.removeEventListener("resize", recompute);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wordLength]);

  const fontSize = Math.round(tileSize * 0.47);

  return (
    <div
      ref={containerRef}
      style={{
        width: "100%",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        paddingTop: PAD_V,
        paddingBottom: PAD_V + bottomGap,
        boxSizing: "border-box",
      }}
    >
      <style>{`
        @keyframes wordgrid-flip {
          0%, 50% { background: var(--tile-empty); border-color: var(--border-filled); color: var(--fg); }
          0% { transform: rotateX(0deg); }
          50% { transform: rotateX(90deg); }
          50.001%, 100% { background: var(--tile-bg); border-color: var(--tile-bg); color: #fff; }
          100% { transform: rotateX(0deg); }
        }
        @keyframes wordgrid-invalid {
          0%, 100% { transform: translateX(0); }
          8%, 24%, 40% { transform: translateX(-4px); }
          16%, 32%, 48% { transform: translateX(4px); }
          56% { transform: translateX(-2px); }
          64% { transform: translateX(2px); }
          72% { transform: translateX(0); }
          0%, 100% { color: var(--error); }
        }
      `}</style>
      <div style={{ display: "grid", gap: GAP }}>
        {rows.map((row, i) => {
          const isActive = i === activeRowIndex;
          const statuses = row.statuses;
          const isAnimating = i === animateRowIndex && statuses;
          const isShaking = invalidShake && invalidShake.row === i;

          const letters = isActive
            ? currentGuess.padEnd(wordLength, " ").slice(0, wordLength).split("")
            : row.letters ?? Array(wordLength).fill("");

          return (
            <div key={i} style={{ display: "flex", gap: GAP }}>
              {letters.map((letter, j) => {
                const filled = Boolean(letter.trim());
                const graded = statuses && !isAnimating;

                const style = isAnimating
                  ? {
                      "--tile-bg": COLORS[statuses[j]],
                      color: "var(--fg)",
                      background: "var(--tile-empty)",
                      border: "2px solid var(--border-filled)",
                      animation: `wordgrid-flip ${FLIP_DURATION_MS}ms ease-in-out ${j * FLIP_STAGGER_MS}ms both`,
                    }
                  : {
                      color: graded ? "#fff" : "var(--fg)",
                      background: graded ? COLORS[statuses[j]] : "var(--tile-empty)",
                      border: `2px solid ${graded ? COLORS[statuses[j]] : filled ? "var(--border-filled)" : "var(--border)"}`,
                      ...(isShaking ? { animation: `wordgrid-invalid ${INVALID_SHAKE_MS}ms ease-in-out` } : {}),
                    };

                return (
                  <div
                    key={isShaking ? `${j}-${invalidShake.key}` : j}
                    style={{
                      width: tileSize,
                      height: tileSize,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize,
                      fontWeight: 700,
                      textTransform: "uppercase",
                      borderRadius: 4,
                      // для 6-7 букв размер клетки включает рамку, иначе строка на 320-375 px вылезает за поля
                      // (у 5 букв оставлено как было — внешний вид обычных игр не меняем)
                      boxSizing: wordLength > 5 ? "border-box" : "content-box",
                      ...style,
                    }}
                  >
                    {letter.trim()}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import WinterDecor from "../components/WinterDecor.jsx";
import { useParams, Link } from "react-router-dom";
import WordGrid, { flipTotalMs, INVALID_SHAKE_MS } from "../components/WordGrid.jsx";
import Keyboard from "../components/Keyboard.jsx";
import ResultModal from "../components/ResultModal.jsx";
import DayRolloverDialog from "../components/DayRolloverDialog.jsx";
import { fetchTheme, themeVars } from "../theme.js";

const MAX_ATTEMPTS = 6;
const DEFAULT_WORD_LENGTH = 5;
const LETTER_PRIORITY = { correct: 3, present: 2, absent: 1 };

function buildRows(guesses, results) {
  const rows = Array.from({ length: MAX_ATTEMPTS }, () => ({ letters: null, statuses: null }));
  (guesses || []).forEach((g, i) => {
    rows[i] = { letters: g.split(""), statuses: (results && results[i]) || null };
  });
  return rows;
}

// Длина слова текущей игры: по уже сделанным попыткам (они точно соответствуют
// слову), иначе — из статуса (word_length), иначе обычные 5 букв.
function lengthFromStatus(data) {
  const first = (data.previous_guesses || [])[0];
  return (first && first.length) || data.word_length || DEFAULT_WORD_LENGTH;
}

function buildLetterStates(guesses, results) {
  const map = {};
  (guesses || []).forEach((guess, i) => {
    const statuses = (results && results[i]) || [];
    guess.split("").forEach((letter, j) => {
      const state = statuses[j];
      if (!state) return;
      if (!map[letter] || LETTER_PRIORITY[state] > LETTER_PRIORITY[map[letter]]) map[letter] = state;
    });
  });
  return map;
}

export default function PlayerGame() {
  const { token, tournamentId } = useParams();

  const [rows, setRows] = useState(buildRows([], []));
  const [wordLength, setWordLength] = useState(DEFAULT_WORD_LENGTH);
  const [currentGuess, setCurrentGuess] = useState("");
  const [activeRowIndex, setActiveRowIndex] = useState(0);
  const [letterStates, setLetterStates] = useState({});
  const [gameOver, setGameOver] = useState(false);
  const [message, setMessage] = useState("Загрузка...");
  const [isError, setIsError] = useState(false);
  const [callsign, setCallsign] = useState("");
  const [tournamentTitle, setTournamentTitle] = useState("");
  const [hashtag, setHashtag] = useState(null);
  const [invalidLink, setInvalidLink] = useState(false);
  // "standard" — обычное слово дня (standard/championship/endless, тай-брейк тоже сюда же);
  // "bracket" — матч сетки на выбывание (championship после посева, knockout всегда)
  const [mode, setMode] = useState("standard");
  const [modal, setModal] = useState(null);
  const [theme, setTheme] = useState("dark");
  const [animateRowIndex, setAnimateRowIndex] = useState(null);
  // { row, key } | null — слово, которого нет в словаре: строка трясётся с
  // красными буквами вместо надписи об ошибке (надпись меняла размер поля)
  const [invalidShake, setInvalidShake] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [dailyWordId, setDailyWordId] = useState(null);
  const [dayRollover, setDayRollover] = useState(null);
  // Марафон (несколько слов подряд): { index, total } | null; pendingNext — слово
  // закончено, следующее открывается по кнопке (попап можно закрыть, кнопка остаётся)
  const [marathon, setMarathon] = useState(null);
  const [pendingNext, setPendingNext] = useState(false);
  // Бонусные слова (api/bonus.py): bonusInfo — сводка из статуса игры ({ list, openNumber } | null);
  // bonusNumber — номер бонусного слова, которое игрок играет сейчас (null — обычное слово дня)
  const [bonusInfo, setBonusInfo] = useState(null);
  const [bonusNumber, setBonusNumber] = useState(null);
  const errorTimeoutRef = useRef(null);
  const shakeTimeoutRef = useRef(null);
  const keyboardWrapRef = useRef(null);

  useEffect(() => {
    fetchTheme().then(setTheme);
  }, []);

  // Ошибка ввода (например "слова нет в словаре") гаснет сама через пару
  // секунд — иначе если она уже висит и игрок снова вводит несуществующее
  // слово, ему не видно, что это новое отклонение, а не старое сообщение.
  function showTransientError(text) {
    setMessage(text);
    setIsError(true);
    if (errorTimeoutRef.current) clearTimeout(errorTimeoutRef.current);
    errorTimeoutRef.current = setTimeout(() => {
      setMessage("");
      setIsError(false);
      errorTimeoutRef.current = null;
    }, 2500);
  }

  function triggerInvalidShake() {
    setInvalidShake({ row: activeRowIndex, key: Date.now() });
    if (shakeTimeoutRef.current) clearTimeout(shakeTimeoutRef.current);
    shakeTimeoutRef.current = setTimeout(() => {
      setInvalidShake(null);
      shakeTimeoutRef.current = null;
    }, INVALID_SHAKE_MS);
  }

  useEffect(() => () => {
    if (errorTimeoutRef.current) clearTimeout(errorTimeoutRef.current);
    if (shakeTimeoutRef.current) clearTimeout(shakeTimeoutRef.current);
  }, []);

  // Текст, когда слова на сегодня нет: "не начался" и "завершён" различаются
  // (красным, см. isError), остальное — прежний общий текст.
  function unavailableMessage(data) {
    if (data.unavailable_reason === "not_started" && data.start_date) {
      const [y, m, d] = data.start_date.split("-").map(Number);
      const dateText = new Date(y, m - 1, d).toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
      return { text: `Розыгрыш начнётся ${dateText}`, red: true };
    }
    if (data.unavailable_reason === "finished") return { text: "Розыгрыш завершён", red: true };
    return { text: "Слово дня сегодня недоступно — розыгрыш ещё не начался или уже завершён.", red: false };
  }

  function applyStandardStatus(data) {
    setDailyWordId(data.daily_word_id ?? null);
    setCallsign(data.callsign || "");
    setTournamentTitle(data.tournament_title || "");
    setHashtag(data.hashtag || null);
    setMarathon(data.is_marathon && data.words_total ? { index: data.word_index, total: data.words_total } : null);
    setPendingNext(false);
    setBonusNumber(null);
    setBonusInfo(data.bonus && data.bonus.length > 0 ? { list: data.bonus, openNumber: data.bonus_open_number ?? null } : null);

    if (!data.has_word_today) {
      setGameOver(true);
      let red = false;
      if (data.is_marathon && data.marathon_done) {
        setWordLength(lengthFromStatus(data));
        setRows(buildRows(data.previous_guesses, data.previous_results));
        setLetterStates(buildLetterStates(data.previous_guesses, data.previous_results));
        setActiveRowIndex(-1);
        const multipleWords = data.words_total > 1;
        setMessage(multipleWords ? "Вы прошли все слова!" : "");
        setModal({
          title: data.tournament_title,
          callsign: data.callsign,
          hashtag: data.hashtag,
          attemptsUsed: data.attempts_used,
          solved: data.solved,
          attemptsText: multipleWords ? `Всего попыток: ${data.marathon_total_attempts}` : undefined,
          grid: multipleWords ? [] : data.previous_results ?? [],
          answerWord: multipleWords ? undefined : data.answer_word,
          message: multipleWords ? `Все слова пройдены (${data.words_total} из ${data.words_total}).` : undefined,
          reportText: data.report_text,
        });
        setIsError(false);
        return;
      }
      if (data.paused) {
        setMessage("Розыгрыш временно приостановлен админом.");
      } else if (data.is_tiebreak && !data.tiebreak_started) {
        setMessage("Тай-брейк ещё не начался.");
      } else if (data.is_tiebreak && data.tiebreak_place) {
        const finalText = data.team_name
          ? `Тай-брейк завершён — место вашей команды «${data.team_name}»: ${data.tiebreak_place}.`
          : `Тай-брейк завершён — ваше место: ${data.tiebreak_place}.`;
        setMessage(finalText);
        // Если есть реальная попытка последнего раунда — попап с её сеткой,
        // как при обычном завершённом дне, а не пустое поле ввода (см. пункт
        // бэклога). Бэкенд отдаёт её, только когда место уже окончательное
        // (не диапазон), так что это не перекрывает "ждём остальных".
        if (data.previous_guesses && data.previous_guesses.length > 0) {
          setWordLength(lengthFromStatus(data));
          setRows(buildRows(data.previous_guesses, data.previous_results));
          setLetterStates(buildLetterStates(data.previous_guesses, data.previous_results));
          setActiveRowIndex(-1);
          setModal({
            title: data.tournament_title,
            callsign: data.callsign,
            hashtag: data.hashtag,
            attemptsUsed: data.attempts_used,
            solved: data.solved,
            grid: data.previous_results,
            answerWord: data.answer_word,
            message: finalText,
            reportText: data.report_text,
          });
        }
      } else if (data.is_tiebreak) {
        setMessage("Раунд ещё разрешается — подождите немного.");
      } else {
        const info = unavailableMessage(data);
        setMessage(info.text);
        red = info.red;
      }
      setIsError(red);
      return;
    }

    const finished = data.already_played;
    setWordLength(lengthFromStatus(data));
    setRows(buildRows(data.previous_guesses, data.previous_results));
    setLetterStates(buildLetterStates(data.previous_guesses, data.previous_results));
    setActiveRowIndex(finished ? -1 : (data.previous_guesses || []).length);
    setGameOver(finished);
    setIsError(false);

    if (finished) {
      setMessage(
        data.is_tiebreak
          ? (data.solved ? "Угадано! Ждём остальных участников раунда." : "Попытки исчерпаны. Ждём остальных участников раунда.")
          : (data.solved ? "Вы уже угадали слово сегодня!" : "Попытки на сегодня исчерпаны.")
      );
      setModal({
        title: data.tournament_title,
        callsign: data.callsign,
        hashtag: data.hashtag,
        attemptsUsed: data.attempts_used,
        solved: data.solved,
        grid: data.previous_results,
        answerWord: data.answer_word,
        countdownTarget: data.next_word_at,
        message: data.bonus_open_number != null
          ? "🎁 Открыто бонусное слово — его можно сыграть только сегодня."
          : data.is_tiebreak ? "Как только все доиграют раунд, места распределятся или откроется следующий раунд." : null,
        reportText: data.report_text,
        // открыт бонус — прямо из попапа результата можно перейти к бонусному слову
        nextButton: data.bonus_open_number != null
          ? {
              label: `🎁 Бонусное слово (${(data.bonus.find((b) => b.number === data.bonus_open_number) || {}).length} букв) →`,
              onClick: () => startBonus(data.bonus_open_number),
            }
          : undefined,
      });
    } else {
      setMessage("");
      setModal(null);
    }
  }

  // ---------- бонусное слово ----------

  const BONUS_NOT_OPEN_TEXT = {
    lost: "Бонус потерян: в его блоке дней был пропуск.",
    expired: "Бонус можно было сыграть только в день его открытия.",
    pending: "Бонус откроется после того, как вы сыграете слово дня.",
    upcoming: "Бонус ещё не открылся.",
  };

  async function fetchBonusStatus(number) {
    const res = await fetch(
      `/api/game/bonus/today?token=${encodeURIComponent(token)}&tournament_id=${tournamentId}&number=${number}`
    );
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      showTransientError(err.detail || "Не удалось загрузить бонусное слово.");
      return null;
    }
    return res.json();
  }

  function applyBonusStatus(data) {
    setBonusNumber(data.number);
    setCallsign(data.callsign || "");
    setTournamentTitle(data.tournament_title || "");
    setHashtag(data.hashtag || null);
    setMarathon(null);
    setPendingNext(false);
    setWordLength(data.previous_guesses && data.previous_guesses.length > 0 ? data.previous_guesses[0].length : data.length);
    setRows(buildRows(data.previous_guesses, data.previous_results));
    setLetterStates(buildLetterStates(data.previous_guesses, data.previous_results));
    setCurrentGuess("");
    setActiveRowIndex(data.finished ? -1 : (data.previous_guesses || []).length);
    setGameOver(data.finished || data.state !== "open");
    setIsError(false);
    if (data.finished) {
      setMessage(data.solved ? `Бонус разгадан! +${data.points} очков.` : "Бонус не разгадан — очков нет.");
      setModal({
        title: `${data.tournament_title} · бонус ${data.number}`,
        callsign: data.callsign,
        hashtag: data.hashtag,
        attemptsUsed: data.attempts_used,
        solved: data.solved,
        grid: data.previous_results,
        answerWord: data.answer_word,
        message: data.solved ? `Бонусные очки: +${data.points}` : "Бонусное слово не угадано — штрафа нет.",
        reportText: data.report_text,
        nextButton: { label: "← К слову дня", onClick: backToDay },
      });
    } else if (data.state !== "open") {
      setMessage(BONUS_NOT_OPEN_TEXT[data.state] || "Бонусное слово недоступно.");
      setModal(null);
    } else {
      setMessage(`Бонусное слово: ${data.length} букв, 6 попыток. Играть его можно только сегодня.`);
      setModal(null);
    }
  }

  async function startBonus(number) {
    setModal(null);
    try {
      const data = await fetchBonusStatus(number);
      if (data) applyBonusStatus(data);
    } catch {
      showTransientError("Не удалось загрузить бонусное слово. Попробуйте ещё раз.");
    }
  }

  async function backToDay() {
    setModal(null);
    setCurrentGuess("");
    const fresh = await fetchStandardStatus();
    if (fresh) applyStandardStatus(fresh);
  }

  // после бонуса обновляем только сводку бонусов (кружки прогресса), не трогая поле игры
  async function refreshBonusInfo() {
    const fresh = await fetchStandardStatus();
    if (fresh) setBonusInfo(fresh.bonus && fresh.bonus.length > 0 ? { list: fresh.bonus, openNumber: fresh.bonus_open_number ?? null } : null);
  }

  function applyBracketStatus(data, { announceTie } = {}) {
    setCallsign(data.callsign || "");
    setTournamentTitle(data.tournament_title || "");
    setHashtag(data.hashtag || null);

    if (!data.has_match) {
      setGameOver(true);
      const info = data.paused ? { text: "Розыгрыш временно приостановлен админом.", red: false } : unavailableMessage(data);
      setMessage(info.text);
      setIsError(info.red);
      return;
    }

    const finished = data.already_played || data.match_finished;
    setWordLength(lengthFromStatus(data));
    setRows(buildRows(data.previous_guesses, data.previous_results));
    setLetterStates(buildLetterStates(data.previous_guesses, data.previous_results));
    setActiveRowIndex(finished ? -1 : (data.previous_guesses || []).length);
    setGameOver(finished);
    setIsError(false);

    const opponentNote = data.opponent_callsign ? ` Соперник: ${data.opponent_callsign}.` : "";

    if (data.match_finished) {
      const multi = (data.games || []).length > 1;
      const oppResult = multi
        ? "\n" + bracketGamesSummary(data)
        : data.opponent_attempts_used == null
          ? ""
          : ` Соперник ${data.opponent_solved ? "угадал" : "не угадал"} за ${data.opponent_attempts_used}/6.`;
      const stageText = data.is_third_place ? "игре за 3 место" : `раунде ${data.round_number}`;
      setMessage((data.won ? `Победа в ${stageText}!` : `Поражение в ${stageText}.`) + opponentNote);
      if (!announceTie) {
        setModal({
          title: data.tournament_title,
          callsign: data.callsign,
          hashtag: data.hashtag,
          attemptsUsed: data.attempts_used,
          solved: data.solved,
          grid: data.previous_results,
          answerWord: data.answer_word,
          message: (data.won ? "Победа!" : "Поражение.") + oppResult,
          attemptsText: multi ? `Последняя игра: ${data.solved ? `${data.attempts_used}/6` : "X/6"}` : undefined,
          countdownTarget: data.won ? data.next_word_at : null,
          gameEnded: !data.won || !!data.is_third_place,
          reportText: data.report_text,
        });
      }
      return;
    }

    if (data.already_played) {
      const multiWait = (data.games_required || 1) > 1 || data.is_sudden_death;
      setMessage(
        multiWait
          ? `Вы сыграли все игры пары (сумма попыток: ${data.my_total_attempts}). Ждём соперника.` + opponentNote
          : (data.solved ? "Вы угадали слово этой игры." : "Попытки в этой игре исчерпаны.") + " Ждём соперника." + opponentNote
      );
      if (!announceTie) {
        setModal({
          title: data.tournament_title,
          callsign: data.callsign,
          hashtag: data.hashtag,
          attemptsUsed: data.attempts_used,
          solved: data.solved,
          grid: data.previous_results,
          message: multiWait
            ? `Вы сыграли все игры пары. Сумма попыток: ${data.my_total_attempts}. Результаты соперника станут видны, когда он закончит.`
            : "Вы сыграли, ждём соперника." + opponentNote,
          reportText: data.report_text,
        });
      }
    } else {
      const gamesNote = data.is_sudden_death
        ? " (доп. игра после ничьей)"
        : (data.games_required || 1) > 1
          ? ` · игра ${data.game_number} из ${data.games_required}${data.game_number > 1 ? `, сумма попыток: ${data.my_total_attempts}` : ""}`
          : "";
      setMessage(
        `${data.is_third_place ? "Игра за 3 место" : `Матч сетки, раунд ${data.round_number}`}${gamesNote}.${opponentNote}`
      );
      if (!announceTie) setModal(null);
    }
  }

  async function fetchStandardStatus({ requireSuccess = false } = {}) {
    const res = await fetch(`/api/game/today?token=${encodeURIComponent(token)}&tournament_id=${tournamentId}`, { cache: "no-store" });
    if (res.status === 404 || res.status === 403) {
      // Сервер различает: неверный токен игрока ("Ссылка недействительна") и
      // рабочий токен, но недоступный розыгрыш (не участвует / не существует) —
      // во втором случае можно вернуть игрока в его список игр.
      let detail = "";
      try { detail = (await res.json()).detail || ""; } catch (e) { /* ответ без тела */ }
      setInvalidLink(detail === "Ссылка недействительна" ? "token" : "tournament");
      return null;
    }
    if (requireSuccess && !res.ok) throw new Error("Не удалось загрузить статус игры.");
    return res.json();
  }

  async function fetchBracketStatus() {
    const res = await fetch(`/api/game/bracket/today?token=${encodeURIComponent(token)}&tournament_id=${tournamentId}`);
    return res.json();
  }

  useEffect(() => {
    setDayRollover(null);
    setDailyWordId(null);
    async function load() {
      try {
        const standardData = await fetchStandardStatus();
        if (standardData === null) return; // invalidLink уже выставлен

        if (standardData.has_word_today) {
          setMode("standard");
          applyStandardStatus(standardData);
          return;
        }

        // нет обычного слова дня — возможно, это розыгрыш на вылет
        // или championship уже в плей-офф: проверяем матч сетки
        const bracketData = await fetchBracketStatus();
        if (bracketData.has_match) {
          setMode("bracket");
          applyBracketStatus(bracketData);
        } else {
          setMode("standard");
          applyStandardStatus(standardData);
        }
      } catch (e) {
        setMessage("Не удалось загрузить статус игры.");
        setIsError(true);
      }
    }

    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, tournamentId]);

  function handleLetter(letter) {
    if (gameOver || dayRollover || currentGuess.length >= wordLength) return;
    setCurrentGuess((g) => g + letter);
  }

  function handleBackspace() {
    if (dayRollover) return;
    setCurrentGuess((g) => g.slice(0, -1));
  }

  async function handleRolloverContinue() {
    if (dayRollover.loading) return;
    setDayRollover({ ...dayRollover, loading: true, error: "" });
    try {
      const fresh = await fetchStandardStatus({ requireSuccess: true });
      if (fresh) {
        setCurrentGuess("");
        setAnimateRowIndex(null);
        setInvalidShake(null);
        setModal(null);
        if (!fresh.has_word_today) {
          setRows(buildRows([], []));
          setLetterStates({});
          setActiveRowIndex(-1);
        }
        applyStandardStatus(fresh);
      }
      setDayRollover(null);
    } catch {
      setDayRollover({ ...dayRollover, loading: false, error: "Не удалось обновить игру. Попробуйте ещё раз." });
    }
  }

  async function handleNextWord() {
    setModal(null);
    setPendingNext(false);
    setCurrentGuess("");
    if (mode === "bracket") {
      applyBracketStatus(await fetchBracketStatus());  // следующая обязательная игра пары
      return;
    }
    const fresh = await fetchStandardStatus();
    if (fresh) applyStandardStatus(fresh);
  }

  async function handleEnter() {
    // submitting гасит повторную отправку, пока идёт запрос — без этой защиты
    // повторный тап по "ВВОД" (например, из-за задержки на медленной сети) до
    // того, как currentGuess очистится, уходит отдельным, полностью валидным
    // запросом с тем же словом и списывает игроку ещё одну попытку (см.
    // пункт бэклога — так игрок терял по три попытки на одно и то же слово).
    if (submitting || currentGuess.length !== wordLength || gameOver || dayRollover) return;

    setSubmitting(true);
    try {
      const endpoint = bonusNumber != null
        ? "/api/game/bonus/guess"
        : mode === "bracket" ? "/api/game/bracket/guess" : "/api/game/guess";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token, tournament_id: Number(tournamentId), guess: currentGuess,
          ...(bonusNumber != null ? { number: bonusNumber } : {}),
          ...(endpoint === "/api/game/guess" && dailyWordId != null ? { daily_word_id: dailyWordId } : {}),
        }),
      });

      if (!res.ok) {
        if (endpoint === "/api/game/guess" && res.status === 409) {
          setDayRollover({ finished: res.headers.get("X-Wordle-Day") === "finished" });
          return;
        }
        const err = await res.json().catch(() => ({}));
        if (err.detail === "Такого слова нет в словаре") {
          triggerInvalidShake();
        } else {
          showTransientError(err.detail || "Слово не найдено в словаре.");
        }
        return;
      }

      if (errorTimeoutRef.current) {
        clearTimeout(errorTimeoutRef.current);
        errorTimeoutRef.current = null;
      }

      const data = await res.json();
      const statuses = data.result.map((r) => r.state);
      const flipMs = flipTotalMs(statuses.length);

      // грид "этого раунда" на момент прямо сейчас — до любых дальнейших фетчей,
      // пригодится, если матч сетки уйдёт в sudden death (там прошлый раунд уже
      // не будет виден в свежем статусе — там будет уже новый, пустой)
      const roundGrid = [...rows.slice(0, activeRowIndex).map((r) => r.statuses), statuses];

      setRows((prev) => {
        const next = [...prev];
        next[activeRowIndex] = { letters: currentGuess.split(""), statuses };
        return next;
      });
      setAnimateRowIndex(activeRowIndex);
      setLetterStates((prev) => {
        const next = { ...prev };
        data.result.forEach(({ letter, state }) => {
          if (!next[letter] || LETTER_PRIORITY[state] > LETTER_PRIORITY[next[letter]]) next[letter] = state;
        });
        return next;
      });
      setCurrentGuess("");
      setActiveRowIndex((i) => i + 1);
      setIsError(false);

      if (!data.game_over) {
        setMessage("");
        return;
      }

      setGameOver(true);

      // Итоговую модалку и любые UI-обновления, перекрывающие грид, откладываем
      // до конца анимации переворота последней строки — иначе она перекроет
      // грид раньше, чем игрок увидит цвет своей последней попытки.
      if (bonusNumber != null) {
        setTimeout(async () => {
          const fresh = await fetchBonusStatus(bonusNumber);
          if (fresh) applyBonusStatus(fresh);
          refreshBonusInfo();
        }, flipMs);
        return;
      }

      if (mode === "bracket") {
        const fresh = await fetchBracketStatus();
        const open = !fresh.match_finished && !fresh.already_played;
        // у игрока есть ещё игра: либо следующая обязательная, либо (если sudden_death) дополнительная после ничьей
        const isTie = open && fresh.is_sudden_death;
        const isNextGame = open && !fresh.is_sudden_death;
        setTimeout(() => {
          if (isTie) {
            setModal({
              title: fresh.tournament_title,
              callsign: fresh.callsign,
              hashtag: fresh.hashtag,
              attemptsUsed: data.attempts_used,
              solved: data.solved,
              grid: roundGrid,
              message: "Ничья! Будет дополнительная игра",
              reportText: data.report_text,
            });
            applyBracketStatus(fresh, { announceTie: true });
          } else if (isNextGame) {
            // обязательные игры пары идут подряд: после итога этой — кнопка следующей
            setModal({
              title: `${fresh.tournament_title} · игра ${data.game_number} из ${data.games_required}`,
              callsign: fresh.callsign,
              hashtag: fresh.hashtag,
              attemptsUsed: data.attempts_used,
              solved: data.solved,
              grid: roundGrid,
              message: `Игра ${data.game_number} из ${data.games_required} сыграна. Сумма попыток: ${fresh.my_total_attempts}. Результаты соперника станут видны после конца матча.`,
              reportText: data.report_text,
              nextButton: { label: "Следующая игра →", onClick: handleNextWord },
            });
            setMessage("Игра сыграна.");
            setPendingNext(true);
          } else {
            applyBracketStatus(fresh, { announceTie: false });
          }
        }, flipMs);
        return;
      }

      if (data.has_next_word !== undefined && data.has_next_word !== null) {
        // Марафон: сначала результат этого слова, следующее открывается по кнопке
        setTimeout(() => {
          const last = data.has_next_word === false;
          setModal({
            title: `${tournamentTitle} · слово ${data.word_index}/${data.words_total}`,
            callsign,
            hashtag,
            attemptsUsed: data.attempts_used,
            solved: data.solved,
            grid: roundGrid,
            answerWord: data.answer_word,
            attemptsText: last && data.words_total > 1 ? `Всего попыток: ${data.marathon_total_attempts}` : undefined,
            message: data.words_total === 1 ? undefined
              : last ? "Все слова пройдены!" : `Слово ${data.word_index} из ${data.words_total} пройдено.`,
            reportText: data.report_text,
            nextButton: last ? null : { label: "Следующее слово →", onClick: handleNextWord },
          });
          setMessage(data.words_total === 1 ? "" : last ? "Вы прошли все слова!" : "Слово пройдено.");
          setPendingNext(!last);
        }, flipMs);
        return;
      }

      const fresh = await fetchStandardStatus();
      setTimeout(() => {
        if (fresh) applyStandardStatus(fresh);
      }, flipMs);
    } finally {
      setSubmitting(false);
    }
  }

  if (invalidLink) {
    return (
      <Centered theme={theme}>
        {invalidLink === "token" ? (
          <p>Эта ссылка недействительна. Запросите новую у организатора.</p>
        ) : (
          <>
            <p>Вы не участвуете в этом розыгрыше, или он не существует.</p>
            <Link to={`/play/${token}`} style={{ color: "var(--muted)" }}>← Мои игры</Link>
          </>
        )}
      </Centered>
    );
  }

  return (
    <Centered theme={theme}>
      <Link to={`/play/${token}`} style={{ color: "var(--muted)", fontSize: 13, marginBottom: 8 }}>
        ← Мои игры
      </Link>
      {tournamentTitle && <h2 style={{ margin: "0 0 4px" }}>{tournamentTitle}</h2>}
      {callsign && <div style={{ opacity: 0.6, marginBottom: 8 }}>Игрок: {callsign}</div>}
      {bonusNumber != null && (
        <div style={{ marginBottom: 8, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", justifyContent: "center" }}>
          <span style={{ fontWeight: 600, color: "#e5a94c" }}>🎁 Бонусное слово {bonusNumber}</span>
          <button
            onClick={backToDay}
            style={{ background: "transparent", color: "var(--muted)", border: "1px solid var(--border)", borderRadius: 6, padding: "3px 10px", fontSize: 12, cursor: "pointer" }}
          >
            ← К слову дня
          </button>
        </div>
      )}
      {bonusNumber == null && bonusInfo && <BonusProgress list={bonusInfo.list} theme={theme} onResult={startBonus} />}
      {bonusNumber == null && bonusInfo && bonusInfo.openNumber != null && (
        <div
          style={{
            margin: "0 0 10px", padding: "8px 12px", borderRadius: 8, border: "1px solid #e5a94c",
            background: "rgba(229,169,76,0.12)", textAlign: "center", fontSize: 14,
          }}
        >
          🎁 Бонусное слово открыто
          ({(bonusInfo.list.find((b) => b.number === bonusInfo.openNumber) || {}).length} букв) — играть можно только сегодня
          <div style={{ marginTop: 6 }}>
            <button
              onClick={() => startBonus(bonusInfo.openNumber)}
              style={{ padding: "6px 16px", borderRadius: 6, border: "none", background: "#e5a94c", color: "#1a1a1b", fontSize: 14, fontWeight: 600, cursor: "pointer" }}
            >
              Играть
            </button>
          </div>
        </div>
      )}
      {marathon && marathon.total > 1 && ( // при одном слове «Слово 1 из 1» не показываем
        <div style={{ opacity: 0.8, marginBottom: 8, fontWeight: 600 }}>
          Слово {marathon.index} из {marathon.total}
        </div>
      )}
      {message && (
        <div style={{ marginBottom: 8, opacity: isError ? 1 : 0.8, textAlign: "center", color: isError ? "var(--error)" : "var(--fg)" }}>
          {message}
        </div>
      )}
      {pendingNext && !modal && (
        <button
          onClick={handleNextWord}
          style={{
            margin: "0 0 10px", padding: "10px 18px", borderRadius: 6, border: "none",
            background: "var(--correct)", color: "#fff", fontSize: 14, fontWeight: 600, cursor: "pointer",
          }}
        >
          {mode === "bracket" ? "Следующая игра →" : "Следующее слово →"}
        </button>
      )}
      <WordGrid key={theme} rows={rows} currentGuess={currentGuess} activeRowIndex={activeRowIndex} animateRowIndex={animateRowIndex} invalidShake={invalidShake} keyboardRef={keyboardWrapRef} wordLength={wordLength} />
      <div
        ref={keyboardWrapRef}
        style={{
          position: "fixed",
          left: 0,
          right: 0,
          bottom: 0,
          background: theme === "winter" ? "transparent" : "var(--bg)",
          padding: "8px 8px calc(env(safe-area-inset-bottom, 0px) + 4px)",
          boxSizing: "border-box",
        }}
      >
        <Keyboard
          letterStates={letterStates}
          onLetter={handleLetter}
          onEnter={handleEnter}
          onBackspace={handleBackspace}
          disabled={submitting || dayRollover != null}
        />
      </div>
      {dayRollover && <DayRolloverDialog {...dayRollover} onContinue={handleRolloverContinue} />}
      {modal && !dayRollover && (
        <ResultModal
          title={modal.title}
          callsign={modal.callsign ?? callsign}
          hashtag={modal.hashtag !== undefined ? modal.hashtag : hashtag}
          attemptsUsed={modal.attemptsUsed}
          solved={modal.solved}
          grid={modal.grid}
          answerWord={modal.answerWord}
          message={modal.message}
          countdownTarget={modal.countdownTarget}
          gameEnded={modal.gameEnded}
          reportText={modal.reportText}
          attemptsText={modal.attemptsText}
          nextButton={modal.nextButton}
          onClose={() => setModal(null)}
        />
      )}
    </Centered>
  );
}

// Итог матча по играм (видно, только когда матч решён): моя и соперника сумма и результат каждой игры.
function bracketGamesSummary(data) {
  const cell = (used, solved, skipped) => (skipped ? "пропуск" : used == null ? "–" : solved ? `${used}/6` : "X/6");
  const lines = [`Сумма попыток: вы ${data.my_total_attempts} — соперник ${data.opponent_total_attempts}`];
  (data.games || []).forEach((g) => {
    const label = g.is_sudden_death ? "Доп. игра" : `Игра ${g.game_number}`;
    lines.push(
      `${label}: вы ${cell(g.my_attempts_used, g.my_solved, g.my_technical_loss)}, ` +
      `соперник ${cell(g.opponent_attempts_used, g.opponent_solved, g.opponent_technical_loss)}`
    );
  });
  return lines.join("\n");
}

// Прогресс бонусных слов одной строкой: ✅ сыгран (+очки) · 🎁 открыт · ⏳ впереди · ✖ потерян/упущен
const BONUS_CHIP = {
  played: { icon: "✅", title: "Бонус сыгран" },
  open: { icon: "🎁", title: "Бонус открыт — его можно сыграть сегодня" },
  pending: { icon: "⏳", title: "Бонус откроется после слова дня" },
  upcoming: { icon: "⏳", title: "Бонус ещё впереди" },
  lost: { icon: "✖", title: "Бонус потерян: в его блоке дней был пропуск" },
  expired: { icon: "✖", title: "Бонус можно было сыграть только в день открытия" },
};

function BonusProgress({ list, theme, onResult }) {
  const played = list.find(b => b.state === "played" && b.result_until);
  const until = played ? Date.parse(played.result_until) : 0;
  const [expired, setExpired] = useState(null);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!until) return;
    const check = () => { if (Date.now() >= until) setExpired(until); };
    const timer = setTimeout(check, Math.max(0, until - Date.now()));
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [until]);

  async function openResult() {
    if (Date.now() >= until) {
      setExpired(until);
      return;
    }
    setLoading(true);
    try {
      await onResult(played.number);
    } finally {
      setLoading(false);
    }
  }
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center", marginBottom: 8, fontSize: 12, opacity: 0.85 }}>
      <span style={{ opacity: 0.7 }}>Бонусы:</span>
      {list.map((b) => {
        const chip = BONUS_CHIP[b.state] || BONUS_CHIP.upcoming;
        const detail = b.state === "played" ? ` +${b.points ?? 0}` : b.state === "upcoming" || b.state === "pending" ? ` день ${b.opening_day}` : "";
        return (
          <span key={b.number} title={`${chip.title} (день ${b.opening_day})`} style={{ whiteSpace: "nowrap" }}>
            {chip.icon} {b === played && expired !== until && Date.now() < until ? (
              <button type="button" disabled={loading} onClick={openResult}
                title={`Открыть результат бонусного слова №${b.number}`}
                style={{
                  font: "inherit", fontWeight: 600, color: theme === "light" ? "#185584" : "#91caff",
                  background: "transparent", border: 0, padding: "6px 3px", margin: "-6px -3px",
                  textDecoration: "underline", textUnderlineOffset: 3, cursor: loading ? "wait" : "pointer",
                }}>
                Б{b.number}{detail}
              </button>
            ) : `Б${b.number}${detail}`}
          </span>
        );
      })}
    </div>
  );
}

function Centered({ children, theme = "dark" }) {
  // dvh в связке с flex:1-детьми (см. WordGrid.jsx) ведёт себя не одинаково
  // во всех браузерах — в мобильном Safari при открытых панелях адресной
  // строки/навигации измерение "доступной высоты" через CSS-юнит оказалось
  // ненадёжным (см. пункт бэклога: поле налезало на клавиатуру). Меряем
  // реальную видимую высоту напрямую через JS (visualViewport, если есть —
  // он точнее отслеживает схлопывание панелей браузера, чем innerHeight) и
  // используем как min-height в пикселях — однозначное число, а не единица,
  // чью трактовку внутри flex-контейнера браузеры могут расходиться.
  const [viewportHeight, setViewportHeight] = useState(null);

  useLayoutEffect(() => {
    function measure() {
      const vv = window.visualViewport;
      setViewportHeight(vv ? vv.height : window.innerHeight);
    }
    measure();
    const vv = window.visualViewport;
    if (vv) {
      vv.addEventListener("resize", measure);
      return () => vv.removeEventListener("resize", measure);
    }
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  return (
    <div
      className={theme === "winter" ? "winter-page winter-game" : undefined}
      style={{
        ...themeVars(theme),
        minHeight: viewportHeight != null ? `${viewportHeight}px` : "100dvh",
        background: theme === "winter" ? undefined : "var(--bg)",
        color: "var(--fg)",
        fontFamily: "system-ui, sans-serif",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        padding: theme === "winter" ? "clamp(48px, 7.5dvh, 60px) 8px 0" : "12px 8px 0",
        boxSizing: "border-box",
        width: "100%",
      }}
    >
      {theme === "winter" && <WinterDecor />}
      {children}
    </div>
  );
}

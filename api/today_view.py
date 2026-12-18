"""
Экран админки «Сегодня»: по карточке на каждый идущий (или стартующий в ближайшие дни)
розыгрыш — сколько игроков уже закончили, с каким результатом, и слово на завтра, которое
можно подтвердить, не заходя в розыгрыш. Результаты считаются по режимам:
  - standard / endless / championship (основной этап) — сегодняшнее слово дня;
  - knockout / championship (плей-офф) — сегодняшние игры пар;
  - marathon — слова, пройденные каждым игроком;
  - tiebreak (и тай-брейк чемпионата) — текущие раунды.
Карточка — только чтение; слова меняются теми же эндпоинтами, что и на странице розыгрыша.
"""
from datetime import timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from api import bonus, crud, marathon, teams
from api.modes import has as mode_has
from api.models import Attempt, DailyWord, Tournament, TournamentStatus, TournamentType
from api.wordle_logic import check_guess
from api.tournament_time import today, day_number_for_date, effective_status

MAX_ATTEMPTS = 6
UNFINISHED_RANK = 1000    # rank незакончивших — после всех закончивших
TOP_SHOWN = 3             # сколько лучших показывать в сводке марафона
UPCOMING_DRAFT_DAYS = 3   # ещё не начавшийся розыгрыш показываем, если стартует не позже чем через столько дней


def _iso_utc(naive_dt) -> str | None:
    # наивный UTC (datetime.utcnow) -> ISO с явной зоной, иначе браузер прочитает как локальное время
    return naive_dt.replace(tzinfo=timezone.utc).isoformat() if naive_dt else None


def _finished(attempt) -> bool:
    return attempt is not None and (bool(attempt.solved) or (attempt.attempts_used or 0) >= MAX_ATTEMPTS)


def _attempt_text(attempt) -> str:
    return f"{attempt.attempts_used}/6" if attempt.solved else "X/6"


def _duration(attempt) -> int | None:
    """Секунд от начала до конца игры; None — не закончена или результат выставлен админом вручную
    (у такой попытки нет настоящих времён)."""
    if not _finished(attempt) or attempt.admin_note or attempt.finished_at is None or attempt.started_at is None:
        return None
    return max(0, int((attempt.finished_at - attempt.started_at).total_seconds()))


def _guess_history(guesses, times, started, finished, solved, answer, label=None) -> list[dict]:
    """Старые игры: известны только начало и фактический финиш."""
    history = []
    for i, guess in enumerate(guesses):
        last = i == len(guesses) - 1
        at = times[i] if times and i < len(times) else None
        if not at and last and finished:
            at = _iso_utc(finished)
        if not at and i == 0:
            at = _iso_utc(started)
        letters = check_guess(guess, answer) if answer and len(guess) == len(answer) else None
        history.append({"number": i + 1, "word": guess, "at": at, "correct": last and bool(solved),
                        "letters": letters, "label": label})
    return history


def _attempt_history(attempt, answer, label=None) -> list[dict]:
    manual = attempt.admin_note is not None
    return _guess_history(
        attempt.guesses, attempt.guess_times, attempt.started_at,
        None if manual else attempt.finished_at, attempt.solved and not manual, answer, label,
    )


def _word_result(e, word, attempt, past: bool = False) -> dict:
    done = _finished(attempt)
    return {
        "callsign": e.callsign, "done": done,
        "text": _attempt_text(attempt) if done else ("не доиграл" if past else "играет"),
        "at": _iso_utc(attempt.finished_at if done else attempt.started_at),
        "duration": _duration(attempt), "entry_id": e.id, "word_id": word.id,
        "history": _attempt_history(attempt, word.word),
        "rank": (attempt.attempts_used if attempt.solved else MAX_ATTEMPTS + 1) if done else UNFINISHED_RANK,
    }


async def _word_results(session: AsyncSession, entries: list, word, past: bool = False) -> list[dict]:
    """Результаты участников по одному общему слову дня. В прошедший день не закончивший
    уже не «играет», а «не доиграл»."""
    attempts = await session.scalars(select(Attempt).where(Attempt.daily_word_id == word.id))
    by_entry = {a.entry_id: a for a in attempts}
    results = []
    for e in entries:
        attempt = by_entry.get(e.id)
        if attempt is None or not (attempt.guesses or attempt.attempts_used):
            continue
        results.append(_word_result(e, word, attempt, past))
    return results


async def _daily_results(session: AsyncSession, tournament: Tournament, entries: list) -> tuple[list[dict], str, int | None]:
    """Результаты по слову сегодняшнего дня (standard/endless/championship в основном этапе).
    Третье значение — номер сегодняшнего дня (по нему карточка предлагает пролистать прошедшие)."""
    day = day_number_for_date(tournament.start_date, today())
    if day < 1 or (tournament.duration_days is not None and day > tournament.duration_days):
        return [], "", None
    label = f"день {day} из {tournament.duration_days}" if tournament.duration_days else f"день {day}"
    word = await crud.get_daily_word_by_day(session, tournament.id, day)
    if word is None:
        return [], label, day
    return await _word_results(session, entries, word), label, day


async def build_day(session: AsyncSession, tournament: Tournament, day: int) -> dict:
    """Те же результаты, что в карточке «Сегодня», но за один из прошедших дней (standard/endless/
    championship — режимы с общим словом дня). ValueError — день недоступен для просмотра."""
    if not mode_has(tournament.type, "daily_words"):
        raise ValueError("У этого режима нет слова дня")
    current = day_number_for_date(tournament.start_date, today())
    last = current if tournament.duration_days is None else min(current, tournament.duration_days)
    if day < 1 or day > last:
        raise ValueError("Такого дня ещё нет" if day >= 1 else "День должен быть не меньше 1")
    word = await crud.get_daily_word_by_day(session, tournament.id, day)
    past = day < current or (tournament.duration_days is not None and current > tournament.duration_days)
    entries = await crud.list_entries(session, tournament.id)
    results = await _word_results(session, entries, word, past=past) if word is not None else []
    played = {r["callsign"] for r in results}
    # игроки, которые к этому дню уже были в розыгрыше (отключённые — только если успели сыграть)
    roster = [e for e in entries if e.joined_on_day <= day and (e.active or e.callsign in played)]
    skipped = len(roster) - len(results)
    summary = _attempts_summary(results, past=past)
    if skipped > 0 and past:
        summary["buckets"].append({"label": "не играли", "count": skipped, "tone": "skip"})
    results.sort(key=lambda r: (not r["done"], r["rank"], r["at"] or "~", r["callsign"].lower()))
    done = sum(1 for r in results if r["done"])
    return {
        "day": day, "bonus": None, "past": past, "calendar_date": word.calendar_date.isoformat() if word else None,
        "word": word.word if word else None,
        "players_total": len(roster), "done": done, "in_progress": len(results) - done, "not_played": max(skipped, 0),
        "not_eligible": 0, "results": results, "summary": summary,
    }


def _opened_bonuses(tournament: Tournament, current_day: int) -> list[dict]:
    """Бонусные слова, которые уже открывались (день открытия наступил) — их можно смотреть в карточке."""
    if not bonus.supports_bonus(tournament):
        return []
    return [
        {"number": n, "opening_day": bonus.opening_day(tournament, n)}
        for n in range(1, bonus.bonus_slots(tournament) + 1)
        if bonus.opening_day(tournament, n) <= current_day
    ]


async def build_bonus(session: AsyncSession, tournament: Tournament, number: int) -> dict:
    """Результаты игроков по бонусному слову number — в том же виде, что build_day. Бонус играют только
    те, у кого в блоке нет пропусков, поэтому «не играли» считаются среди имеющих на него право, а
    потерявших право (пропуск в блоке) отдельно — not_eligible. ValueError — бонус недоступен для просмотра."""
    if not bonus.supports_bonus(tournament) or bonus.bonus_slots(tournament) == 0:
        raise ValueError("В этом розыгрыше нет бонусных слов")
    if number < 1 or number > bonus.bonus_slots(tournament):
        raise ValueError("Бонусного слова с таким номером нет")
    opening = bonus.opening_day(tournament, number)
    current = day_number_for_date(tournament.start_date, today())
    if opening > current:
        raise ValueError("Это бонусное слово ещё не открывалось")
    word = await bonus.get_bonus_word(session, tournament.id, number)
    past = opening < current or (tournament.duration_days is not None and current > tournament.duration_days)
    entries = await crud.list_entries(session, tournament.id)
    results = await _word_results(session, entries, word, past=past) if word is not None else []
    played = {r["entry_id"] for r in results}
    states = await bonus.compute_states(session, tournament, entries)
    base = [e for e in entries if e.active or e.id in played]
    eligible = [e for e in base if e.id in played or states[e.id][number - 1]["state"] != "lost"]
    # У pending ещё нет доступа: сначала нужно завершить слово дня.
    unlocked = sum(e.id in played or states[e.id][number - 1]["state"] != "pending" for e in eligible)
    skipped = len(eligible) - len(results)
    summary = _attempts_summary(results, past=past)
    if skipped > 0:
        summary["buckets"].append({"label": "не играли" if past else "ещё не играли", "count": skipped, "tone": "skip"})
    results.sort(key=lambda r: (not r["done"], r["rank"], r["at"] or "~", r["callsign"].lower()))
    done = sum(1 for r in results if r["done"])
    return {
        "day": opening, "bonus": number, "past": past, "calendar_date": word.calendar_date.isoformat() if word else None,
        "word": word.word if word else None,
        "players_total": len(eligible), "done": done, "in_progress": len(results) - done, "not_played": max(skipped, 0),
        "unlocked": unlocked, "solved": sum(r["done"] and r["rank"] <= MAX_ATTEMPTS for r in results),
        "not_eligible": len(base) - len(eligible), "results": results, "summary": summary,
    }


async def _bracket_results(session: AsyncSession, tournament: Tournament, entries: list) -> tuple[list[dict], str, int]:
    """Сегодняшние игры пар: игрок «закончил», когда сыграл все сегодняшние игры своей пары.
    Возвращает (результаты, метка, сколько игроков сегодня вообще играет)."""
    by_id = {e.id: e for e in entries}
    results, playing = [], 0
    round_label = ""
    for match in await crud.list_playoff_matches(session, tournament.id):
        games = [g for g in await crud.list_playoff_games(session, match.id) if g.calendar_date == today()]
        if not games:
            continue
        round_label = "игра за 3 место" if match.is_third_place else f"раунд {match.round_number}"
        for side, entry_id in (("a", match.entry_a_id), ("b", match.entry_b_id)):
            if entry_id is None or entry_id not in by_id:
                continue
            playing += 1
            parts, done_all, started = [], True, False
            history = []
            for g in games:
                history.extend(_guess_history(
                    getattr(g, f"entry_{side}_guesses"), getattr(g, f"entry_{side}_guess_times"),
                    getattr(g, f"entry_{side}_started_at"), getattr(g, f"entry_{side}_finished_at"),
                    getattr(g, f"entry_{side}_solved"), g.word, f"Игра {g.game_number}" if len(games) > 1 else None,
                ))
                used = getattr(g, f"entry_{side}_attempts_used")
                if getattr(g, f"entry_{side}_technical_loss"):
                    parts.append("пропуск")
                    started = True
                elif used is None:
                    done_all = False
                    started = started or bool(getattr(g, f"entry_{side}_guesses"))
                else:
                    parts.append(str(used) if getattr(g, f"entry_{side}_solved") else "X")
                    started = True
            if not started:
                continue
            text = (" · ".join(parts) + ("/6" if "пропуск" not in parts else "")) if parts else "играет"
            if not done_all:
                text = "играет" if not parts else f"{text} · играет"
            results.append({
                "callsign": by_id[entry_id].callsign, "done": done_all, "text": text,
                "history": history,
                "at": _iso_utc(getattr(games[-1], f"entry_{side}_finished_at") if done_all else getattr(games[-1], f"entry_{side}_started_at")),
            })
    return results, round_label or "сегодня игр нет", playing


async def _single_marathon_results(session: AsyncSession, tournament: Tournament, entries: list) -> list[dict]:
    """Детали для окна «Все результаты» по общему или личному слову."""
    words = {w.entry_id: w for w in await crud.list_daily_words(session, tournament.id) if w.day_number == 1}
    attempts = {(a.entry_id, a.daily_word_id): a for a in await crud.list_attempts_for_tournament(session, tournament.id)}
    names = {t.id: t.name for t in await teams.list_teams(session, tournament.id)} if tournament.teams_enabled else {}
    results = []
    for entry in entries:
        word = words.get(entry.id if tournament.individual_words else None)
        if word is None:
            continue
        attempt = attempts.get((entry.id, word.id))
        if attempt is None or not (attempt.guesses or attempt.attempts_used):
            continue
        row = _word_result(entry, word, attempt)
        if entry.team_id in names:
            row["team_name"] = names[entry.team_id]
        results.append(row)
    return results


async def _marathon_results(session: AsyncSession, tournament: Tournament) -> tuple[list[dict], set[int]]:
    """Результаты марафона по таблице розыгрыша (в неё входят и отключённые игроки с набранными результатами).
    Возвращает (результаты, id участий в таблице). rank — место в таблице у прошедших все слова."""
    standings = await marathon.compute_standings(session, tournament)
    count = standings["words_count"]
    histories = {}
    if count > 1 and standings["rows"]:
        words = {w.id: w for w in await crud.list_daily_words(session, tournament.id) if w.day_number <= count}
        attempts = [a for a in await crud.list_attempts_for_tournament(session, tournament.id)
                    if a.daily_word_id in words]
        for attempt in sorted(attempts, key=lambda a: words[a.daily_word_id].day_number):
            word = words[attempt.daily_word_id]
            if word.entry_id == (attempt.entry_id if tournament.individual_words else None):
                histories.setdefault(attempt.entry_id, []).extend(_attempt_history(attempt, word.word, f"Слово {word.day_number}"))
    results, listed = [], set()
    for pos, row in enumerate(standings["rows"]):
        done = row["finished_all"]
        listed.add(row["entry_id"])
        results.append({
            "callsign": row["callsign"], "done": done, "at": None,
            "history": histories.get(row["entry_id"], []),
            "text": f"{row['words_done']}/{count} слов · {row['total_attempts']} поп." if not done else f"все слова · {row['score']} оч.",
            "rank": pos if done else UNFINISHED_RANK - row["words_done"],
        })
    return results, listed


async def _tiebreak_results(session: AsyncSession, tournament: Tournament, entries: list) -> tuple[list[dict], str, int]:
    """Незавершённые раунды тай-брейка: у каждого участника своё слово (в командном — личное)."""
    by_id = {e.id: e for e in entries}
    results, playing, current = [], 0, None
    for r in await crud.list_tiebreak_rounds(session, tournament.id):
        if r.completed:
            continue
        current = r.round_number if current is None else max(current, r.round_number)
        for p in await crud.list_tiebreak_participants(session, r.id):
            if p.entry_id not in by_id:
                continue
            playing += 1
            attempt = await crud.get_attempt(session, p.entry_id, p.daily_word_id or r.daily_word_id)
            if attempt is None or not (attempt.guesses or attempt.attempts_used):
                continue
            done = _finished(attempt)
            word = await session.get(DailyWord, attempt.daily_word_id)
            results.append({
                "callsign": by_id[p.entry_id].callsign, "done": done,
                "text": _attempt_text(attempt) if done else "играет",
                "at": _iso_utc(attempt.finished_at if done else attempt.started_at),
                "duration": _duration(attempt), "entry_id": p.entry_id, "word_id": p.daily_word_id or r.daily_word_id,
                "history": _attempt_history(attempt, word.word if word else None),
            })
    return results, (f"раунд {current}" if current else "нет активных раундов"), playing


def _attempts_summary(results: list[dict], past: bool = False) -> dict:
    """Распределение по результатам: «3/6 — 4 игрока», «X/6 — 2», «играют — 17» (вместо списка имён).
    За прошедший день незакончившие — «не доиграли»."""
    counts: dict[str, int] = {}
    for r in results:
        if r["done"]:
            counts[r["text"]] = counts.get(r["text"], 0) + 1
    buckets = [{"label": label, "count": counts[label], "tone": "fail" if label.startswith("X") else "good"}
               for label in sorted(counts, key=lambda t: (t.startswith("X"), t))]
    playing = sum(1 for r in results if not r["done"])
    if playing:
        buckets.append({"label": "не доиграли" if past else "играют", "count": playing, "tone": "playing"})
    return {"buckets": buckets, "top": []}


def _marathon_summary(results: list[dict]) -> dict:
    finished = sorted((r for r in results if r["done"]), key=lambda r: r["rank"])
    buckets = []
    if finished:
        buckets.append({"label": "прошли все слова", "count": len(finished), "tone": "good"})
    if len(results) > len(finished):
        buckets.append({"label": "в процессе", "count": len(results) - len(finished), "tone": "playing"})
    return {"buckets": buckets, "top": [{"callsign": r["callsign"], "text": r["text"]} for r in finished[:TOP_SHOWN]]}


async def _upcoming_word(session: AsyncSession, tournament: Tournament) -> dict | None:
    """Слово на ближайший ещё не наступивший день — как GET /tournaments/{id}/words/upcoming."""
    if not mode_has(tournament.type, "daily_words"):
        return None
    next_day = max(day_number_for_date(tournament.start_date, today()), 0) + 1
    if tournament.duration_days is not None and next_day > tournament.duration_days:
        return None
    word = await crud.get_or_suggest_daily_word(session, tournament, next_day)
    return {
        "id": word.id, "day_number": word.day_number, "calendar_date": word.calendar_date.isoformat(),
        "word": word.word, "length": len(word.word), "status": word.status.value if hasattr(word.status, "value") else word.status,
    }


async def build_today(session: AsyncSession) -> list[dict]:
    cards = []
    for t in await crud.list_tournaments(session):
        if t.archived:
            continue
        status = effective_status(t)
        if status == TournamentStatus.finished:
            continue
        if status == TournamentStatus.draft and (t.start_date - today()).days > UPCOMING_DRAFT_DAYS:
            continue

        all_entries = await crud.list_entries(session, t.id)
        entries = [e for e in all_entries if e.active]
        results: list[dict] = []
        summary = None
        day = None  # номер сегодняшнего дня у режимов с общим словом дня
        bonuses: list[dict] = []  # уже открывавшиеся бонусные слова
        today_bonus = None
        label, playing = "", len(entries)
        if status == TournamentStatus.draft:
            label = f"старт {t.start_date.strftime('%d.%m')}"
            playing = 0
        elif t.type == TournamentType.marathon:
            results, listed = await _marathon_results(session, t)
            label = f"слов: {t.words_count}"
            # в таблице марафона есть и отключённые игроки с результатами — считаем и их, иначе «18 из 6»
            playing = len([e for e in all_entries if not e.hidden_from_standings and (e.active or e.id in listed)])
            summary = _marathon_summary(results)
            if t.words_count == 1 and listed:
                results = await _single_marathon_results(session, t, [e for e in all_entries if e.id in listed])
        elif t.type == TournamentType.knockout or status == TournamentStatus.playoff:
            results, label, playing = await _bracket_results(session, t, entries)
            if t.type == TournamentType.championship:
                label = f"плей-офф · {label}"  # у «На вылет» режим и так назван в карточке
        elif t.type == TournamentType.tiebreak or status == TournamentStatus.tiebreak:
            results, label, playing = await _tiebreak_results(session, t, entries)
            if t.type == TournamentType.championship:
                label = f"тай-брейк · {label}"
        else:
            results, label, day = await _daily_results(session, t, entries)
            summary = _attempts_summary(results)
            if day is not None:
                bonuses = _opened_bonuses(t, day)
                if t.type == TournamentType.standard and bonuses and bonuses[-1]["opening_day"] == day:
                    data = await build_bonus(session, t, bonuses[-1]["number"])
                    today_bonus = {k: data[k] for k in ("bonus", "unlocked", "done", "solved", "in_progress", "results")}

        done = sum(1 for r in results if r["done"])
        results.sort(key=lambda r: (not r["done"], r.get("rank", 0), r["at"] or "~", r["callsign"].lower()))
        attention = []
        if t.paused:
            attention.append("розыгрыш приостановлен")
        if not entries:
            attention.append("нет подключённых игроков")
        cards.append({
            "id": t.id, "title": t.title, "type": t.type.value, "status": status.value, "paused": bool(t.paused),
            "label": label, "day": day, "bonuses": bonuses, "players_total": playing, "done": done, "in_progress": len(results) - done,
            "today_bonus": today_bonus,
            "results": results, "summary": summary, "next_word": await _upcoming_word(session, t), "attention": attention,
        })
    return cards

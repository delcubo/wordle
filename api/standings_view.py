"""
Собирает данные из БД в форму, которую понимает чистая логика в api/scoring.py,
и строит итоговую таблицу для админ-панели (лидерборд + таблица по дням с флагами).
"""
from sqlalchemy.ext.asyncio import AsyncSession

from api.models import Tournament, TournamentType, Attempt
from api import crud, bonus
from api.scoring import build_standings, ParticipantDayResult, StandingsRow
from api.tournament_time import today, day_number_for_date


async def compute_standings(
    session: AsyncSession, tournament: Tournament, max_day: int | None = None,
    apply_tie_resolutions: bool = True,
) -> list[StandingsRow]:
    """
    max_day — ограничивает таблицу днями 1..max_day (используется для
    копируемой/скачиваемой таблицы "по итогам последнего завершённого дня" —
    см. admin.py::get_standings — чтобы не давать преимущество тем, кто уже
    сыграл сегодня, пока остальные ещё нет; None — обычная полная таблица,
    как для live-панели админа).

    Порядок мест по итогам тай-брейка (tournament.tie_resolutions) применяется
    только к итоговой таблице (max_day=None) и только если не отключён —
    apply_tie_resolutions=False нужен, чтобы увидеть сами ничьи при их разборе.
    """
    all_entries = [e for e in await crud.list_entries(session, tournament.id) if not e.hidden_from_standings]
    daily_words = await crud.list_daily_words(session, tournament.id)
    attempts = await crud.list_attempts_for_tournament(session, tournament.id)

    daily_word_by_id = {dw.id: dw for dw in daily_words}
    attempts_by_entry_and_day: dict[int, dict[int, Attempt]] = {}
    for a in attempts:
        dw = daily_word_by_id.get(a.daily_word_id)
        if dw is None:
            continue
        attempts_by_entry_and_day.setdefault(a.entry_id, {})[dw.day_number] = a

    last_day = tournament.duration_days if max_day is None else min(max_day, tournament.duration_days)

    # Пока участник ни разу не отгадывал слово (ни одной попытки ни за один
    # учитываемый день), в таблице его вообще нет — не показываем строку из
    # одних красных флагов тому, кто просто ещё не начал играть. Как только
    # он сыграл хотя бы один такой день, строка появляется целиком, включая
    # пропуски за более ранние (уже прошедшие) дни, которые он действительно
    # пропустил.
    entries = [
        e for e in all_entries
        if any(day <= last_day for day in attempts_by_entry_and_day.get(e.id, {}))
    ]

    current_day = day_number_for_date(tournament.start_date, today())

    daily_results: dict[int, dict[int, ParticipantDayResult]] = {}
    for day_number in range(1, last_day + 1):
        daily_results[day_number] = {}
        # Сегодняшний день ещё не закончился (дедлайн — начало следующего дня),
        # а будущие дни ещё не наступили вовсе — непройденный день считается
        # пропуском (и отмечается флагом) только если он уже полностью прошёл.
        pending = day_number >= current_day
        for p in entries:
            # до регистрации участника прошедший день всё равно считается
            # пропущенным (played=False) — по вашим правилам оба случая
            # (не успел подключиться / просто не сыграл) рисуются одинаково.
            attempt = attempts_by_entry_and_day.get(p.id, {}).get(day_number)
            if attempt is None:
                daily_results[day_number][p.id] = ParticipantDayResult(
                    p.id, p.callsign, played=False, points=None, not_played_yet=pending
                )
            else:
                # день "сыгран", только если попытка завершена (угадано или
                # исчерпаны все 6 попыток) — незавершённая попытка в моменте
                # ещё не должна попадать в таблицу как результат дня.
                finished = attempt.solved or attempt.attempts_used >= 6
                if finished:
                    daily_results[day_number][p.id] = ParticipantDayResult(
                        p.id, p.callsign, played=True, points=attempt.points,
                        admin_note=attempt.admin_note, guesses=attempt.guesses,
                    )
                else:
                    daily_results[day_number][p.id] = ParticipantDayResult(
                        p.id, p.callsign, played=False, points=None,
                        not_played_yet=pending, guesses=attempt.guesses,
                    )

    entry_dicts = [{"id": e.id, "callsign": e.callsign} for e in entries]
    resolutions = None
    if apply_tie_resolutions and max_day is None and tournament.tie_resolutions:
        resolutions = [r["entry_ids"] for r in tournament.tie_resolutions]
    # бонусные слова: очки сыгранных входят в итог; в снимке «по итогам дня» — только бонусы,
    # день открытия которых уже вошёл в таблицу
    bonus_cells: dict[int, list[dict]] = {}
    if bonus.bonus_slots(tournament):
        for entry_id, cells in (await bonus.compute_states(session, tournament, entries)).items():
            bonus_cells[entry_id] = [
                c if c["opening_day"] <= last_day else {**c, "state": "future", "points": None, "guesses": []}
                for c in cells
            ]
    # «Вылетел» — только Стандартный режим (у чемпионата места питают сетку плей-офф)
    eliminated_ids = {e.id for e in entries if e.eliminated and not e.active} if tournament.type == TournamentType.standard else set()
    return build_standings(
        entry_dicts, daily_results, last_day, tie_resolutions=resolutions, bonus_cells=bonus_cells,
        eliminated_ids=eliminated_ids,
    )

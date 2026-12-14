"""
Чистая логика подсчёта очков, мест и таблицы по дням — без обращений к БД,
чтобы было легко тестировать и переиспользовать (и в API, и при генерации
изображения таблицы, и в тестах).
"""
from dataclasses import dataclass, field


def calculate_points(attempts_used: int | None, solved: bool, scoring_rules: dict) -> int:
    """
    attempts_used: число использованных попыток (1..6), либо None если участник
    не играл в этот день (это отдельно обрабатывается как пропуск, а не как 0 очков
    за игру — семантически разные вещи, хотя итоговое число очков одинаковое).
    scoring_rules: {"1": 10, "2": 5, "3": 4, "4": 3, "5": 2, "6": 1}
    """
    if not solved or attempts_used is None:
        return 0
    return int(scoring_rules.get(str(attempts_used), 0))


@dataclass
class ParticipantDayResult:
    participant_id: int
    callsign: str
    played: bool          # делал ли попытку в этот день
    points: int | None    # None означает "пропуск" (флаг), не 0
    admin_note: str | None = None  # заполнено, только если результат дня скорректирован админом вручную
    not_played_yet: bool = False  # день ещё не наступил/не закончился — это не пропуск, флаг не нужен
    guesses: list = field(default_factory=list)  # введённые слова — для просмотра админом


@dataclass
class StandingsRow:
    participant_id: int
    callsign: str
    total_points: int
    place: str             # "1", "2-3" и т.п. — уже с учётом дележа мест
    daily: list[ParticipantDayResult] = field(default_factory=list)
    # Место определено тай-брейком, а не очками (см. tie_resolutions в
    # build_standings) — в таблице помечается звёздочкой.
    tie_resolved: bool = False
    # Бонусные слова (api/bonus.py): по ячейке на бонус — {number, opening_day, state, points, guesses};
    # очки сыгранных бонусов уже входят в total_points.
    bonus: list[dict] = field(default_factory=list)
    # Вылетел (см. TournamentEntry.eliminated): строка стоит на своём месте по очкам, но без номера места
    # (place == ELIMINATED_PLACE), и места остальных её «перепрыгивают».
    eliminated: bool = False
    skipped_days: int = 0


# Метка места у вылетевшего. Нарочно не дефис: код тай-брейков узнаёт ничьи по «-» в place («2-3»).
ELIMINATED_PLACE = "—"


def ranked_by_skips(rows: list[StandingsRow]) -> bool:
    skips_by_score: dict[int, int] = {}
    for row in rows:
        if row.eliminated:
            continue
        if skips_by_score.setdefault(row.total_points, row.skipped_days) != row.skipped_days:
            return True
    return False


def build_standings(
    participants: list[dict],       # [{"id":..,"callsign":..}]
    daily_results: dict[int, dict[int, ParticipantDayResult]],
    # daily_results[day_number][participant_id] = ParticipantDayResult
    total_days: int,
    tie_resolutions: list[list[int]] | None = None,
    bonus_cells: dict[int, list[dict]] | None = None,   # bonus_cells[participant_id] = ячейки бонусов
    eliminated_ids: set[int] | None = None,             # id вылетевших: без номера места, остальные их «перепрыгивают»
) -> list[StandingsRow]:
    """
    Строит итоговую таблицу: сумма очков по всем дням + список по дням (с флагами
    для пропущенных). Дни, где участник не играл (в т.ч. до регистрации), помечаются
    played=False, что рендерится как флаг, а не как 0.

    Места с учётом равенства очков: при равной сумме очков выше становится
    участник с меньшим числом пропусков (played=False дней) — это основной
    тай-брейк таблицы. Только при полном совпадении и очков, и пропусков
    участники делят место в формате "2-3" (диапазон), следующий участник
    получает место сразу после диапазона (competition ranking).

    tie_resolutions — окончательный порядок для групп с общим местом по итогам
    тай-брейка (см. пункт бэклога): список упорядоченных списков id участников,
    лучший первым. Порядок применяется, только если состав группы (равные очки и
    пропуски) в точности совпадает с одним из списков; тогда каждый получает своё
    место (2 и 3 вместо "2-3") и флаг tie_resolved. Устаревший список (состав
    группы изменился) просто игнорируется.

    Вылетевшие (eliminated_ids) в расстановке мест не участвуют: места считаются только среди остальных
    (1, 2, 3 … без дыр), а строка вылетевшего вставляется по его очкам и пропускам — после всех, кто
    не хуже его, — с place == ELIMINATED_PLACE.
    """
    out_ids = eliminated_ids or set()
    resolution_by_set = {frozenset(ids): list(ids) for ids in (tie_resolutions or [])}
    totals: dict[int, int] = {}
    skips: dict[int, int] = {}
    for p in participants:
        pid = p["id"]
        total = 0
        skip_count = 0
        for day in range(1, total_days + 1):
            result = daily_results.get(day, {}).get(pid)
            if result and result.played and result.points is not None:
                total += result.points
            elif not (result and result.not_played_yet):
                skip_count += 1
        for cell in (bonus_cells or {}).get(pid, []):
            if cell["state"] == "played" and cell["points"] is not None:
                total += cell["points"]  # бонусные очки идут в общую сумму, на пропуски не влияют
        totals[pid] = total
        skips[pid] = skip_count

    # сортировка по убыванию очков, при равенстве — по возрастанию числа пропусков
    def _key(p):
        return (-totals[p["id"]], skips[p["id"]])

    def _make_row(p, place: str, tie_resolved: bool, eliminated: bool = False) -> StandingsRow:
        pid = p["id"]
        daily_list = []
        for day in range(1, total_days + 1):
            result = daily_results.get(day, {}).get(pid)
            daily_list.append(result if result is not None else ParticipantDayResult(pid, p["callsign"], played=False, points=None))
        return StandingsRow(
            participant_id=pid, callsign=p["callsign"], total_points=totals[pid], place=place, daily=daily_list,
            skipped_days=skips[pid],
            tie_resolved=tie_resolved, bonus=list((bonus_cells or {}).get(pid, [])), eliminated=eliminated,
        )

    ordered = sorted((p for p in participants if p["id"] not in out_ids), key=_key)
    out_participants = sorted((p for p in participants if p["id"] in out_ids), key=lambda p: (*_key(p), p["callsign"].lower()))

    # вычисление мест с дележом (competition ranking: 1,2,2,4) — делят место
    # только участники с одинаковыми и очками, и числом пропусков
    rows: list[StandingsRow] = []
    i = 0
    while i < len(ordered):
        j = i
        while (
            j + 1 < len(ordered)
            and totals[ordered[j + 1]["id"]] == totals[ordered[i]["id"]]
            and skips[ordered[j + 1]["id"]] == skips[ordered[i]["id"]]
        ):
            j += 1
        if i == j:
            place_label = str(i + 1)
        else:
            place_label = f"{i + 1}-{j + 1}"

        members = ordered[i:j + 1]
        resolved_order = None
        if j > i:
            resolved_order = resolution_by_set.get(frozenset(p["id"] for p in members))
        if resolved_order is not None:
            by_id = {p["id"]: p for p in members}
            members = [by_id[pid] for pid in resolved_order]

        for offset, p in enumerate(members):
            rows.append(_make_row(p, str(i + 1 + offset) if resolved_order is not None else place_label, resolved_order is not None))
        i = j + 1

    # вылетевшие — на своё место по очкам: перед первым, кто строго хуже (rows идут по неубыванию ключа)
    for p in out_participants:
        at = next((n for n, r in enumerate(rows) if _key({"id": r.participant_id}) > _key(p)), len(rows))
        rows.insert(at, _make_row(p, ELIMINATED_PLACE, False, eliminated=True))

    return rows


def groups_needing_tiebreak(rows: list[StandingsRow], playoff_cutoff: int) -> list[list[StandingsRow]]:
    """
    Находит группы участников, которым нужен тай-брейк — то есть тех, кто делит
    место в таблице (row.place вида "2-3"), а значит уже совпал и по очкам,
    и по числу пропусков (см. build_standings):
    - любая группа с дележом места ВНУТРИ топ-N (нужна для правильного посева)
    - группа на границе топ-N (от которой зависит, кто попадает в плей-офф)

    playoff_cutoff — то самое N (например, 16).
    Возвращает список групп (каждая группа — список StandingsRow с одинаковым total_points).
    """
    groups: list[list[StandingsRow]] = []
    seen_places = set()
    for row in rows:
        if row.place in seen_places:
            continue
        seen_places.add(row.place)
        if "-" not in row.place:
            continue  # без дележа — тай-брейк не нужен
        group = [r for r in rows if r.place == row.place]
        # группа релевантна, если хотя бы один участник группы имеет ранг <= cutoff
        # (т.е. группа либо целиком внутри топ-N, либо пересекает границу)
        start_rank = int(row.place.split("-")[0])
        if start_rank <= playoff_cutoff:
            groups.append(group)
    return groups

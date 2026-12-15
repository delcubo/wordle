"""Посев на вылет. Предпросмотр и утверждение используют одну раскладку."""
from hashlib import sha256
import json

from sqlalchemy import select

from api import bracket, crud, marathon, standings_view
from api.models import Tournament, TournamentEntry, TournamentStatus, TournamentType
from api.tournament_time import day_number_for_date, effective_status, today


def eligible(source):
    if not source or source.type not in (TournamentType.standard, TournamentType.marathon):
        return False
    return effective_status(source) == TournamentStatus.finished or (
        source.type == TournamentType.standard and source.duration_days is not None
        and day_number_for_date(source.start_date, today()) > source.duration_days
    )


def slots(size):
    """Номера посева в соседних парах. Номера сверх числа участников пусты."""
    order = [1, 2]
    while len(order) < size:
        total = 2 * len(order) + 1
        order = [p for i, n in enumerate(order)
                 for p in ((total - n, n) if i % 2 else (n, total - n))]
    return [sorted(order[i:i+2]) for i in range(0, size, 2)]


async def candidates(session, target, source_id):
    if not target or target.type != TournamentType.knockout or target.archived or target.status in (
        TournamentStatus.finished, TournamentStatus.playoff
    ) or await crud.list_playoff_matches(session, target.id):
        raise ValueError("Для посева нужен розыгрыш «На вылет» без готовой сетки.")
    if target.start_date < today():
        raise ValueError("Дата первого раунда уже прошла. Измените дату начала розыгрыша.")
    entries = await crud.list_entries(session, source_id or target.id)
    by_id = {e.id: e for e in entries}
    if source_id is None:
        ranking = [(e.id, None) for e in entries if e.active]
    else:
        source = await crud.get_tournament(session, source_id)
        if not eligible(source):
            raise ValueError("Выберите завершённый Стандартный розыгрыш или Марафон.")
        if source.type == TournamentType.standard:
            rows = await standings_view.compute_standings(session, source)
            ranking = [(r.participant_id, r.place) for r in rows if not r.eliminated]
        else:
            table = await marathon.compute_standings(session, source, generate_missing=False)
            ranking = [(r["entry_id"], r["place"]) for r in table["rows"]]
    players = [dict(id=i, callsign=by_id[i].callsign, place=p) for i, p in ranking]
    snapshot = sorted((p["id"], p["place"], p["callsign"], by_id[p["id"]].user_id) for p in players)
    version = sha256(json.dumps(snapshot).encode()).hexdigest()
    layouts = {2**k: slots(2**k) for k in range(1, (len(players)-1).bit_length()+1)}
    return dict(players=players, version=version, layouts=layouts), by_id


async def apply(session, target_id, request):
    target = await session.scalar(select(Tournament).where(Tournament.id == target_id).with_for_update())
    data, entries = await candidates(session, target, request.source_id)
    if request.version != data["version"]:
        raise ValueError("Состав или места изменились. Обновите предварительную сетку.")
    ids = request.entry_ids
    pool = {p["id"] for p in data["players"]}
    if len(ids) < 2 or len(set(ids)) != len(ids) or not set(ids) <= pool:
        raise ValueError("Проверьте состав участников и отсутствие повторов.")
    if request.source_id is None and set(ids) != pool:
        raise ValueError("В жеребьёвке участвуют все подключённые игроки.")
    size = 1 << (len(ids)-1).bit_length()
    if size != target.bracket_size and any((target.word_plan or {}).get(k) for k in ("playoff", "playoff_games")):
        raise ValueError("Размер сетки изменится. Сначала сбросьте настройки игр и длин слов по стадиям.")
    if size < 4 and target.third_place_match:
        raise ValueError("Для игры за третье место нужна сетка минимум на четыре места.")
    if request.source_id is not None and not request.accept_ties:
        players = data["players"]
        for cut in (size - len(ids), len(ids)):
            if 0 < cut < len(players) and players[cut-1]["place"] == players[cut]["place"]:
                raise ValueError("Подтвердите порядок игроков с общим местом на границе посева или отбора.")
    roster = await crud.list_entries(session, target_id)
    existing = {e.user_id: e for e in roster}
    selected = [entries[i] for i in ids]
    users = {e.user_id for e in selected}
    if len(users) != len(ids):
        raise ValueError("Один игрок не может занять несколько мест в сетке.")
    extra = [e.callsign for e in roster if e.active and e.user_id not in users]
    if extra:
        raise ValueError("Сначала отключите участников вне сетки: " + ", ".join(extra))
    names = {e.callsign.casefold(): e.user_id for e in roster}
    seeded = []
    for player in selected:
        entry = existing.get(player.user_id)
        if entry and entry.callsign != player.callsign:
            raise ValueError(f"{player.callsign} уже подключён под позывным {entry.callsign}. Согласуйте позывные.")
        if not entry:
            if player.callsign.casefold() in names:
                raise ValueError(f"Позывной {player.callsign} уже занят.")
            entry = TournamentEntry(tournament_id=target_id, user_id=player.user_id,
                                    callsign=player.callsign, joined_on_day=1)
            session.add(entry)
            names[player.callsign.casefold()] = player.user_id
        entry.active = True
        entry.eliminated = False
        seeded.append(entry)
    target.bracket_size = size
    await session.flush()
    pairs = [(seeded[a-1].id, seeded[b-1].id if b <= len(ids) else None)
             for a, b in data["layouts"][size]]
    await bracket.set_knockout_round1(session, target, pairs)

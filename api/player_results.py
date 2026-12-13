"""Published result summaries for tournament participants."""

from sqlalchemy.ext.asyncio import AsyncSession

from api import bracket_game, crud, tiebreak
from api.models import PlayoffGame, Tournament, TournamentEntry, TournamentStatus, TournamentType
from api.schemas import PlayerResultMatch, PlayerResultRow, PlayerTournamentResults
from api.scoring import StandingsRow
from api.standings_view import compute_standings
from api.tournament_time import day_number_for_date, effective_status, today
from api.tournament_title import THIRD_PLACE_STAGE, bracket_stage_label


def _ranked_by_skips(rows: list[StandingsRow]) -> bool:
    skips_by_score: dict[int, int] = {}
    for row in rows:
        if row.eliminated:
            continue
        if skips_by_score.setdefault(row.total_points, row.skipped_days) != row.skipped_days:
            return True
    return False


async def build_player_results(
    session: AsyncSession, tournament: Tournament, entry: TournamentEntry,
) -> PlayerTournamentResults:
    standard_day = None
    if tournament.type == TournamentType.tiebreak:
        results = await _tiebreak_results(session, tournament, entry)
    elif tournament.type == TournamentType.knockout:
        results = PlayerTournamentResults(matches=await _matches(session, tournament, entry))
    else:
        standard_day = day_number_for_date(tournament.start_date, today())
        as_of_day = (
            max(0, min(standard_day - 1, tournament.duration_days))
            if tournament.player_results_period == "completed_day" else None
        )
        rows = await compute_standings(session, tournament, max_day=as_of_day) if as_of_day != 0 else []
        results = PlayerTournamentResults(
            as_of_day=as_of_day,
            ranked_by_skips=tournament.type == TournamentType.standard and _ranked_by_skips(rows),
            current_day=min(standard_day, tournament.duration_days) if standard_day > 0 else None,
            result_label="Очки",
            rows=[
                PlayerResultRow(
                    place=row.place, name=row.callsign,
                    result="Вылетел" if row.eliminated else str(row.total_points),
                    is_viewer=row.participant_id == entry.id,
                )
                for row in rows
            ],
        )
    results.finished = effective_status(tournament) == TournamentStatus.finished or (
        standard_day is not None and standard_day > tournament.duration_days
    )
    return results


def _playoff_score(game: PlayoffGame | None, side: str) -> str | None:
    if game is None or not bracket_game.game_done(game, side):
        return None
    if getattr(game, f"entry_{side}_technical_loss"):
        return "Пропуск"
    attempts = getattr(game, f"entry_{side}_attempts_used")
    return f"{attempts}/6" if getattr(game, f"entry_{side}_solved") else "X/6"


async def _matches(
    session: AsyncSession, tournament: Tournament, entry: TournamentEntry,
) -> list[PlayerResultMatch]:
    matches = await crud.list_playoff_matches(session, tournament.id)
    names = {participant.id: participant.callsign for participant in await crud.list_entries(session, tournament.id)}
    result = []
    current_date = today()
    for match in matches:
        started = (match.scheduled_date or tournament.start_date) <= current_date
        games = await crud.list_playoff_games(session, match.id) if started else []
        latest = next(
            (game for game in reversed(games) if bracket_game.game_done(game, "a") or bracket_game.game_done(game, "b")),
            None,
        )
        result.append(PlayerResultMatch(
            stage=bracket_stage_label(tournament.bracket_size, THIRD_PLACE_STAGE if match.is_third_place else match.round_number),
            game_number=latest.game_number if latest and (match.games_required or 1) > 1 else None,
            player_a=names.get(match.entry_a_id), player_b=names.get(match.entry_b_id),
            result_a=_playoff_score(latest, "a"), result_b=_playoff_score(latest, "b"),
            winner=names.get(match.winner_entry_id), is_viewer=entry.id in (match.entry_a_id, match.entry_b_id),
        ))
    return result


def _last_tiebreak_score(cells: list, team_mode: bool) -> str | None:
    for cell in reversed(cells):
        if cell is None:
            continue
        if team_mode:
            return cell["average"]
        if cell["solved"]:
            return f'{cell["attempts_used"]}/6'
        if cell["attempts_used"] >= 6:
            return "X/6"
    return None


async def _tiebreak_results(
    session: AsyncSession, tournament: Tournament, entry: TournamentEntry,
) -> PlayerTournamentResults:
    team_mode = crud.is_team_tiebreak(tournament)
    data = await (tiebreak.build_team_results if team_mode else tiebreak.build_results)(session, tournament)
    rows = [
        PlayerResultRow(
            place=tiebreak.shift_place(row["place"], tournament.first_place),
            name=row["name"] if team_mode else row["callsign"],
            result=_last_tiebreak_score(row["cells"], team_mode),
            is_viewer=row["team_id"] == entry.team_id if team_mode else row["entry_id"] == entry.id,
        )
        for row in data["rows"] if row["place"] is not None
    ]
    rows.sort(key=lambda row: (int(row.place.split("-")[0]), row.name.casefold()))
    return PlayerTournamentResults(
        name_label="Команда" if team_mode else "Игрок",
        result_label="Среднее за раунд" if team_mode else "Попытки", rows=rows,
    )

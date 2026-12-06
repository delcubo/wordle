"""
Личная статистика игрока по ВСЕМ его розыгрышам (блок «Моя статистика» на странице «Мои игры»).

Считаются только законченные игры: слово отгадано либо потрачены все 6 попыток. В статистику входят слова дня,
бонусные слова, слова марафона и тай-брейка (Attempt) и игры плей-офф (PlayoffGame). Не входят:
  - результаты, выставленные админом вручную (Attempt.admin_note) и технические поражения плей-офф — игрок
    эти игры не играл;
  - участия, скрытые из таблицы (TournamentEntry.hidden_from_standings) — так админ помечает тестовые участия.

  Успешных игр  = отгаданные слова / законченные игры, %
  В среднем попыток = среднее число попыток по отгаданным словам
  Всего отгадано слов = число отгаданных слов
"""
from sqlalchemy import select, or_
from sqlalchemy.ext.asyncio import AsyncSession

from api.models import Attempt, PlayoffGame, PlayoffMatch, TournamentEntry

MAX_ATTEMPTS = 6


async def compute_player_stats(session: AsyncSession, user_id: int) -> dict:
    entries = (await session.execute(
        select(TournamentEntry.id).where(
            TournamentEntry.user_id == user_id, TournamentEntry.hidden_from_standings.is_(False)
        )
    )).scalars().all()
    games = 0
    solved_attempts: list[int] = []  # число попыток каждого отгаданного слова
    if entries:
        rows = (await session.execute(
            select(Attempt.attempts_used, Attempt.solved).where(
                Attempt.entry_id.in_(entries),
                Attempt.admin_note.is_(None),
                or_(Attempt.solved.is_(True), Attempt.attempts_used >= MAX_ATTEMPTS),
            )
        )).all()
        for used, solved in rows:
            games += 1
            if solved:
                solved_attempts.append(used)

        matches = (await session.execute(
            select(PlayoffMatch.id, PlayoffMatch.entry_a_id, PlayoffMatch.entry_b_id).where(
                or_(PlayoffMatch.entry_a_id.in_(entries), PlayoffMatch.entry_b_id.in_(entries))
            )
        )).all()
        sides = {}  # match_id -> стороны ('a'/'b'), за которые играл этот игрок
        mine = set(entries)
        for match_id, a_id, b_id in matches:
            sides[match_id] = [s for s, eid in (("a", a_id), ("b", b_id)) if eid in mine]
        if sides:
            for game in (await session.execute(
                select(PlayoffGame).where(PlayoffGame.match_id.in_(list(sides)))
            )).scalars().all():
                for side in sides[game.match_id]:
                    if getattr(game, f"entry_{side}_technical_loss"):
                        continue
                    used = getattr(game, f"entry_{side}_attempts_used")
                    if used is None:
                        continue
                    games += 1
                    if getattr(game, f"entry_{side}_solved"):
                        solved_attempts.append(used)

    solved = len(solved_attempts)
    return {
        "games": games,
        "solved": solved,
        "success_percent": round(solved * 100 / games) if games else None,
        "avg_attempts": round(sum(solved_attempts) / solved, 1) if solved else None,
    }

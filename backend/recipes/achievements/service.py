from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from achievements.models import Achievement, UserAchievement
from models import ReactionAction, Recipe, RecipeReaction, UserPreferences

_DATA_FILE = Path(__file__).resolve().with_name("achievements.json")


def _load_achievements_data() -> list[dict[str, Any]]:
    with _DATA_FILE.open("r", encoding="utf-8") as f:
        data = json.load(f)
    if not isinstance(data, list):
        raise ValueError("achievements.json должен содержать JSON-массив")
    return data


async def seed_achievements(session: AsyncSession) -> None:
    """Синхронизирует справочник достижений из achievements.json с таблицей achievements."""
    items = _load_achievements_data()
    if not items:
        return

    rows = [
        {
            "code": item["code"],
            "title": item["title"],
            "description": item["description"],
            "icon_url": item["icon_url"],
            "metric_type": item["metric_type"],
            "action": item.get("action"),
            "tag": item.get("tag"),
            "target_count": int(item.get("target_count", 1)),
            "sort_order": int(item.get("sort_order", 0)),
        }
        for item in items
    ]

    stmt = pg_insert(Achievement).values(rows)
    stmt = stmt.on_conflict_do_update(
        index_elements=[Achievement.code],
        set_={
            "title": stmt.excluded.title,
            "description": stmt.excluded.description,
            "icon_url": stmt.excluded.icon_url,
            "metric_type": stmt.excluded.metric_type,
            "action": stmt.excluded.action,
            "tag": stmt.excluded.tag,
            "target_count": stmt.excluded.target_count,
            "sort_order": stmt.excluded.sort_order,
        },
    )
    await session.execute(stmt)
    await session.commit()


async def _get_user_metrics(
    session: AsyncSession, user_id: str
) -> dict[tuple[str, str | None, str | None], int]:
    """Возвращает счётчики метрик пользователя: {(metric_type, action, tag): count}."""
    metrics: dict[tuple[str, str | None, str | None], int] = {
        ("registration", None, None): 1,
    }

    diets = (
        await session.execute(
            select(UserPreferences.diets).where(UserPreferences.user_id == user_id)
        )
    ).scalar_one_or_none()
    # first_diet: target_count=1 — открывается, если выбрана хотя бы одна диета
    metrics[("diet", None, None)] = len([d for d in (diets or []) if d])

    action_counts_rows = (
        await session.execute(
            select(RecipeReaction.action, func.count(RecipeReaction.id))
            .where(RecipeReaction.user_id == user_id)
            .group_by(RecipeReaction.action)
        )
    ).all()

    for action_val, cnt in action_counts_rows:
        action_name = (
            action_val.value if isinstance(action_val, ReactionAction) else str(action_val)
        )
        metrics[(action_name, None, None)] = int(cnt)

    tag_rows = (
        await session.execute(
            select(RecipeReaction.action, Recipe.tags)
            .join(Recipe, Recipe.id == RecipeReaction.recipe_id)
            .where(RecipeReaction.user_id == user_id)
        )
    ).all()

    tag_counters: dict[tuple[str, str], int] = {}
    for action_val, recipe_tags in tag_rows:
        if not recipe_tags:
            continue
        action_name = (
            action_val.value if isinstance(action_val, ReactionAction) else str(action_val)
        )
        for tag in set(recipe_tags):
            key = (action_name, str(tag))
            tag_counters[key] = tag_counters.get(key, 0) + 1

    for (action_name, tag_name), cnt in tag_counters.items():
        metrics[("tag_reaction", action_name, tag_name)] = cnt

    return metrics


async def get_user_achievements(
    session: AsyncSession, user_id: str
) -> list[dict[str, Any]]:
    """Проверяет новые достижения пользователя и возвращает актуальный список."""
    achievements = (
        await session.execute(
            select(Achievement).order_by(Achievement.sort_order.asc(), Achievement.id.asc())
        )
    ).scalars().all()

    if not achievements:
        return []

    existing_unlocked_ids = set(
        (
            await session.execute(
                select(UserAchievement.achievement_id).where(
                    UserAchievement.user_id == user_id
                )
            )
        ).scalars().all()
    )

    metrics = await _get_user_metrics(session, user_id)
    newly_unlocked_ids: list[int] = []

    for ach in achievements:
        if ach.id in existing_unlocked_ids:
            continue

        current_val = metrics.get((ach.metric_type, ach.action, ach.tag), 0)
        if current_val >= ach.target_count:
            newly_unlocked_ids.append(ach.id)
            existing_unlocked_ids.add(ach.id)

    if newly_unlocked_ids:
        insert_rows = [
            {"user_id": user_id, "achievement_id": ach_id}
            for ach_id in newly_unlocked_ids
        ]
        stmt = pg_insert(UserAchievement).values(insert_rows).on_conflict_do_nothing(
            index_elements=["user_id", "achievement_id"]
        )
        await session.execute(stmt)
        await session.commit()

    return [
        {
            "id": ach.id,
            "code": ach.code,
            "title": ach.title,
            "description": ach.description,
            "icon_url": ach.icon_url,
            "is_unlocked": ach.id in existing_unlocked_ids,
        }
        for ach in achievements
    ]
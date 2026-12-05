"""Адаптер рекомендательной системы Войтовой к выдаче /next.

Её код (recommender_system.recommender) не меняем: отсюда собираем
RecipeItem / UserState из наших рецептов, предпочтений, реакций и показов
и вызываем RecipeRecommender.next_recipe. Состояние в её объект не копим —
каждый запрос собираем заново (так работает с несколькими воркерами).
"""

from __future__ import annotations

from collections.abc import Sequence

from recommender_system.recommender import RecipeItem, RecipeRecommender, UserState

# Один движок на процесс: у него нет пользовательского состояния, только коэффициенты.
_engine = RecipeRecommender()


def items_from_recipes(recipes: Sequence[object]) -> list[RecipeItem]:
    """Рецепты из БД (или любые объекты с теми же полями) -> список RecipeItem."""
    items: list[RecipeItem] = []
    for recipe in recipes:
        items.append(
            RecipeItem(
                recipe_id=recipe.id,
                title=recipe.title,
                tags=list(recipe.tags or []),
                forbidden=list(recipe.forbidden or []),
                religions=list(recipe.religions or []),
            )
        )
    return items


def _apply_reaction_weights(
    user: UserState,
    *,
    fav_ids: Sequence[int] = (),
    liked_ids: Sequence[int] = (),
    disliked_ids: Sequence[int] = (),
    known_items: Sequence[RecipeItem] = (),
) -> None:
    """Начисляет веса тегов по реакциям пользователя в порядке приоритета."""
    user.tag_weights.clear()
    by_id = {item.recipe_id: item for item in known_items}

    for recipe_id in fav_ids:
        item = by_id.get(recipe_id)
        if item is not None:
            _engine.register_reaction(user, item, "favorite")
    #
    for recipe_id in liked_ids:
        item = by_id.get(recipe_id)
        if item is not None:
            _engine.register_reaction(user, item, "like")

    for recipe_id in disliked_ids:
        item = by_id.get(recipe_id)
        if item is not None:
            _engine.register_reaction(user, item, "dislike")


def build_user_state(
    *,
    allergies: Sequence[str] = (),
    religions_and_diets: Sequence[str] = (),
    liked_ids: Sequence[int] = (),
    disliked_ids: Sequence[int] = (),
    favorite_ids: Sequence[int] = (),
    seen_history: Sequence[int] = (),
    known_items: Sequence[RecipeItem] = (),
) -> UserState:
    """UserState для её скорера: аллергии/диеты, история показов, веса тегов из реакций.

    Избранное учитывается отдельно через action="favorite" со своим шагом веса.
    Если рецепт и в избранном, и в дизлайках, побеждает дизлайк (как более жёсткая оценка).
    Каждую реакцию по рецепту применяем один раз без пересечений между списками.
    """
    disliked_set = {int(x) for x in dict.fromkeys(disliked_ids)}

    fav_clean = [int(x) for x in dict.fromkeys(favorite_ids) if int(x) not in disliked_set]
    fav_set = set(fav_clean)

    liked_clean = [
        int(x)
        for x in dict.fromkeys(liked_ids)
        if int(x) not in disliked_set and int(x) not in fav_set
    ]
    liked_set = set(liked_clean)

    user = UserState(
        allergies=set(allergies),
        religions_and_diets=set(religions_and_diets),
        seen_history=[int(x) for x in seen_history],
        disliked_ids=disliked_set,
        favorite_ids=fav_set,
        liked_ids=liked_set,
    )
    _apply_reaction_weights(
        user,
        fav_ids=fav_clean,
        liked_ids=liked_clean,
        disliked_ids=disliked_set,
        known_items=known_items,
    )
    return user


def least_recent_recipe_id(
    candidates: Sequence[RecipeItem],
    seen_history: Sequence[int],
) -> int | None:
    """Самый давно показанный из кандидатов."""
    if not candidates:
        return None
    last_pos: dict[int, int] = {}
    for index, recipe_id in enumerate(seen_history):
        last_pos[recipe_id] = index
    return min(candidates, key=lambda item: last_pos.get(item.recipe_id, -1)).recipe_id


def recommend_recipe_id(
    candidates: Sequence[RecipeItem],
    user: UserState,
    excluded_recipe_ids: Sequence[int] = (),
) -> int | None:
    """Следующий рецепт её алгоритмом. None — подходящих не осталось.

    excluded_recipe_ids — уже показанные гостю: пока среди кандидатов есть
    не показанные, возвращаем только из них; если остались только показанные —
    берём самый давно показанный (цикл), а не ошибку и не пустой ответ.
    """
    excluded_set = set(excluded_recipe_ids)
    fresh = [item for item in candidates if item.recipe_id not in excluded_set]
    if fresh:
        picked = _engine.next_recipe(list(fresh), user)
        return None if picked is None else picked.recipe_id
    if not candidates:
        return None
    # все уже показывали — берём самый давний, как обещает комментарий выше
    history = user.seen_history if user.seen_history else excluded_recipe_ids
    return least_recent_recipe_id(candidates, history)


import random
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Iterable


@dataclass
class RecipeItem:
    recipe_id: int
    title: str
    tags: list[str]
    forbidden: list[str]
    religions: list[str]


@dataclass
class UserState:
    allergies: set[str] = field(default_factory=set)
    religions_and_diets: set[str] = field(default_factory=set)
    tag_weights: dict[str, float] = field(default_factory=lambda: defaultdict(float))
    seen_history: list[int] = field(default_factory=list)
    disliked_ids: set[int] = field(default_factory=set)
    favorite_ids: set[int] = field(default_factory=set)
    liked_ids: set[int] = field(default_factory=set)

    def __post_init__(self) -> None:
        self.allergies = {x.strip().lower() for x in self.allergies if x and x.strip()}
        self.religions_and_diets = {
            x.strip().lower() for x in self.religions_and_diets if x and x.strip()
        }
        normalized: defaultdict[str, float] = defaultdict(float)
        for tag, weight in self.tag_weights.items():
            key = tag.strip().lower()
            if key:
                normalized[key] += float(weight)
        self.tag_weights = normalized
        self.seen_history = [int(x) for x in self.seen_history]
        self.disliked_ids = {int(x) for x in self.disliked_ids}
        self.favorite_ids = {int(x) for x in self.favorite_ids}
        self.liked_ids = {int(x) for x in self.liked_ids}


class RecipeRecommender:
    """Реализация рекомендательной системы

    Реализует фильтр по основным ограничениям/предпочтениям пользователя,
    учитывает веса тегов, схожесть с лайками и избранным, а также защиту от повторов.

    Args:
        base_tag_score: базовый балл для каждого тега (по умолчанию 2.0)
        like_step: шаг прибавки к весу тега при лайке (по умолчанию 0.9)
        favorite_step: шаг прибавки к весу тега при добавлении в избранное (по умолчанию 1.6)
        dislike_step: шаг изменения веса тега при дизлайке (по умолчанию -0.45)
        skip_step: шаг изменения веса тега при пропуске (по умолчанию -0.15)
        min_tag_delta: нижний порог изменения веса тега (по умолчанию -1.5)
        max_tag_delta: верхний порог изменения веса тега (по умолчанию 5.0)
        history_window: размер окна недавних показов для штрафа за свежесть (по умолчанию 7)
        recency_step_penalty: множитель штрафа за недавний показ рецепта (по умолчанию 0.85)
        similarity_weight: вес бонуса за схожесть тегов с лайками и избранным (по умолчанию 1.35)
        exploration_rate: вероятность редкого выбора варианта из топа для разнообразия (по умолчанию 0.01)
        max_history_len: максимальная длина хранимой истории показов (по умолчанию 300)
    """

    def __init__(
            self,
            base_tag_score: float = 2.0,
            like_step: float = 0.9,
            favorite_step: float = 1.6,
            dislike_step: float = -0.45,
            skip_step: float = -0.15,
            min_tag_delta: float = -1.5,
            max_tag_delta: float = 5.0,
            history_window: int = 7,
            recency_step_penalty: float = 0.85,
            similarity_weight: float = 1.35,
            exploration_rate: float = 0.01,
            max_history_len: int = 300,
            debug: bool = False,
    ) -> None:
        self.base_tag_score = base_tag_score
        self.like_step = like_step
        self.favorite_step = favorite_step
        self.dislike_step = dislike_step
        self.skip_step = skip_step
        self.min_tag_delta = min_tag_delta
        self.max_tag_delta = max_tag_delta
        self.history_window = history_window
        self.recency_step_penalty = recency_step_penalty
        self.similarity_weight = similarity_weight
        self.exploration_rate = exploration_rate
        self.max_history_len = max_history_len
        self.debug = debug

    @staticmethod
    def _normalize_tags(tags: Iterable[str]) -> set[str]:
        """
        Приводит теги к нижнему регистру и убирает пустые значения
        """
        return {t.strip().lower() for t in tags if t and t.strip()}

    def _effective_window(self, allowed_count: int) -> int:
        """
         Подбирает, сколько последних рецептов учитывать при защите от повторов
        """
        if allowed_count <= 1:
            return 0
        return min(self.history_window, max(1, allowed_count // 2))

    @staticmethod
    def _last_seen_distance(recipe_id: int, seen_history: list[int]) -> int | None:
        """
        Показывает, как давно рецепт последний раз встречался в истории показов
        """
        for rev_idx, seen_id in enumerate(reversed(seen_history)):
            if seen_id == recipe_id:
                return rev_idx
        return None

    def is_allowed(self, recipe: RecipeItem, user: UserState) -> bool:
        """
        Проверяет рецепт на соблюдение аллергий и диет/религий пользователя
        """
        recipe_forbidden = {x.strip().lower() for x in recipe.forbidden if x and x.strip()}
        recipe_religions = {x.strip().lower() for x in recipe.religions if x and x.strip()}

        if recipe_forbidden & user.allergies:
            return False
        if recipe_religions & user.religions_and_diets:
            return False
        return True

    def _taste_profile_tags(self, recipes: Iterable[RecipeItem], target_ids: set[int]) -> set[str]:
        """
        Собирает множество тегов из рецептов, попавших в указанный набор ID (лайки или избранное)
        """
        profile: set[str] = set()
        for r in recipes:
            if r.recipe_id in target_ids:
                profile |= self._normalize_tags(r.tags)
        return profile

    def _similarity_bonus(
            self,
            recipe_tags: set[str],
            liked_tags: set[str],
            favorite_tags: set[str],
    ) -> float:
        if not recipe_tags:
            return 0.0

        fav_overlap = len(recipe_tags & favorite_tags) / len(recipe_tags)
        like_overlap = len(recipe_tags & liked_tags) / len(recipe_tags)

        raw_similarity = fav_overlap * 1.1 + like_overlap * 0.7
        return raw_similarity * self.similarity_weight

    def score_breakdown(
            self,
            recipe: RecipeItem,
            user: UserState,
            all_recipes: Iterable[RecipeItem] | None = None,
            active_window: int | None = None,
    ) -> dict[str, float]:
        """
        Раскладывает итоговый балл рецепта по составляющим: средний вес тегов,
        совпадение/несовпадение по вкусам, схожесть с избранным/лайками, свежесть и дизлайк
        """
        tags = self._normalize_tags(recipe.tags)
        if not tags:
            return {
                "total": 0.0,
                "avg": 0.0,
                "taste_match": 0.0,
                "similarity": 0.0,
                "taste_mismatch": 0.0,
                "recency": 0.0,
                "dislike": 0.0,
            }

        window = active_window if active_window is not None else self.history_window

        tag_scores: list[float] = []
        pos_count = 0
        neg_count = 0

        for tag in tags:
            delta = max(self.min_tag_delta, min(self.max_tag_delta, user.tag_weights.get(tag, 0.0)))
            tag_scores.append(max(0.0, self.base_tag_score + delta))
            if delta > 0.0:
                pos_count += 1
            elif delta < -0.15:
                neg_count += 1

        avg_score = sum(tag_scores) / len(tag_scores)
        pos_ratio = pos_count / len(tags)
        neg_ratio = neg_count / len(tags)

        taste_match_bonus = pos_ratio * 1.35
        taste_mismatch_penalty = neg_ratio * 1.5

        similarity_bonus = 0.0
        if all_recipes is not None:
            fav_tags = self._taste_profile_tags(all_recipes, user.favorite_ids)
            liked_tags = self._taste_profile_tags(all_recipes, user.liked_ids)
            similarity_bonus = self._similarity_bonus(tags, liked_tags, fav_tags)

        recency_penalty = 0.0
        dist = self._last_seen_distance(recipe.recipe_id, user.seen_history)
        if window > 0 and dist is not None and dist < window:
            recency_penalty = (window - dist) * self.recency_step_penalty

        dislike_penalty = 8.0 if recipe.recipe_id in user.disliked_ids else 0.0

        total = (
                avg_score
                + taste_match_bonus
                + similarity_bonus
                - taste_mismatch_penalty
                - recency_penalty
                - dislike_penalty
        )

        return {
            "total": total,
            "avg": avg_score,
            "taste_match": taste_match_bonus,
            "similarity": similarity_bonus,
            "taste_mismatch": -taste_mismatch_penalty,
            "recency": -recency_penalty,
            "dislike": -dislike_penalty,
        }

    def score(
            self,
            recipe: RecipeItem,
            user: UserState,
            all_recipes: Iterable[RecipeItem] | None = None,
            active_window: int | None = None,
    ) -> float:
        """
        Возвращает итоговый балл рецепта для пользователя
        """
        return self.score_breakdown(
            recipe,
            user,
            all_recipes=all_recipes,
            active_window=active_window,
        )["total"]

    def _append_seen(self, user: UserState, recipe_id: int) -> None:
        """
        Добавляет ID показанного рецепта в историю и обрезает её по max_history_len
        """
        user.seen_history.append(recipe_id)
        if len(user.seen_history) > self.max_history_len:
            user.seen_history = user.seen_history[-self.max_history_len:]

    def next_recipe(self, recipes: list[RecipeItem], user: UserState) -> RecipeItem | None:
        """
        Подбирает следующий рецепт: сначала фильтрует по ограничениям,
        формирует пул кандидатов с учётом истории и дизлайков, ранжирует по скору
        и учитывает редкий шаг разведки
        """
        allowed = [r for r in recipes if self.is_allowed(r, user)]
        if not allowed:
            return None

        seen_set = set(user.seen_history)

        candidate_pool = [
            r
            for r in allowed
            if r.recipe_id not in seen_set and r.recipe_id not in user.disliked_ids
        ]

        if not candidate_pool:
            candidate_pool = [r for r in allowed if r.recipe_id not in user.disliked_ids]

        if not candidate_pool:
            candidate_pool = allowed

        window = self._effective_window(len(allowed))

        scored_items = [
            (
                r,
                self.score_breakdown(
                    r,
                    user,
                    all_recipes=recipes,
                    active_window=window,
                ),
            )
            for r in candidate_pool
        ]
        ranked_pairs = sorted(scored_items, key=lambda pair: pair[1]["total"], reverse=True)
        ranked = [r for r, _ in ranked_pairs]

        if len(ranked) > 1 and random.random() < self.exploration_rate:
            picked = random.choice(ranked[: min(3, len(ranked))])
        else:
            if len(ranked_pairs) >= 2 and abs(ranked_pairs[0][1]["total"] - ranked_pairs[1][1]["total"]) < 0.35:
                picked = random.choice(ranked[:2])
            else:
                picked = ranked[0]

        self._append_seen(user, picked.recipe_id)
        return picked

    def register_reaction(
            self,
            user: UserState,
            recipe: RecipeItem,
            action: str,
    ) -> None:
        """
        Обновляет списки реакций и веса тегов пользователя при действии
        favorite, like, dislike или skip
        """
        action_norm = action.strip().lower()
        tags = self._normalize_tags(recipe.tags)
        rid = int(recipe.recipe_id)

        if action_norm == "favorite":
            user.favorite_ids.add(rid)
            user.liked_ids.discard(rid)
            user.disliked_ids.discard(rid)
            for tag in tags:
                user.tag_weights[tag] = max(
                    self.min_tag_delta,
                    min(self.max_tag_delta, user.tag_weights[tag] + self.favorite_step),
                )
        elif action_norm == "like":
            user.liked_ids.add(rid)
            user.favorite_ids.discard(rid)
            user.disliked_ids.discard(rid)
            for tag in tags:
                user.tag_weights[tag] = max(
                    self.min_tag_delta,
                    min(self.max_tag_delta, user.tag_weights[tag] + self.like_step),
                )
        elif action_norm == "dislike":
            user.disliked_ids.add(rid)
            user.liked_ids.discard(rid)
            user.favorite_ids.discard(rid)
            for tag in tags:
                user.tag_weights[tag] = max(
                    self.min_tag_delta,
                    min(self.max_tag_delta, user.tag_weights[tag] + self.dislike_step),
                )
        elif action_norm == "skip":
            self._append_seen(user, rid)
            for tag in tags:
                user.tag_weights[tag] = max(
                    self.min_tag_delta,
                    min(self.max_tag_delta, user.tag_weights[tag] + self.skip_step),
                )

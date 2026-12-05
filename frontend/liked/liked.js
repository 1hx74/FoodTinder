
/* global window, document, AuthAPI, rawRequest, RecipeCard */

(function () {
  "use strict";

  const BATCH_SIZE = 5;

  let allLikedIds = null;
  let loadedCount = 0;
  let isLoadingBatch = false;
  let hasMore = true;

  function withTimeout(promise, ms = 1200) {
    return Promise.race([
      promise,
      new Promise((resolve) => setTimeout(resolve, ms))
    ]);
  }

  function waitForImagesInContainer(containerEl) {
    const imgs = Array.from(containerEl?.querySelectorAll("img") || []);
    if (imgs.length === 0) return Promise.resolve();

    const loadPromises = imgs.map((img) => {
      if (img.complete) return Promise.resolve();

      return new Promise((resolve) => {
        const done = () => resolve();
        img.addEventListener("load", done, { once: true });
        img.addEventListener("error", done, { once: true });
      });
    });

    return withTimeout(Promise.all(loadPromises), 1200);
  }

  function getRecipeId(item) {
    return typeof item === "object" && item !== null
      ? item.recipe_id
      : item;
  }

  /*
   * Отображение оборудования:
   * - в свернутой карточке показываем первый ряд;
   * - остальные плашки скрываем;
   * - вместо скрытых плашек добавляем многоточие;
   * - если среди скрытых есть недоступное оборудование,
   *   многоточие получает дополнительный серый класс.
   */
  function updateEquipmentVisibility(card) {
    const container = card?.querySelector("#recipe-equipment");
    if (!container) return;

    // Удаляем ранее созданное многоточие.
    container.querySelectorAll(".equipment-more").forEach((item) => {
      item.remove();
    });

    const equipment = Array.from(
      container.querySelectorAll(".equipment-pill:not(.equipment-more)")
    );

    // Восстанавливаем все плашки перед новым расчётом.
    equipment.forEach((item) => {
      item.style.display = "";
    });

    // В раскрытой карточке показываем всё оборудование.
    if (card.classList.contains("expanded")) return;

    if (equipment.length <= 1) return;

    // Определяем расположение плашек до их скрытия.
    const firstRowTop = equipment[0].getBoundingClientRect().top;

    const visible = equipment.filter((item) =>
      Math.abs(item.getBoundingClientRect().top - firstRowTop) <= 1
    );

    const hidden = equipment.filter((item) =>
      Math.abs(item.getBoundingClientRect().top - firstRowTop) > 1
    );

    // Если всё оборудование помещается в один ряд,
    // многоточие не требуется.
    if (hidden.length === 0) return;

    // Скрываем оборудование, которое не поместилось в первый ряд.
    hidden.forEach((item) => {
      item.style.display = "none";
    });

    // Создаём многоточие.
    const more = document.createElement("span");
    more.className = "equipment-pill equipment-more";
    more.textContent = "...";
    more.setAttribute("aria-label", "Остальное оборудование");

    container.appendChild(more);

    // Если многоточие не помещается в первый ряд,
    // освобождаем для него место.
    while (
      visible.length > 0 &&
      Math.abs(more.getBoundingClientRect().top - firstRowTop) > 1
    ) {
      const lastVisible = visible.pop();

      lastVisible.style.display = "none";
      hidden.push(lastVisible);
    }

    // Проверяем скрытое оборудование на наличие недоступного.
    const hasUnavailable = hidden.some((item) =>
      item.classList.contains("unavailable")
    );

    if (hasUnavailable) {
      more.classList.add("equipment-more-unavailable");
    }
  }

  // Показываем сообщение, только если карточек действительно не осталось
  // и больше нечего загружать.
  function updateEmptyState() {
    const listEl = document.getElementById("recipes-list");
    const emptyEl = document.getElementById("empty-state");

    if (!listEl || !emptyEl) return;

    if (listEl.children.length === 0 && !hasMore) {
      emptyEl.style.display = "flex";
    } else {
      emptyEl.style.display = "none";
    }
  }

  /* Удаление рецепта из понравившихся */
  async function handleRemoveLiked(recipeId, cardEl, removeBtn) {
    if (recipeId === undefined || recipeId === null || !cardEl) return;

    if (removeBtn) removeBtn.disabled = true;

    try {
      if (window.AuthAPI && window.AuthAPI.isAuthenticated()) {
        try {
          await window.AuthAPI.removeFromLiked(recipeId);
        } catch (error) {
          // Если рецепт уже удалён на сервере, убираем его и из списка.
          if (error.status !== 404) {
            throw error;
          }
        }
      } else {
        const liked = window.AuthAPI
          ? window.AuthAPI.getGuestReactionIds("liked")
          : [];

        const updated = liked.filter(
          (id) => String(id) !== String(recipeId)
        );

        localStorage.setItem(
          "guest_cache_liked_ids",
          JSON.stringify(updated)
        );
      }

      // Удаляем ID из общего массива.
      if (Array.isArray(allLikedIds)) {
        const idx = allLikedIds.findIndex(
          (item) => String(getRecipeId(item)) === String(recipeId)
        );

        if (idx !== -1) {
          allLikedIds.splice(idx, 1);

          if (idx < loadedCount) {
            loadedCount = Math.max(0, loadedCount - 1);
          }
        }
      }

      hasMore = Array.isArray(allLikedIds)
        ? loadedCount < allLikedIds.length
        : hasMore;

      // Анимация удаления карточки.
      cardEl.style.transition = "all 0.3s ease";
      cardEl.style.opacity = "0";
      cardEl.style.transform = "scale(0.9)";

      setTimeout(() => {
        cardEl.remove();

        updateEmptyState();

        if (hasMore) {
          checkAndLoadMore();
        }
      }, 300);

    } catch (error) {
      console.error("Не удалось удалить лайк:", error);
      alert("Ошибка при удалении. Попробуйте позже.");

      if (removeBtn) removeBtn.disabled = false;
    }
  }

  function buildCardMarkup() {
    const card = document.createElement("article");
    card.className = "frame-16";

    card.innerHTML = `
      <button type="button" class="remove-favorite-btn" title="Удалить из понравившихся" aria-label="Удалить из понравившихся">
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M1 1L13 13M13 1L1 13" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
        </svg>
      </button>

      <img class="rectangle-14" id="recipe-image" src="" alt="Блюдо" loading="lazy" />

      <div class="recipe-inner-content">
        <div class="div7">
          <h2 class="recipe-title" id="recipe-title"></h2>
          <p class="recipe-desc" id="recipe-description"></p>
        </div>

        <div class="recipe-meta-column">
          <div class="recipe-meta-row">
            <div class="difficulty-box">
              <span class="meta-label">Сложность:</span>
              <div class="stars-row" id="recipe-stars"></div>
            </div>
            <div class="calories-box" id="recipe-calories"></div>
          </div>

          <div class="recipe-meta-row info-row">
            <span>⏱ <span id="recipe-time"></span> мин</span>
            <span>⚖️ <span id="recipe-weight"></span> г</span>
          </div>

          <div class="recipe-meta-row macros-row">
            <span>Белки: <strong id="recipe-belki"></strong> г</span>
            <span>Жиры: <strong id="recipe-fats"></strong> г</span>
            <span>Углеводы: <strong id="recipe-uglevods"></strong> г</span>
          </div>
        </div>

        <div class="equipment-section">
          <div class="meta-label">Оборудование:</div>
          <div class="equipment-container" id="recipe-equipment"></div>
        </div>

        <div class="ingredients-section expandable-section">
          <span class="meta-label">Ингредиенты:</span>
          <ul class="ingredients-list" id="recipe-ingredients"></ul>
        </div>

        <div class="recipe-steps-section expandable-section">
          <span class="meta-label">Способ приготовления:</span>
          <div class="recipe-steps-text" id="recipe-hyper-text"></div>
        </div>
      </div>

      <button type="button" class="div5" id="toggle-recipe-btn">
        <span class="div6" id="toggle-btn-text">Посмотреть рецепт</span>
      </button>
    `;

    return card;
  }

  function createRecipeCard(recipe) {
    const card = buildCardMarkup();

    if (recipe.recipe_id !== undefined && recipe.recipe_id !== null) {
      card.dataset.recipeId = String(recipe.recipe_id);
    }

    const removeBtn = card.querySelector(".remove-favorite-btn");

    removeBtn?.addEventListener("click", (e) => {
      e.stopPropagation();
      e.preventDefault();

      handleRemoveLiked(recipe.recipe_id, card, removeBtn);
    });

    if (window.RecipeCard && typeof window.RecipeCard.fill === "function") {
      window.RecipeCard.fill(card, recipe, {
        starSrc: "/swipe/star.svg",
        loadHyperText: false
      });

      // Рассчитываем оборудование после заполнения карточки
      // и её добавления в DOM.
      requestAnimationFrame(() => {
        updateEquipmentVisibility(card);
      });
    }

    const toggleBtn = card.querySelector("#toggle-recipe-btn");
    const stepsText = card.querySelector("#recipe-hyper-text");
    let stepsLoaded = false;

    toggleBtn?.addEventListener("click", async () => {
      if (toggleBtn.dataset.loading === "true") return;

      const isCurrentlyExpanded = card.classList.contains("expanded");
      const btnLabel = toggleBtn.querySelector(".div6");

      if (!isCurrentlyExpanded) {
        toggleBtn.dataset.loading = "true";
        toggleBtn.disabled = true;

        if (btnLabel) btnLabel.innerText = "Загрузка...";

        try {
          if (
            !stepsLoaded &&
            window.RecipeCard &&
            typeof window.RecipeCard.loadHyperTextContent === "function"
          ) {
            stepsLoaded = true;

            const rawHyperText = recipe["hyper-text"] || recipe.hyper_text;

            await withTimeout(
              window.RecipeCard.loadHyperTextContent(rawHyperText, stepsText),
              1500
            );
          }

          await waitForImagesInContainer(stepsText);

        } catch (err) {
          console.error("Ошибка при раскрытии рецепта:", err);

        } finally {
          toggleBtn.dataset.loading = "false";
          toggleBtn.disabled = false;
          card.classList.add("expanded");

          // В раскрытой карточке возвращаем всё оборудование.
          requestAnimationFrame(() => {
            updateEquipmentVisibility(card);
          });

          if (btnLabel) btnLabel.innerText = "Свернуть";

          const yOffset = -80;
          const y = card.getBoundingClientRect().top +
            window.pageYOffset + yOffset;

          window.scrollTo({ top: y, behavior: "smooth" });
        }

      } else {
        card.classList.remove("expanded");

        // При сворачивании снова скрываем лишнее оборудование.
        requestAnimationFrame(() => {
          updateEquipmentVisibility(card);
        });

        if (btnLabel) btnLabel.innerText = "Посмотреть рецепт";

        const yOffset = -80;
        const y = card.getBoundingClientRect().top +
          window.pageYOffset + yOffset;

        window.scrollTo({ top: y, behavior: "smooth" });
      }
    });

    return card;
  }

  /* Загрузка следующей пачки */
  async function loadNextBatch() {
    if (isLoadingBatch || !hasMore) return;

    isLoadingBatch = true;

    const listEl = document.getElementById("recipes-list");
    const sentinelEl = document.getElementById("loading-sentinel");

    if (sentinelEl) sentinelEl.style.display = "block";

    try {
      // Получаем ID понравившихся рецептов.
      if (allLikedIds === null) {
        if (window.AuthAPI && window.AuthAPI.isAuthenticated()) {
          const response = await rawRequest(
            "/api/db/recipes/liked",
            { method: "GET" }
          );

          allLikedIds = Array.isArray(response)
            ? response
            : (response?.recipes || []);
        } else {
          allLikedIds = window.AuthAPI
            ? window.AuthAPI.getGuestReactionIds("liked")
            : [];
        }
      }

      if (allLikedIds.length === 0) {
        hasMore = false;
        updateEmptyState();
        return;
      }

      const startIndex = loadedCount;
      const slice = allLikedIds.slice(
        loadedCount,
        loadedCount + BATCH_SIZE
      );

      loadedCount += slice.length;

      if (loadedCount >= allLikedIds.length) {
        hasMore = false;
      }

      // Загружаем полные данные рецептов.
      const fullRecipes = await Promise.all(
        slice.map(async (item) => {
          const id = getRecipeId(item);

          if (id === undefined || id === null) return null;

          try {
            return await window.AuthAPI.getRecipeById(id);
          } catch (error) {
            console.warn(`Рецепт ${id} не найден или недоступен:`, error);
            return null;
          }
        })
      );

      // Удаляем из массива ID рецептов, которых больше нет в базе.
      // Идём с конца, чтобы индексы не смещались.
      const invalidIndexes = [];

      fullRecipes.forEach((recipe, index) => {
        if (!recipe) {
          invalidIndexes.push(startIndex + index);
        }
      });

      for (const index of invalidIndexes.reverse()) {
        allLikedIds.splice(index, 1);
        loadedCount = Math.max(0, loadedCount - 1);
      }

      // Добавляем найденные рецепты на страницу.
      for (const recipe of fullRecipes.filter(Boolean)) {
        if (listEl) {
          listEl.appendChild(createRecipeCard(recipe));
        }
      }

      // Пересчитываем, остались ли ещё рецепты для загрузки.
      hasMore = loadedCount < allLikedIds.length;

      // Если рецептов нет вообще, показываем пустое состояние.
      updateEmptyState();

    } catch (error) {
      console.error("Ошибка загрузки понравившихся рецептов:", error);

    } finally {
      isLoadingBatch = false;

      if (sentinelEl) {
        sentinelEl.style.display = hasMore ? "block" : "none";
      }
    }
  }

  /* Проверка необходимости загрузить следующую пачку */
  function checkAndLoadMore() {
    if (!hasMore || isLoadingBatch) return;

    const sentinelEl = document.getElementById("loading-sentinel");
    if (!sentinelEl) return;

    if (sentinelEl.getBoundingClientRect().top <= window.innerHeight + 300) {
      loadNextBatch().then(() => {
        if (hasMore) {
          setTimeout(checkAndLoadMore, 100);
        }
      });
    }
  }

  /* Инициализация */
  document.addEventListener("DOMContentLoaded", async () => {
    const goBtn = document.getElementById("go-to-recipes-btn");

    if (goBtn) {
      goBtn.addEventListener("click", (e) => {
        e.preventDefault();
        window.location.href = "/swipe/";
      });
    }

    await loadNextBatch();
    checkAndLoadMore();

    window.addEventListener("scroll", checkAndLoadMore, {
      passive: true
    });

    window.addEventListener("resize", checkAndLoadMore, {
      passive: true
    });
  });

})();

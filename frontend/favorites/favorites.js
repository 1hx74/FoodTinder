/* global window, document, RecipeCard */

(function () {
  "use strict";

  const BATCH_SIZE = 5;

  let allFavoriteIds = null;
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

  /*
- Отображение оборудования:
- - в свернутой карточке показываем первый ряд;
- - остальные плашки скрываем;
- - вместо скрытых плашек добавляем многоточие;
- - если среди скрытых есть недоступное оборудование,
-   многоточие получает дополнительный серый класс.
   */
  function updateEquipmentVisibility(card) {
    const container = card?.querySelector("#recipe-equipment");
    if (!container) return;

    container.querySelectorAll(".equipment-more").forEach((item) => {
      item.remove();
    });

    const equipment = Array.from(
      container.querySelectorAll(".equipment-pill:not(.equipment-more)")
    );

    equipment.forEach((item) => {
      item.style.display = "";
    });

    if (card.classList.contains("expanded")) return;

    if (equipment.length <= 1) return;

    const firstRowTop = equipment[0].getBoundingClientRect().top;

    const visible = equipment.filter((item) =>
      Math.abs(item.getBoundingClientRect().top - firstRowTop) <= 1
    );

    const hidden = equipment.filter((item) =>
      Math.abs(item.getBoundingClientRect().top - firstRowTop) > 1
    );

    if (hidden.length === 0) return;

    hidden.forEach((item) => {
      item.style.display = "none";
    });

    const more = document.createElement("span");
    more.className = "equipment-pill equipment-more";
    more.textContent = "...";
    more.setAttribute("aria-label", "Остальное оборудование");

    container.appendChild(more);

    while (
      visible.length > 0 &&
      Math.abs(more.getBoundingClientRect().top - firstRowTop) > 1
    ) {
      const lastVisible = visible.pop();

      lastVisible.style.display = "none";
      hidden.push(lastVisible);
    }

    const hasUnavailable = hidden.some((item) =>
      item.classList.contains("unavailable")
    );

    if (hasUnavailable) {
      more.classList.add("equipment-more-unavailable");
    }
  }

  /* Удаление рецепта из избранного */
  async function handleRemoveFavorite(recipeId, cardEl, removeBtn) {
    if (!recipeId || !cardEl) return;

    if (removeBtn) {
      removeBtn.disabled = true;
    }

    try {
      await window.AuthAPI.removeFromFavorites(recipeId);
    } catch (error) {
      if (error.status === 401) {
        await alert("Вы не авторизованы. Пожалуйста, войдите в аккаунт!");
        window.location.href = "/login/";
        return;
      }
      if (error.status !== 404) {
        console.error("[favorites.js] Ошибка удаления из избранного:", error);
        await alert("Не удалось удалить рецепт из избранного. Попробуйте ещё раз.");
        if (removeBtn) removeBtn.disabled = false;
        return;
      }
    }

    if (Array.isArray(allFavoriteIds)) {
      const idx = allFavoriteIds.findIndex((item) => {
        const id = typeof item === "object" && item !== null ? item.recipe_id : item;
        return String(id) === String(recipeId);
      });
      if (idx !== -1) {
        allFavoriteIds.splice(idx, 1);
        if (idx < loadedCount) {
          loadedCount = Math.max(0, loadedCount - 1);
        }
      }
      hasMore = loadedCount < allFavoriteIds.length;
    }

    cardEl.style.transition = "all 0.24s ease";
    cardEl.style.opacity = "0";
    cardEl.style.transform = "scale(0.92)";
    setTimeout(() => {
      cardEl.remove();

      const listEl = document.getElementById("favorites-list");
      const emptyEl = document.getElementById("empty-state");

      if (listEl && listEl.children.length === 0 && !hasMore && emptyEl) {
        emptyEl.style.display = "flex";
      } else {
        checkAndLoadMore();
      }
    }, 240);
  }

  function buildCardMarkup() {
    const card = document.createElement("article");
    card.className = "frame-16";

    card.innerHTML = `
      <button type="button" class="remove-favorite-btn" title="Удалить из избранного" aria-label="Удалить из избранного">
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

  /* Создание DOM-элемента одной карточки */
  async function createRecipeCard(recipe) {
    const card = buildCardMarkup();
    if (recipe.recipe_id !== undefined && recipe.recipe_id !== null) {
      card.dataset.recipeId = String(recipe.recipe_id);
    }

    const removeBtn = card.querySelector(".remove-favorite-btn");
    removeBtn?.addEventListener("click", (e) => {
      e.stopPropagation();
      handleRemoveFavorite(recipe.recipe_id, card, removeBtn);
    });

    if (window.RecipeCard && typeof window.RecipeCard.fill === "function") {
      await Promise.resolve(
        window.RecipeCard.fill(card, recipe, {
          starSrc: "/swipe/star.svg",
          loadHyperText: false
        })
      );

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
          if (!stepsLoaded && window.RecipeCard && typeof window.RecipeCard.loadHyperTextContent === "function") {
            stepsLoaded = true;
            const rawHyperText = recipe["hyper-text"] || recipe.hyper_text;
            await withTimeout(window.RecipeCard.loadHyperTextContent(rawHyperText, stepsText), 1500);
          }
          await waitForImagesInContainer(stepsText);
        } catch (err) {
          console.error("[favorites.js] Ошибка при раскрытии рецепта:", err);
        } finally {
          toggleBtn.dataset.loading = "false";
          toggleBtn.disabled = false;
          card.classList.add("expanded");
          requestAnimationFrame(() => {
            updateEquipmentVisibility(card);
          });
          if (btnLabel) btnLabel.innerText = "Свернуть";

          const yOffset = -80;
          const y = card.getBoundingClientRect().top + window.pageYOffset + yOffset;
          window.scrollTo({ top: y, behavior: "smooth" });
        }
      } else {
        card.classList.remove("expanded");
        requestAnimationFrame(() => {
          updateEquipmentVisibility(card);
        });
        if (btnLabel) btnLabel.innerText = "Посмотреть рецепт";

        const yOffset = -80;
        const y = card.getBoundingClientRect().top + window.pageYOffset + yOffset;
        window.scrollTo({ top: y, behavior: "smooth" });
      }
    });

    return card;
  }

  /* Загрузка следующей пачки из 5 рецептов */
  async function loadNextBatch() {
    if (isLoadingBatch || !hasMore) return;
    isLoadingBatch = true;

    const listEl = document.getElementById("favorites-list");
    const sentinelEl = document.getElementById("loading-sentinel");
    const emptyEl = document.getElementById("empty-state");

    if (sentinelEl) {
      sentinelEl.style.display = "block";
    }

    try {
      if (allFavoriteIds === null) {
        const response = await window.AuthAPI.getFavorites();
        const rawList = Array.isArray(response)
          ? response
          : (response?.recipes || response?.favorites || response?.recipe_ids || []);

        allFavoriteIds = rawList;
      }

      if (allFavoriteIds.length === 0) {
        hasMore = false;
        if (emptyEl) emptyEl.style.display = "flex";
        return;
      }

      const slice = allFavoriteIds.slice(loadedCount, loadedCount + BATCH_SIZE);
      loadedCount += slice.length;

      if (loadedCount >= allFavoriteIds.length) {
        hasMore = false;
      }

      const fullRecipes = await Promise.all(
        slice.map(async (item) => {
          if (typeof item === "object" && item !== null && item.title) {
            return item;
          }
          const id = typeof item === "object" && item !== null ? item.recipe_id : item;
          if (!id) return null;

          try {
            return await window.AuthAPI.getRecipeById(id);
          } catch (err) {
            console.warn(`[favorites.js] Рецепт ${id} не найден или недоступен:`, err);
            return null;
          }
        })
      );

      const cards = await Promise.all(
        fullRecipes.filter(Boolean).map((recipe) => createRecipeCard(recipe))
      );

      for (const card of cards) {
        if (listEl) {
          listEl.appendChild(card);
          updateEquipmentVisibility(card);
        }
      }

      if (listEl && listEl.children.length === 0 && !hasMore && emptyEl) {
        emptyEl.style.display = "flex";
      }
    } catch (error) {
      if (error.status === 401) {
        await alert("Вы не авторизованы. Пожалуйста, войдите в аккаунт!");
        window.location.href = "/login/";
        return;
      } else if (error.status === 500 || error.status === 0) {
        await alert("Технические шоколадки, уже чиним! Попробуйте обновить страницу чуть позже.");
      } else {
        console.error("[favorites.js] Ошибка загрузки избранного:", error);
      }
    } finally {
      isLoadingBatch = false;
      if (sentinelEl) {
        sentinelEl.style.display = hasMore ? "block" : "none";
      }
    }
  }

  /* Проверка, пора ли подгрузить следующую пачку из 5 рецептов */
  function checkAndLoadMore() {
    if (!hasMore || isLoadingBatch) return;

    const sentinelEl = document.getElementById("loading-sentinel");
    if (!sentinelEl) return;

    const rect = sentinelEl.getBoundingClientRect();
    if (rect.top <= window.innerHeight + 300) {
      loadNextBatch().then(() => {
        if (hasMore) {
          setTimeout(checkAndLoadMore, 100);
        }
      });
    }
  }

  function refreshAllEquipmentVisibility() {
    const listEl = document.getElementById("favorites-list");
    if (!listEl) return;

    listEl.querySelectorAll(".frame-16").forEach((card) => {
      updateEquipmentVisibility(card);
    });
  }

  /* Инициализация страницы и подгрузки по 5 карточек при прокрутке */
  document.addEventListener("DOMContentLoaded", async () => {
    if (!window.AuthAPI || !window.AuthAPI.isAuthenticated()) {
      await alert("Раздел «Избранное» доступен только авторизованным пользователям.");
      window.location.href = "/login/";
      return;
    }

    await loadNextBatch();
    checkAndLoadMore();

    window.addEventListener("scroll", checkAndLoadMore, { passive: true });
    window.addEventListener("resize", () => {
      refreshAllEquipmentVisibility();
      checkAndLoadMore();
    }, { passive: true });
  });
})();
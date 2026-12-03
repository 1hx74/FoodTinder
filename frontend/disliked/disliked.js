/* global window, document, AuthAPI, rawRequest, RecipeCard */

(function () {
  "use strict";

  const BATCH_SIZE = 5;
  let allDislikedIds = null;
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

  function buildCardMarkup() {
    const card = document.createElement("article");
    card.className = "frame-16";

    card.innerHTML = `
      <button type="button" class="remove-favorite-btn" title="Удалить из непонравившихся" aria-label="Удалить из непонравившихся">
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

    const removeBtn = card.querySelector(".remove-favorite-btn");
    removeBtn?.addEventListener("click", async (e) => {
      e.stopPropagation();
      e.preventDefault();
      removeBtn.disabled = true;

      try {
        if (window.AuthAPI && window.AuthAPI.isAuthenticated()) {
          await AuthAPI.removeFromDisliked(recipe.recipe_id);
        } else {
          const disliked = AuthAPI.getGuestReactionIds("disliked");
          const updated = disliked.filter((id) => String(id) !== String(recipe.recipe_id));
          localStorage.setItem("guest_cache_disliked_ids", JSON.stringify(updated));
        }

        card.style.transition = "all 0.3s ease";
        card.style.opacity = "0";
        card.style.transform = "scale(0.9)";
        setTimeout(() => {
          card.remove();
          checkAndLoadMore();
        }, 300);
      } catch (error) {
        console.error("Не удалось удалить дизлайк:", error);
        await alert("Ошибка при удалении. Попробуйте позже.");
        removeBtn.disabled = false;
      }
    });

    if (window.RecipeCard && typeof window.RecipeCard.fill === "function") {
      window.RecipeCard.fill(card, recipe, {
        starSrc: "/swipe/star.svg",
        loadHyperText: false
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
          console.error("Ошибка при раскрытии рецепта:", err);
        } finally {
          toggleBtn.dataset.loading = "false";
          toggleBtn.disabled = false;
          card.classList.add("expanded");
          if (btnLabel) btnLabel.innerText = "Свернуть";

          const yOffset = -80;
          const y = card.getBoundingClientRect().top + window.pageYOffset + yOffset;
          window.scrollTo({ top: y, behavior: "smooth" });
        }
      } else {
        card.classList.remove("expanded");
        if (btnLabel) btnLabel.innerText = "Посмотреть рецепт";

        const yOffset = -80;
        const y = card.getBoundingClientRect().top + window.pageYOffset + yOffset;
        window.scrollTo({ top: y, behavior: "smooth" });
      }
    });

    return card;
  }

  async function loadNextBatch() {
    if (isLoadingBatch || !hasMore) return;
    isLoadingBatch = true;
    const listEl = document.getElementById("recipes-list");
    const sentinelEl = document.getElementById("loading-sentinel");
    const emptyEl = document.getElementById("empty-state");
    if (sentinelEl) sentinelEl.style.display = "block";

    try {
      if (allDislikedIds === null) {
        if (window.AuthAPI && window.AuthAPI.isAuthenticated()) {
          const response = await rawRequest("/api/db/recipes/disliked", { method: "GET" });
          allDislikedIds = Array.isArray(response) ? response : (response?.recipes || []);
        } else {
          allDislikedIds = window.AuthAPI ? window.AuthAPI.getGuestReactionIds("disliked") : [];
        }
      }

      if (allDislikedIds.length === 0) {
        hasMore = false;
        if (emptyEl) emptyEl.style.display = "flex";
        if (sentinelEl) sentinelEl.style.display = "none";
        return;
      }

      const slice = allDislikedIds.slice(loadedCount, loadedCount + BATCH_SIZE);
      loadedCount += slice.length;
      if (loadedCount >= allDislikedIds.length) hasMore = false;

      const fullRecipes = await Promise.all(slice.map(async (item) => {
        const id = typeof item === "object" ? item.recipe_id : item;
        try { return await window.AuthAPI.getRecipeById(id); } catch { return null; }
      }));

      for (const recipe of fullRecipes.filter(Boolean)) {
        if (listEl) listEl.appendChild(createRecipeCard(recipe));
      }
    } catch (error) {
      console.error("Ошибка загрузки:", error);
      if (emptyEl) emptyEl.style.display = "flex";
    } finally {
      isLoadingBatch = false;
      if (sentinelEl) sentinelEl.style.display = hasMore ? "block" : "none";
    }
  }

  function checkAndLoadMore() {
    if (!hasMore || isLoadingBatch) return;
    const sentinelEl = document.getElementById("loading-sentinel");
    if (!sentinelEl) return;
    if (sentinelEl.getBoundingClientRect().top <= window.innerHeight + 300) {
      loadNextBatch().then(() => { if (hasMore) setTimeout(checkAndLoadMore, 100); });
    }
  }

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
    window.addEventListener("scroll", checkAndLoadMore, { passive: true });
  });
})();
/*
 * НАЗНАЧЕНИЕ СКРИПТА
 *
 * Скрипт отвечает за работу ленты рецептов FOODTINDER:
 * - получение рецептов с backend;
 * - предварительную загрузку следующих карточек;
 * - хранение временной очереди рецептов;
 * - отображение информации о рецепте;
 * - обработку лайков, дизлайков и добавления в избранное;
 * - обработку свайпов и нажатий на кнопки;
 * - отображение заглушки при окончании рецептов.
 *
 * ОСОБЕННОСТИ ОБЩЕЙ ЛОГИКИ
 *
 * 1. Рецепты загружаются заранее.
 * 2. Очередь хранится в sessionStorage.
 * 3. Размер очереди ограничен MAX_QUEUE_SIZE.
 * 4. Недоступные рецепты (404) пропускаются.
 * 5. Конец ленты определяется backend.
 * 6. Заглушка показывается только после окончания рецептов
 *    и опустошения очереди.
 */

const QUEUE_STORAGE_KEY = "recipeQueue";
const SELECTED_RECIPE_KEY = "selectedRecipe";
const VIEWED_RECIPES_KEY = "viewedRecipeIds";

const MAX_QUEUE_SIZE = 3;
const MAX_EXCLUDED_RECIPE_IDS = 50;
const MAX_404_RETRIES_PER_FETCH = 8;

let currentRecipe = null;

let currentHyperTextValue = "";
let loadedHyperTextRecipeId = null;
let hyperTextLoadPromise = null;
let hyperTextLoadingRecipeId = null;

let isFetchingQueue = false;
let noMoreRecipes = false;
let isReacting = false;

let activeCardEl = null;
let secondCardEl = null;
let secondCardRecipe = null;

/* =========================================================
   Lock для сериализации сетевых запросов следующего рецепта
========================================================= */

let fetchLockPromise = null;

async function withFetchLock(fn) {
    while (fetchLockPromise) {
        try {
            await fetchLockPromise;
        } catch (_) {
            // игнорируем ошибку предыдущего запроса
        }
    }

    let release;
    fetchLockPromise = new Promise(resolve => {
        release = resolve;
    });

    try {
        return await fn();
    } finally {
        fetchLockPromise = null;
        release();
    }
}


/* =========================================================
   1. ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ
========================================================= */

function formatIngredientMeasure(rawQuantity, rawCount) {
    return window.RecipeCard.formatIngredientMeasure(
        rawQuantity,
        rawCount
    );
}


function getActiveCardEl() {
    return activeCardEl || document.getElementById("recipe-card");
}


function ensureCardFrames() {
    const primary = document.getElementById("recipe-card");

    if (!primary) {
        return {
            active: null,
            second: null
        };
    }

    if (!activeCardEl) {
        activeCardEl = primary;
    }

    if (!secondCardEl) {
        const existing = document.getElementById("recipe-card-second");

        if (existing) {
            secondCardEl = existing;
        } else {
            secondCardEl = primary.cloneNode(true);
            secondCardEl.id = "recipe-card-second";
            secondCardEl.style.display = "none";
        }
    }

    // Держим оба каркаса рядом и перед заглушкой/кнопками реакций.
    if (primary.nextElementSibling !== secondCardEl) {
        primary.insertAdjacentElement("afterend", secondCardEl);
    }

    return {
        active: activeCardEl,
        second: secondCardEl
    };
}


function lockParentHeight(cardEl, lock) {
    const parent = cardEl?.parentElement;

    if (!parent) return;

    if (lock) {
        const h = cardEl.offsetHeight;

        if (h > 0) {
            parent.style.minHeight = `${h}px`;
        }
    } else {
        parent.style.minHeight = "";
    }
}

function setFlyOverLayer(cardEl, enabled) {
    if (!cardEl) return;

    if (enabled) {
        document.documentElement.classList.add("is-card-flying");
        document.body.classList.add("is-card-flying");

        cardEl.style.position = "relative";
        cardEl.style.zIndex = "1000";

        let parent = cardEl.parentElement;

        while (
            parent &&
            parent !== document.body &&
            parent !== document.documentElement
        ) {
            if (parent.dataset.flyLayerSaved !== "1") {
                parent.dataset.flyLayerSaved = "1";
                parent.dataset.prevZ = parent.style.zIndex || "";
                parent.dataset.prevOv = parent.style.overflow || "";
            }

            parent.style.zIndex = "999";

            if (getComputedStyle(parent).overflow === "hidden") {
                parent.style.overflow = "visible";
            }

            parent = parent.parentElement;
        }
    } else {
        document.documentElement.classList.remove("is-card-flying");
        document.body.classList.remove("is-card-flying");

        cardEl.style.position = "";
        cardEl.style.zIndex = "";

        let parent = cardEl.parentElement;

        while (
            parent &&
            parent !== document.body &&
            parent !== document.documentElement
        ) {
            if (parent.dataset.flyLayerSaved === "1") {
                parent.style.zIndex = parent.dataset.prevZ || "";
                parent.style.overflow = parent.dataset.prevOv || "";

                delete parent.dataset.flyLayerSaved;
                delete parent.dataset.prevZ;
                delete parent.dataset.prevOv;
            }

            parent = parent.parentElement;
        }
    }
}

/* =========================================================
   2. НАСТРОЙКИ ПОЛЬЗОВАТЕЛЯ
========================================================= */

function getUserPreferences() {
    try {
        const cached = localStorage.getItem("global_cache_equipment");

        if (cached) {
            return JSON.parse(cached);
        }
    } catch (e) {
        console.error(
            "[swipe.js] Ошибка чтения кеша оборудования:",
            e
        );
    }

    return {
        kitchen_equipment: [],
        allergies: [],
        diets: [],
        religions: []
    };
}


async function ensureUserPreferencesLoaded() {
    try {
        const cached = localStorage.getItem("global_cache_equipment");

        if (cached) {
            return JSON.parse(cached);
        }

        if (
            window.AuthAPI &&
            typeof window.AuthAPI.getCachedEquipment === "function"
        ) {
            return await window.AuthAPI.getCachedEquipment();
        }
    } catch (e) {
        console.error(
            "[swipe.js] Ошибка загрузки настроек пользователя:",
            e
        );
    }

    return getUserPreferences();
}


/* =========================================================
   3. РАБОТА С ОЧЕРЕДЬЮ РЕЦЕПТОВ
========================================================= */

function getQueue() {
    try {
        const raw = JSON.parse(
            sessionStorage.getItem(QUEUE_STORAGE_KEY)
        );

        if (!Array.isArray(raw)) {
            return [];
        }

        // Оставляем только валидные элементы и обрезаем до лимита
        return raw
            .filter(
                r =>
                    r &&
                    r.recipe_id !== undefined &&
                    r.recipe_id !== null
            )
            .slice(0, MAX_QUEUE_SIZE);
    } catch (_) {
        return [];
    }
}


function saveQueue(queue) {
    const limited = Array.isArray(queue)
        ? queue
            .filter(
                r =>
                    r &&
                    r.recipe_id !== undefined &&
                    r.recipe_id !== null
            )
            .slice(0, MAX_QUEUE_SIZE)
        : [];

    sessionStorage.setItem(
        QUEUE_STORAGE_KEY,
        JSON.stringify(limited)
    );
}


function getViewedRecipeIds() {
    try {
        const ids = JSON.parse(
            sessionStorage.getItem(VIEWED_RECIPES_KEY)
        );

        return Array.isArray(ids) ? ids : [];
    } catch (_) {
        return [];
    }
}


function saveViewedRecipeId(recipeId) {
    if (recipeId === undefined || recipeId === null) {
        return;
    }

    const ids = getViewedRecipeIds().filter(
        id => String(id) !== String(recipeId)
    );

    ids.push(recipeId);

    sessionStorage.setItem(
        VIEWED_RECIPES_KEY,
        JSON.stringify(
            ids.slice(-MAX_EXCLUDED_RECIPE_IDS)
        )
    );
}


/*
 * Собирает массив ID (до 50 штук) для гостя:
 * - последние показанные рецепты;
 * - рецепты в очереди;
 * - текущий рецепт;
 * - рецепт второго каркаса.
 *
 * Приоритет у активных ID (очередь + текущий + второй каркас).
 * История добивает оставшиеся слоты.
 * Итоговый список всегда не длиннее MAX_EXCLUDED_RECIPE_IDS.
 */

function getGuestExcludedRecipeIds() {
    const queueIds = getQueue()
        .map(recipe => recipe?.recipe_id)
        .filter(
            id => id !== undefined && id !== null
        );

    const currentId = currentRecipe?.recipe_id;
    const secondId = secondCardRecipe?.recipe_id;

    const activeIds = [
        ...queueIds,

        ...(currentId !== undefined && currentId !== null
            ? [currentId]
            : []),

        ...(secondId !== undefined && secondId !== null
            ? [secondId]
            : [])
    ];

    const activeKeys = new Set(
        activeIds.map(String)
    );

    const historyIds = getViewedRecipeIds().filter(
        id =>
            id !== undefined &&
            id !== null &&
            !activeKeys.has(String(id))
    );

    const uniqueActive = [];
    const seenActive = new Set();

    for (const id of activeIds) {
        const key = String(id);

        if (!seenActive.has(key)) {
            seenActive.add(key);
            uniqueActive.push(id);
        }
    }

    // Сначала сохраняем самые важные ID:
    // очередь, активную и подготовленную карточки.

    const limitedActive = uniqueActive.slice(
        -MAX_EXCLUDED_RECIPE_IDS
    );

    const historyLimit = Math.max(
        0,
        MAX_EXCLUDED_RECIPE_IDS - limitedActive.length
    );

    // Важно: slice(-0) в JS возвращает весь массив.
    // Поэтому при historyLimit === 0 берём пустой массив.
    const recentHistory = historyLimit > 0
        ? historyIds.slice(-historyLimit)
        : [];

    const result = [
        ...recentHistory,
        ...limitedActive
    ];

    // Гарантируем, что никогда не отдадим больше 50 ID
    const finalResult = result.slice(-MAX_EXCLUDED_RECIPE_IDS);

    sessionStorage.setItem(
        VIEWED_RECIPES_KEY,
        JSON.stringify(finalResult)
    );

    return finalResult;
}


/* =========================================================
   4. ЗАГРУЗКА ИНСТРУКЦИИ РЕЦЕПТА
========================================================= */

async function loadHyperTextContent(
    hyperTextValue,
    containerEl
) {
    return window.RecipeCard.loadHyperTextContent(
        hyperTextValue,
        containerEl
    );
}


async function loadCurrentRecipeHyperText() {
    if (!currentRecipe) return;

    const cardEl = getActiveCardEl();

    const stepsContainer =
        cardEl?.querySelector("#recipe-hyper-text") ||
        document.getElementById("recipe-hyper-text");

    if (!stepsContainer) return;

    const recipeId = currentRecipe.recipe_id;

    if (loadedHyperTextRecipeId === recipeId) {
        return;
    }

    // Если инструкция этого рецепта уже загружается,
    // используем существующий Promise.

    if (
        hyperTextLoadPromise &&
        hyperTextLoadingRecipeId === recipeId
    ) {
        return hyperTextLoadPromise;
    }

    const valueToLoad = currentHyperTextValue;

    const loadPromise = (async () => {
        await loadHyperTextContent(
            valueToLoad,
            stepsContainer
        );

        if (currentRecipe?.recipe_id === recipeId) {
            loadedHyperTextRecipeId = recipeId;
        }
    })();

    hyperTextLoadPromise = loadPromise;
    hyperTextLoadingRecipeId = recipeId;

    try {
        await loadPromise;
    } finally {
        // Старая загрузка не должна обнулить
        // ссылку на более новую загрузку.

        if (hyperTextLoadPromise === loadPromise) {
            hyperTextLoadPromise = null;
            hyperTextLoadingRecipeId = null;
        }
    }
}


/* =========================================================
   5. ОТОБРАЖЕНИЕ ОБОРУДОВАНИЯ
========================================================= */
function updateEquipmentVisibility(targetCardEl = null) {
    const cardEl = targetCardEl || getActiveCardEl();

    const container =
        cardEl?.querySelector("#recipe-equipment") ||
        document.getElementById("recipe-equipment");

    if (!container || !cardEl) return;

    let moreEl = container.querySelector(".equipment-more");

    if (moreEl) {
        moreEl.style.display = "none";
    }

    const pills = Array.from(
        container.querySelectorAll(".equipment-pill:not(.equipment-more)")
    );

    if (pills.length === 0) return;

    const isExpanded = cardEl.classList.contains("expanded");

    pills.forEach(pill => {
        pill.style.display = "";
    });

    if (isExpanded) return;

    const firstTop = pills[0].offsetTop;
    const visible = [];
    const hidden = [];

    pills.forEach(pill => {
        if (pill.offsetTop > firstTop + 4) {
            pill.style.display = "none";
            hidden.push(pill);
        } else {
            pill.style.display = "";
            visible.push(pill);
        }
    });

    if (hidden.length === 0) {
        if (moreEl) {
            moreEl.classList.remove("equipment-more-unavailable");
        }
        return;
    }

    if (!moreEl) {
        moreEl = document.createElement("span");
        moreEl.className = "equipment-pill equipment-more";
        moreEl.setAttribute("aria-hidden", "true");
        moreEl.textContent = "…";
        container.appendChild(moreEl);
    }

    moreEl.style.display = "";

    const placeMoreAfterLastVisible = () => {
        const lastVisible = visible[visible.length - 1];

        if (lastVisible && lastVisible.nextSibling !== moreEl) {
            lastVisible.after(moreEl);
        }
    };

    placeMoreAfterLastVisible();

    // Если многоточие не помещается, скрываем ещё одну пилюлю.
    while (
        visible.length > 0 &&
        moreEl.offsetTop > firstTop + 4
    ) {
        const last = visible.pop();

        if (!last) break;

        last.style.display = "none";
        hidden.push(last);

        placeMoreAfterLastVisible();
    }

    // Красное многоточие — только если ВСЁ скрытое оборудование есть.
    const allHiddenAvailable = hidden.every(pill =>
        pill.classList.contains("available")
    );

    moreEl.classList.toggle(
        "equipment-more-unavailable",
        !allHiddenAvailable
    );
}

/* =========================================================
   6. ПЕРЕСЧЁТ РАЗМЕРОВ КАРТОЧКИ
========================================================= */

function forceCardLayout(targetCardEl = null) {
    const cardEl = targetCardEl || getActiveCardEl();

    if (!cardEl) return;

    cardEl.style.height = "";
    cardEl.style.maxHeight = "";
    cardEl.style.overflow = "";

    void cardEl.offsetHeight;
}


/* =========================================================
   7. ЗАПОЛНЕНИЕ КАРКАСА КАРТОЧКИ
========================================================= */

async function fillCardFrame(
    cardEl,
    recipe,
    { visible = true } = {}
) {
    if (!cardEl || !recipe) return;

    cardEl.style.display = "flex";

    if (
        window.RecipeCard &&
        typeof window.RecipeCard.fill === "function"
    ) {
        await window.RecipeCard.fill(
            cardEl,
            recipe,
            {
                starSrc: "/swipe/star.svg",
                loadHyperText: false,
                hyperTextPlaceholder:
                    "Нажмите «Посмотреть рецепт», чтобы загрузить инструкцию."
            }
        );
    }

    cardEl.classList.remove(
        "swipe-left",
        "swipe-right",
        "expanded"
    );

    const btnText = cardEl.querySelector(
        "#toggle-btn-text"
    );

    const toggleBtn = cardEl.querySelector(
        "#toggle-recipe-btn"
    );

    if (btnText) {
        btnText.innerText = "Посмотреть рецепт";
    }

    if (toggleBtn) {
        toggleBtn.disabled = false;
        toggleBtn.dataset.loading = "false";
    }

    setFlyOverLayer(cardEl, false);

    cardEl.style.transition = "";
    cardEl.style.transform = "";
    cardEl.style.opacity = "";

    updateEquipmentVisibility(cardEl);
    forceCardLayout(cardEl);

    if (!visible) {
        cardEl.style.display = "none";
    }
}


/* =========================================================
   8. ПОЛУЧЕНИЕ СЛЕДУЮЩЕГО РЕЦЕПТА
========================================================= */

async function takeNextRecipeFromQueue() {
    const queue = getQueue();

    if (queue.length > 0) {
        const nextCard = queue.shift();

        saveQueue(queue);

        /*
         * ВАЖНО:
         * Здесь не запускаем fillQueueInBackground().
         *
         * Сначала рецепт должен попасть в secondCardRecipe.
         * Только после этого можно запускать фоновое заполнение.
         */

        return nextCard;
    }

    if (!noMoreRecipes) {
        try {
            return await fetchSingleRecipe();
        } catch (err) {
            handleLoadError(err);
            return null;
        }
    }

    return null;
}


/* =========================================================
   9. ЗАПОЛНЕНИЕ ВТОРОГО КАРКАСА
========================================================= */

async function refillSecondCardFrame() {
    const { second } = ensureCardFrames();

    if (!second) return;

    const nextRecipe = await takeNextRecipeFromQueue();

    /*
     * Сначала закрепляем рецепт за вторым каркасом.
     * Это необходимо, чтобы следующий запрос backend
     * учитывал ID уже подготовленного рецепта.
     */

    secondCardRecipe = nextRecipe;

    if (nextRecipe) {
        await fillCardFrame(
            second,
            nextRecipe,
            { visible: false }
        );
    } else {
        second.style.display = "none";
    }

    // Теперь фоновая загрузка учитывает второй каркас.

    fillQueueInBackground();
}


/* =========================================================
   10. АНИМАЦИЯ ВОЗВРАТА КАРТОЧКИ
========================================================= */

function animateCardReturn(
    cardEl,
    returnDirection
) {
    if (!cardEl || returnDirection === 0) return;

    const distance =
        window.innerWidth + cardEl.offsetWidth;

    lockParentHeight(cardEl, true);
    setFlyOverLayer(cardEl, true);

    cardEl.style.transition = "none";

    cardEl.style.transform =
        `translate3d(${returnDirection * distance}px, 0, 0) rotate(${returnDirection * 15}deg)`;

    cardEl.style.opacity = "0";

    void cardEl.offsetWidth;

    cardEl.style.transition =
        "transform 0.35s ease, opacity 0.35s ease";

    cardEl.style.transform =
        "translate3d(0, 0, 0) rotate(0deg)";

    cardEl.style.opacity = "1";

    setTimeout(() => {
        setFlyOverLayer(cardEl, false);
        lockParentHeight(cardEl, false);

        cardEl.style.transition = "";
        cardEl.style.transform = "";
        cardEl.style.opacity = "";
    }, 360);
}


/* =========================================================
   11. ОТОБРАЖЕНИЕ ТЕКУЩЕГО РЕЦЕПТА
========================================================= */

async function renderRecipe(
    recipe,
    returnDirection = 0
) {
    const {
        active,
        second
    } = ensureCardFrames();

    const emptyEl = document.getElementById("empty-state");
    const controlsEl = document.getElementById("reaction-controls");

    if (!recipe) {
        currentRecipe = null;
        secondCardRecipe = null;

        if (active) {
            setFlyOverLayer(active, false);
            lockParentHeight(active, false);

            active.style.display = "none";
        }

        if (second) {
            setFlyOverLayer(second, false);
            lockParentHeight(second, false);

            second.style.display = "none";
        }

        if (controlsEl) {
            controlsEl.style.display = "none";
        }

        if (emptyEl) {
            emptyEl.style.display = "flex";
        }

        document.documentElement.classList.remove(
            "is-recipe-expanded"
        );

        document.body.classList.remove(
            "is-recipe-expanded"
        );

        return;
    }

    currentRecipe = recipe;

    saveViewedRecipeId(recipe.recipe_id);

    currentHyperTextValue =
        recipe["hyper-text"] ||
        recipe.hyper_text ||
        "";

    loadedHyperTextRecipeId = null;
    hyperTextLoadPromise = null;
    hyperTextLoadingRecipeId = null;

    if (active) {
        active.style.display = "flex";
    }

    if (controlsEl) {
        controlsEl.style.display = "flex";
    }

    if (emptyEl) {
        emptyEl.style.display = "none";
    }

    document.documentElement.classList.remove(
        "is-recipe-expanded"
    );

    document.body.classList.remove(
        "is-recipe-expanded"
    );

    await fillCardFrame(
        active,
        recipe,
        { visible: true }
    );

    if (returnDirection !== 0) {
        animateCardReturn(
            active,
            returnDirection
        );
    }

    await refillSecondCardFrame();
}


/* =========================================================
   12. ЗАГРУЗКА ОДНОГО РЕЦЕПТА С BACKEND
========================================================= */

async function fetchSingleRecipe() {
    return withFetchLock(async () => {
        let retries404 = 0;

        while (!noMoreRecipes) {
            let nextRes;

            try {
                const excludedRecipeIds =
                    getGuestExcludedRecipeIds();

                nextRes = await window.AuthAPI.getNextRecipeId(
                    excludedRecipeIds
                );

            } catch (error) {
                error.recipeEndpoint = "next";

                if (error.status === 404) {
                    noMoreRecipes = true;
                    return null;
                }

                throw error;
            }

            if (
                Array.isArray(nextRes?.recipes) &&
                nextRes.recipes.length === 0
            ) {
                noMoreRecipes = true;
                return null;
            }

            if (!nextRes || !nextRes.recipe_id) {
                const error = new Error(
                    "Бэкенд не вернул recipe_id"
                );

                error.recipeEndpoint = "next";

                throw error;
            }

            try {
                return await window.AuthAPI.getRecipeById(
                    nextRes.recipe_id
                );

            } catch (error) {
                if (error.status === 404) {

                    /*
                     * Недоступный рецепт добавляется
                     * в историю исключений.
                     *
                     * Это предотвращает повторное получение
                     * того же ID от backend.
                     */

                    saveViewedRecipeId(nextRes.recipe_id);

                    retries404 += 1;

                    console.warn(
                        `[swipe.js] Рецепт ${nextRes.recipe_id} недоступен. Запрашиваем следующий.`
                    );

                    if (retries404 >= MAX_404_RETRIES_PER_FETCH) {
                        console.warn(
                            "[swipe.js] Слишком много 404 подряд. Прекращаем попытки в этом запросе."
                        );
                        return null;
                    }

                    continue;
                }

                error.recipeEndpoint = "recipe";

                throw error;
            }
        }

        return null;
    });
}


/* =========================================================
   13. ФОНОВОЕ ЗАПОЛНЕНИЕ ОЧЕРЕДИ
========================================================= */

async function fillQueueInBackground() {
    if (isFetchingQueue || noMoreRecipes) {
        return;
    }

    isFetchingQueue = true;

    try {
        while (
            getQueue().length < MAX_QUEUE_SIZE &&
            !noMoreRecipes
        ) {
            const recipe = await fetchSingleRecipe();

            if (!recipe) {
                break;
            }

            const queue = getQueue();

            if (queue.length >= MAX_QUEUE_SIZE) {
                break;
            }

            queue.push(recipe);
            saveQueue(queue);
        }

    } catch (error) {
        handleLoadError(error);

    } finally {
        isFetchingQueue = false;
    }
}


/* =========================================================
   14. ОБРАБОТКА ОШИБОК ЗАГРУЗКИ
========================================================= */

async function handleLoadError(error) {
    if (
        error.status === 500 ||
        error.status === 0
    ) {
        await alert(
            "Технические шоколадки, уже чиним! Попробуйте обновить страницу чуть позже."
        );

    } else if (error.status === 401) {
        await alert(
            "Вы не авторизованы. Пожалуйста, войдите в аккаунт!"
        );

        window.location.href = "/login/";

    } else if (error.status === 404) {

        if (error.recipeEndpoint === "next") {
            noMoreRecipes = true;

            if (
                !currentRecipe &&
                !secondCardRecipe &&
                getQueue().length === 0
            ) {
                renderRecipe(null);
            }
        }

    } else {
        console.error(
            "[swipe.js] Ошибка загрузки рецепта:",
            error
        );
    }
}


/* =========================================================
   15. ПЕРЕКЛЮЧЕНИЕ НА СЛЕДУЮЩУЮ КАРТОЧКУ
========================================================= */

async function showNextFromQueue(
    returnDirection = 0
) {
    const {
        active,
        second
    } = ensureCardFrames();

    /*
     * СЦЕНАРИЙ 1:
     * Второй каркас уже содержит следующий рецепт.
     *
     * Просто меняем каркасы местами.
     */

    if (secondCardRecipe && second) {
        const outgoingFrame = active;
        const incomingFrame = second;

        if (outgoingFrame) {
            lockParentHeight(outgoingFrame, true);
        }

        // Назначаем подготовленный рецепт текущим.

        currentRecipe = secondCardRecipe;
        secondCardRecipe = null;

        saveViewedRecipeId(
            currentRecipe.recipe_id
        );

        currentHyperTextValue =
            currentRecipe["hyper-text"] ||
            currentRecipe.hyper_text ||
            "";

        loadedHyperTextRecipeId = null;
        hyperTextLoadPromise = null;
        hyperTextLoadingRecipeId = null;

        // Старый активный каркас становится вторым.

        if (outgoingFrame) {
            setFlyOverLayer(outgoingFrame, false);

            outgoingFrame.id = "recipe-card-second";

            outgoingFrame.style.display = "none";
            outgoingFrame.style.transition = "";
            outgoingFrame.style.transform = "";
            outgoingFrame.style.opacity = "";
        }

        // Подготовленный каркас становится активным.

        incomingFrame.id = "recipe-card";

        incomingFrame.style.touchAction = "pan-y";
        incomingFrame.style.display = "flex";

        incomingFrame.classList.remove(
            "swipe-left",
            "swipe-right",
            "expanded"
        );

        document.documentElement.classList.remove(
            "is-recipe-expanded"
        );

        document.body.classList.remove(
            "is-recipe-expanded"
        );

        const btnText = incomingFrame.querySelector(
            "#toggle-btn-text"
        );

        if (btnText) {
            btnText.innerText = "Посмотреть рецепт";
        }

        updateEquipmentVisibility(incomingFrame);
        forceCardLayout(incomingFrame);

        if (returnDirection !== 0) {
            animateCardReturn(
                incomingFrame,
                returnDirection
            );
        } else {
            lockParentHeight(incomingFrame, false);
        }

        // Фиксируем новые ссылки на каркасы.

        activeCardEl = incomingFrame;
        secondCardEl = outgoingFrame;

        // Заполняем освободившийся второй каркас.

        await refillSecondCardFrame();

        return;
    }


    /*
     * СЦЕНАРИЙ 2:
     * Второй каркас пуст.
     *
     * Берём следующий рецепт непосредственно из очереди.
     */

    const queue = getQueue();

    if (queue.length > 0) {
        const nextCard = queue.shift();

        saveQueue(queue);

        await renderRecipe(
            nextCard,
            returnDirection
        );

        fillQueueInBackground();

    } else if (!noMoreRecipes) {

        try {
            const freshCard = await fetchSingleRecipe();

            await renderRecipe(
                freshCard,
                returnDirection
            );

            fillQueueInBackground();

        } catch (err) {
            handleLoadError(err);
        }

    } else {
        currentRecipe = null;

        renderRecipe(null);
    }
}


/* =========================================================
   16. ОБРАБОТКА РЕАКЦИЙ
========================================================= */

async function handleReaction(action) {
    if (!currentRecipe || isReacting) {
        return;
    }

    /*
     * Избранное доступно только авторизованным пользователям.
     */

    if (
        action === "favorite" &&
        (
            !window.AuthAPI ||
            !window.AuthAPI.isAuthenticated()
        )
    ) {
        const goLogin = confirm(
            "Добавление в избранное доступно только авторизованным пользователям. Перейти на страницу входа?"
        );

        if (goLogin) {
            window.location.href = "/login/";
        }

        return;
    }

    isReacting = true;

    /*
     * Сохраняем ID именно активного рецепта.
     *
     * Даже если DOM-каркас поменяется,
     * реакция должна относиться к этому ID.
     */

    const reactedRecipeId = currentRecipe.recipe_id;

    const cardEl = getActiveCardEl();

    try {
        await window.AuthAPI.sendRecipeReaction(
            reactedRecipeId,
            action
        );

    } catch (error) {

        /*
         * ВАЖНО:
         * При любой ошибке карточка остаётся на экране.
         * Переключение возможно только после успешного
         * подтверждения реакции сервером.
         */

        if (error.status === 401) {

            if (
                confirm(
                    "Вы не авторизованы! Хотите перейти на страницу входа?"
                )
            ) {
                window.location.href = "/login/";
            }

        } else if (error.status === 404) {

            await alert(
                "Этот рецепт больше недоступен. Реакция не сохранена."
            );

        } else if (
            error.status === 500 ||
            error.status === 0
        ) {

            await alert(
                "Технические шоколадки, уже чиним! Попробуйте ещё раз."
            );

        } else {

            console.error(
                "[swipe.js] Не удалось сохранить реакцию:",
                error
            );

            await alert(
                "Не удалось сохранить реакцию. Попробуйте ещё раз."
            );
        }

        isReacting = false;

        return;
    }


    /*
     * Реакция успешно сохранена.
     * Теперь можно запускать анимацию ухода карточки.
     */

    const direction =
        action === "dislike" ? -1 : 1;

    if (!cardEl) {
        try {
            await showNextFromQueue(direction);
        } finally {
            isReacting = false;
        }

        return;
    }

    const distance =
        window.innerWidth + cardEl.offsetWidth;

    lockParentHeight(cardEl, true);
    setFlyOverLayer(cardEl, true);

    cardEl.style.transition =
        "transform 0.35s ease, opacity 0.35s ease";

    cardEl.style.transform =
        `translate3d(${direction * distance}px, 0, 0) rotate(${direction * 15}deg)`;

    cardEl.style.opacity = "0";

    let finished = false;

    const finishAnimation = async () => {
        if (finished) return;

        finished = true;

        clearTimeout(fallbackTimer);

        cardEl.removeEventListener(
            "transitionend",
            onTransitionEnd
        );

        try {
            await showNextFromQueue(direction);

        } finally {
            isReacting = false;
        }
    };

    const onTransitionEnd = (event) => {
        if (
            event.target === cardEl &&
            event.propertyName === "transform"
        ) {
            finishAnimation();
        }
    };

    cardEl.addEventListener(
        "transitionend",
        onTransitionEnd
    );

    // Запасной вариант, если transitionend не сработает.

    const fallbackTimer = setTimeout(
        finishAnimation,
        380
    );
}


/* =========================================================
   17. ОБРАБОТКА СВАЙПОВ
========================================================= */

function initTouchSwipe() {
    const {
        active,
        second
    } = ensureCardFrames();

    if (!active) return;

    let startX = 0;
    let currentX = 0;

    let isDragging = false;
    let activePointerId = null;

    let draggedCardEl = null;

    active.style.touchAction = "pan-y";

    if (second) {
        second.style.touchAction = "pan-y";
    }


    function resetCardInstantly(targetCard = null) {
        const currentCard =
            targetCard ||
            draggedCardEl ||
            getActiveCardEl();

        if (!currentCard) return;

        setFlyOverLayer(currentCard, false);
        lockParentHeight(currentCard, false);

        currentCard.style.transition = "none";
        currentCard.style.transform = "";
        currentCard.style.opacity = "";

        void currentCard.offsetWidth;

        currentCard.style.transition = "";
    }


    function onPointerDown(event) {
        const currentCard = getActiveCardEl();

        if (
            !currentCard ||
            currentCard.classList.contains("expanded")
        ) {
            return;
        }

        if (!currentCard.contains(event.target)) {
            return;
        }

        if (
            event.target.closest(
                "button, a, input, textarea, select, #toggle-recipe-btn"
            )
        ) {
            return;
        }

        if (isReacting || !currentRecipe) {
            return;
        }

        if (event.button !== 0) {
            return;
        }

        startX = event.clientX;
        currentX = startX;

        isDragging = true;

        activePointerId = event.pointerId;
        draggedCardEl = currentCard;

        lockParentHeight(currentCard, true);
        setFlyOverLayer(currentCard, true);

        currentCard.style.transition = "none";

        try {
            currentCard.setPointerCapture(
                event.pointerId
            );
        } catch (_) {}
    }


    function onPointerMove(event) {
        const currentCard =
            draggedCardEl ||
            getActiveCardEl();

        if (
            !currentCard ||
            !isDragging ||
            event.pointerId !== activePointerId
        ) {
            return;
        }

        if (
            isReacting ||
            currentCard.classList.contains("expanded")
        ) {
            return;
        }

        currentX = event.clientX;

        const diffX = currentX - startX;

        const rotation = diffX * 0.04;

        currentCard.style.transform =
            `translate3d(${diffX}px, 0, 0) rotate(${rotation}deg)`;
    }


    function onPointerUp(event) {
        if (
            !isDragging ||
            event.pointerId !== activePointerId
        ) {
            return;
        }

        const currentCard =
            draggedCardEl ||
            getActiveCardEl();

        const diffX = event.clientX - startX;

        isDragging = false;
        activePointerId = null;
        draggedCardEl = null;

        if (currentCard) {
            try {
                currentCard.releasePointerCapture(
                    event.pointerId
                );
            } catch (_) {}
        }

        const swipeThreshold = Math.max(
            90,
            (currentCard?.offsetWidth || 300) * 0.22
        );

        if (Math.abs(diffX) >= swipeThreshold) {

            handleReaction(
                diffX > 0 ? "like" : "dislike"
            );

        } else {
            resetCardInstantly(currentCard);
        }
    }


    function onPointerCancel(event) {
        if (
            !isDragging ||
            event.pointerId !== activePointerId
        ) {
            return;
        }

        const currentCard =
            draggedCardEl ||
            getActiveCardEl();

        isDragging = false;
        activePointerId = null;
        draggedCardEl = null;

        resetCardInstantly(currentCard);
    }


    active.addEventListener(
        "pointerdown",
        onPointerDown
    );

    if (second) {
        second.addEventListener(
            "pointerdown",
            onPointerDown
        );
    }

    document.addEventListener(
        "pointermove",
        onPointerMove
    );

    document.addEventListener(
        "pointerup",
        onPointerUp
    );

    document.addEventListener(
        "pointercancel",
        onPointerCancel
    );
}


/* =========================================================
   18. ИНИЦИАЛИЗАЦИЯ ЛЕНТЫ
========================================================= */

document.addEventListener(
    "DOMContentLoaded",
    async () => {

        ensureCardFrames();

        const favBtn = document.getElementById(
            "btn-favorite"
        );

        const isAuth =
            window.AuthAPI &&
            window.AuthAPI.isAuthenticated();

        if (favBtn) {
            if (!isAuth) {

                favBtn.disabled = true;
                favBtn.style.opacity = "0.4";
                favBtn.style.cursor = "not-allowed";

                favBtn.title =
                    "Войдите в аккаунт, чтобы добавлять в избранное";

            } else {

                favBtn.disabled = false;

                favBtn.addEventListener(
                    "click",
                    () => handleReaction("favorite")
                );
            }
        }

        document.getElementById("btn-dislike")?.addEventListener(
            "click",
            () => handleReaction("dislike")
        );

        document.getElementById("btn-like")?.addEventListener(
            "click",
            () => handleReaction("like")
        );

        initTouchSwipe();

        await ensureUserPreferencesLoaded();

        const queue = getQueue();

        if (queue.length > 0) {

            const firstCard = queue.shift();

            saveQueue(queue);

            await renderRecipe(firstCard);

            fillQueueInBackground();

        } else {

            try {
                const firstRecipe = await fetchSingleRecipe();

                await renderRecipe(firstRecipe);

                fillQueueInBackground();

            } catch (error) {
                handleLoadError(error);
            }
        }
    }
);


/* =========================================================
   19. РАСКРЫТИЕ И СВОРАЧИВАНИЕ КАРТОЧКИ
========================================================= */

document.addEventListener(
    "DOMContentLoaded",
    () => {

        function withTimeout(
            promise,
            ms = 1200
        ) {
            return Promise.race([
                promise,

                new Promise(resolve => {
                    setTimeout(resolve, ms);
                })
            ]);
        }


        function waitForImagesInContainer(containerEl) {
            const imgs = Array.from(
                containerEl?.querySelectorAll("img") || []
            );

            if (imgs.length === 0) {
                return Promise.resolve();
            }

            const loadPromises = imgs.map(img => {

                if (img.complete) {
                    return Promise.resolve();
                }

                return new Promise(resolve => {

                    const done = () => resolve();

                    img.addEventListener(
                        "load",
                        done,
                        { once: true }
                    );

                    img.addEventListener(
                        "error",
                        done,
                        { once: true }
                    );
                });
            });

            return withTimeout(
                Promise.all(loadPromises),
                1200
            );
        }


        document.querySelector(".main-content")?.addEventListener(
            "click",
            async (e) => {

                const toggleBtn = e.target.closest(
                    "#toggle-recipe-btn"
                );

                if (!toggleBtn) return;

                const cardEl = toggleBtn.closest(
                    ".frame-16"
                );

                // Игнорируем кнопку скрытой карточки.

                if (
                    !cardEl ||
                    cardEl !== getActiveCardEl()
                ) {
                    return;
                }

                if (
                    toggleBtn.dataset.loading === "true"
                ) {
                    return;
                }

                const btnText = toggleBtn.querySelector(
                    "#toggle-btn-text"
                );

                const isCurrentlyExpanded =
                    cardEl.classList.contains("expanded");


                /* -----------------------------------------
                   РАСКРЫТИЕ КАРТОЧКИ
                ----------------------------------------- */

                if (!isCurrentlyExpanded) {

                    toggleBtn.dataset.loading = "true";
                    toggleBtn.disabled = true;

                    if (btnText) {
                        btnText.innerText = "Загрузка...";
                    }

                    try {

                        if (
                            typeof loadCurrentRecipeHyperText === "function"
                        ) {
                            await withTimeout(
                                loadCurrentRecipeHyperText(),
                                1500
                            );
                        }

                        const stepsContainer = cardEl.querySelector(
                            "#recipe-hyper-text"
                        );

                        await waitForImagesInContainer(
                            stepsContainer
                        );

                    } catch (err) {

                        console.error(
                            "[swipe.js] Ошибка при раскрытии рецепта:",
                            err
                        );

                    } finally {

                        toggleBtn.dataset.loading = "false";
                        toggleBtn.disabled = false;

                        /*
                         * Пока загружался рецепт,
                         * активная карточка могла смениться.
                         */

                        if (cardEl !== getActiveCardEl()) {

                            if (btnText) {
                                btnText.innerText = "Посмотреть рецепт";
                            }

                            return;
                        }

                        cardEl.classList.add("expanded");

                        document.documentElement.classList.add(
                            "is-recipe-expanded"
                        );

                        document.body.classList.add(
                            "is-recipe-expanded"
                        );

                        updateEquipmentVisibility(cardEl);

                        forceCardLayout(cardEl);

                        if (btnText) {
                            btnText.innerText = "Свернуть";
                        }

                        const yOffset = -80;

                        const y =
                            cardEl.getBoundingClientRect().top +
                            window.pageYOffset +
                            yOffset;

                        window.scrollTo({
                            top: Math.max(0, y),
                            behavior: "smooth"
                        });
                    }


                /* -----------------------------------------
                   СВОРАЧИВАНИЕ КАРТОЧКИ
                ----------------------------------------- */

                } else {

                    const yOffset = -80;

                    const y = Math.max(
                        0,
                        cardEl.getBoundingClientRect().top +
                        window.pageYOffset +
                        yOffset
                    );

                    const currentScroll =
                        window.pageYOffset ||
                        document.documentElement.scrollTop ||
                        0;


                    const finishCollapse = () => {

                        cardEl.classList.remove("expanded");

                        document.documentElement.classList.remove(
                            "is-recipe-expanded"
                        );

                        document.body.classList.remove(
                            "is-recipe-expanded"
                        );

                        if (btnText) {
                            btnText.innerText = "Посмотреть рецепт";
                        }

                        updateEquipmentVisibility(cardEl);

                        forceCardLayout(cardEl);
                    };


                    if (Math.abs(currentScroll - y) > 4) {

                        window.scrollTo({
                            top: y,
                            behavior: "smooth"
                        });

                        let done = false;

                        const onScrollEnd = () => {

                            if (done) return;

                            const now =
                                window.pageYOffset ||
                                document.documentElement.scrollTop ||
                                0;

                            if (Math.abs(now - y) <= 4) {

                                done = true;

                                window.removeEventListener(
                                    "scroll",
                                    onScrollEnd
                                );

                                clearTimeout(fallbackTimer);

                                finishCollapse();
                            }
                        };


                        const fallbackTimer = setTimeout(
                            () => {

                                if (done) return;

                                done = true;

                                window.removeEventListener(
                                    "scroll",
                                    onScrollEnd
                                );

                                finishCollapse();

                            },
                            350
                        );


                        window.addEventListener(
                            "scroll",
                            onScrollEnd,
                            { passive: true }
                        );

                    } else {

                        finishCollapse();
                    }
                }
            }
        );
    }
);
/**
- ДЛЯ ЧЕГО: Оживляет тумблеры, подгружает сохраненные фильтры при старте страницы
- (сначала из кеша, если пусто — с сервера по GET /api/db/me/preferences и складывает в кеш)
- и при сохранении отправляет актуальные настройки на бэк, делает обратный GET и кладет в кеш.
 */

document.addEventListener("DOMContentLoaded", async () => {
    const toggles = document.querySelectorAll(".div11");
    const isAuth = Boolean(window.AuthAPI && typeof window.AuthAPI.isAuthenticated === "function" && window.AuthAPI.isAuthenticated());

    function applyPreferencesToToggles(prefsData) {
        if (!prefsData) return;

        toggles.forEach(toggle => {
            const type = toggle.getAttribute("data-type"); // allergy, diet, religion, equipment
            const id = toggle.getAttribute("data-id");     // nuts, fish, halal и т.д.

            let shouldBeActive = false;

            if (type === "allergy" && prefsData.allergies?.includes(id)) {
                shouldBeActive = true;
            } else if (type === "diet" && prefsData.diets?.includes(id)) {
                shouldBeActive = true;
            } else if (type === "religion" && prefsData.religions?.includes(id)) {
                shouldBeActive = true;
            } else if (type === "equipment" && prefsData.kitchen_equipment?.includes(id)) {
                shouldBeActive = true;
            }

            if (shouldBeActive) {
                toggle.classList.add("active");
            } else {
                toggle.classList.remove("active");
            }
        });
    }

    // 1. Анимация ручного переключения тумблеров по клику
    toggles.forEach(toggle => {
        toggle.addEventListener("click", () => {
            toggle.classList.toggle("active");
        });
    });

    // 2. ДИНАМИЧЕСКАЯ ПОДГРУЗКА: Сначала читаем кеш, при отсутствии — запрашиваем GET и кешируем
    try {
        if (!isAuth && typeof window.AuthAPI.getCachedEquipment === "function") {
            const guestData = await window.AuthAPI.getCachedEquipment();
            applyPreferencesToToggles(guestData);
            console.log("[filter.js] Загружены гостевые настройки из кеша:", guestData);
        } else if (typeof window.AuthAPI.getCachedEquipment === "function") {
            const loadedData = await window.AuthAPI.getCachedEquipment();
            console.log("[filter.js] Настройки готовы (из кеша или после GET /api/db/me/preferences):", loadedData);
            applyPreferencesToToggles(loadedData);
        } else {
            const savedData = await window.AuthAPI.getPreferences();
            applyPreferencesToToggles(savedData);
        }
    } catch (loadError) {
        console.warn("[filter.js] Не удалось загрузить настройки (возможно, это первый вход гостя):", loadError.message);
    }

    const saveBtn = document.querySelector(".frame-40");
    if (saveBtn) {
        saveBtn.addEventListener("click", async () => {
            const payload = {
                allergies: [],
                diets: [],
                religions: [],
                kitchen_equipment: []
            };

            toggles.forEach(toggle => {
                if (!toggle.classList.contains("active")) return;

                const type = toggle.getAttribute("data-type");
                const id = toggle.getAttribute("data-id");
                if (!id) return;

                if (type === "allergy" && !payload.allergies.includes(id)) {
                    payload.allergies.push(id);
                } else if (type === "diet" && !payload.diets.includes(id)) {
                    payload.diets.push(id);
                } else if (type === "religion" && !payload.religions.includes(id)) {
                    payload.religions.push(id);
                } else if (type === "equipment" && !payload.kitchen_equipment.includes(id)) {
                    payload.kitchen_equipment.push(id);
                }
            });

            console.log(
                "===> [filter.js] Сохраняем настройки (PATCH -> GET -> кеш):",
                payload
            );

            try {
                const response = await window.AuthAPI.updatePreferences(payload);

                if (
                    response &&
                    (
                        response.code === 200 ||
                        response.state === "OK" ||
                        String(response.state || "").startsWith("OK")
                    )
                ) {
                    if (response.preferences) {
                        applyPreferencesToToggles(response.preferences);
                    }
                    await alert("✨ Изменения успешно сохранены! Профиль обновлен. ✨");
                    window.location.href = "/account/";
                } else {
                    await alert("Не удалось подтвердить сохранение настроек. Попробуйте ещё раз.");
                }

            } catch (error) {
                await alert(`Ошибка сохранения: ${error.message}`);
            }
        });
    }

});
/**
 * ДЛЯ ЧЕГО: Это единый глобальный сервис авторизации и поддержания сессии.
 * Он управляет сетевыми запросами и глобальным кешем в localStorage.
 */

// API на том же хосте: запросы идут на /api/...
const API_BASE = "";
const AVATAR_CACHE_KEY = "global_cache_avatar";
const EQUIPMENT_CACHE_KEY = "global_cache_equipment";
const AVATAR_MAX_DIMENSION = 512;
const AVATAR_JPEG_QUALITY = 0.82;

class ApiError extends Error {
    constructor(message, status, data) {
        super(message);
        this.name = "ApiError";
        this.status = status;
        this.data = data;
    }
}

const tokenStorage = {
    get() { return localStorage.getItem("accessToken"); },
    set(token) { localStorage.setItem("accessToken", token); },
    clear() { localStorage.removeItem("accessToken"); }
};

function clearAllSessionCache() {
    tokenStorage.clear();
    localStorage.removeItem("username");
    localStorage.removeItem("email");
    localStorage.removeItem("global_cache_profile");
    localStorage.removeItem("global_cache_avatar");
    localStorage.removeItem(EQUIPMENT_CACHE_KEY);
    localStorage.removeItem("guest_cache_liked_ids");
    localStorage.removeItem("guest_cache_disliked_ids");
    localStorage.removeItem("auth_cache_reaction_like");
    localStorage.removeItem("auth_cache_reaction_dislike");
    localStorage.removeItem("auth_cache_reaction_favorite");
    sessionStorage.removeItem("recipeQueue");
    sessionStorage.removeItem("selectedRecipe");
}

function handleExpiredSession({ redirectToSwipeOnDecline = true } = {}) {
    clearAllSessionCache();
    if (window.AuthAPI && typeof window.AuthAPI.updateHeaderUI === "function") {
        window.AuthAPI.updateHeaderUI();
    }
    if (window.AuthAPI && typeof window.AuthAPI.handleExpiredSession === "function") {
        return window.AuthAPI.handleExpiredSession({ redirectToSwipeOnDecline });
    }
    return Promise.resolve(false);
}

function normalizePreferences(preferencesData) {
    return {
        allergies: Array.isArray(preferencesData?.allergies) ? preferencesData.allergies : [],
        diets: Array.isArray(preferencesData?.diets) ? preferencesData.diets : [],
        religions: Array.isArray(preferencesData?.religions) ? preferencesData.religions : [],
        kitchen_equipment: Array.isArray(preferencesData?.kitchen_equipment) ? preferencesData.kitchen_equipment : []
    };
}

function readCachedEquipment() {
    try {
        const cached = localStorage.getItem(EQUIPMENT_CACHE_KEY);
        if (cached) {
            return normalizePreferences(JSON.parse(cached));
        }
    } catch (_) {}
    return null;
}

function writeCachedEquipment(preferencesData) {
    const normalized = normalizePreferences(preferencesData);
    try {
        localStorage.setItem(EQUIPMENT_CACHE_KEY, JSON.stringify(normalized));
    } catch (e) {
        console.warn("[api.js] Не удалось сохранить фильтры в кеш localStorage:", e);
    }
    return normalized;
}

function clearCachedEquipment() {
    try {
        localStorage.removeItem(EQUIPMENT_CACHE_KEY);
    } catch (_) {}
}

function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
        if (!blob) {
            resolve(null);
            return;
        }
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
        reader.onerror = () => reject(new Error("Не удалось прочитать изображение"));
        reader.readAsDataURL(blob);
    });
}

function loadImageElement(src) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("Не удалось декодировать изображение"));
        img.src = src;
    });
}

async function compressAvatarFile(file, {
    maxDimension = AVATAR_MAX_DIMENSION,
    quality = AVATAR_JPEG_QUALITY
} = {}) {
    if (!file || !(file instanceof Blob)) {
        return file;
    }
    if (!file.type || !file.type.startsWith("image/") || file.type === "image/svg+xml") {
        return file;
    }

    const objectUrl = URL.createObjectURL(file);
    try {
        const img = await loadImageElement(objectUrl);
        const origWidth = img.naturalWidth || img.width;
        const origHeight = img.naturalHeight || img.height;

        if (!origWidth || !origHeight) {
            return file;
        }

        const scale = Math.min(1, maxDimension / Math.max(origWidth, origHeight));
        const targetWidth = Math.max(1, Math.round(origWidth * scale));
        const targetHeight = Math.max(1, Math.round(origHeight * scale));

        const canvas = document.createElement("canvas");
        canvas.width = targetWidth;
        canvas.height = targetHeight;

        const ctx = canvas.getContext("2d");
        if (!ctx) {
            return file;
        }

        const mimeType = file.type === "image/png" ? "image/jpeg" : "image/jpeg";
        if (mimeType === "image/jpeg") {
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, targetWidth, targetHeight);
        }

        ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

        const compressedBlob = await new Promise((resolve) => {
            canvas.toBlob((blob) => resolve(blob), mimeType, quality);
        });

        if (!compressedBlob || compressedBlob.size === 0) {
            return file;
        }

        // Не ухудшаем файл, если сжатый вариант оказался крупнее оригинала (например, компактный GIF/PNG)
        if (scale === 1 && compressedBlob.size >= file.size) {
            return file;
        }

        const baseName = (file.name || "avatar").replace(/\.[^.]+$/, "");
        return new File([compressedBlob], `${baseName}.jpg`, {
            type: mimeType,
            lastModified: Date.now()
        });
    } catch (e) {
        console.warn("[api.js] Не удалось сжать аватарку, отправляем оригинал:", e);
        return file;
    } finally {
        URL.revokeObjectURL(objectUrl);
    }
}

function readCachedAvatar() {
    try {
        const cached = localStorage.getItem(AVATAR_CACHE_KEY);
        if (cached && (cached.startsWith("data:image/") || cached.startsWith("http") || cached.startsWith("/"))) {
            return cached;
        }
    } catch (_) {}
    return null;
}

function writeCachedAvatar(dataUrl) {
    if (!dataUrl || typeof dataUrl !== "string") return;
    try {
        localStorage.setItem(AVATAR_CACHE_KEY, dataUrl);
    } catch (e) {
        console.warn("[api.js] Не удалось сохранить аватарку в кеш localStorage:", e);
    }
}

function clearCachedAvatar() {
    try {
        localStorage.removeItem(AVATAR_CACHE_KEY);
    } catch (_) {}
}

/**
 * Достаёт username из ответа auth или из объекта профиля /api/db/me.
 * Не обрезает email по @ — имя всегда должно приходить с бэка.
 */
function pickUsername(...sources) {
    for (const source of sources) {
        if (!source) continue;

        if (typeof source === "string") {
            const trimmed = source.trim();
            if (trimmed) return trimmed;
            continue;
        }

        if (typeof source === "object") {
            const candidate =
                source.username ||
                source.user?.username ||
                source.name ||
                source.user?.name ||
                null;

            if (typeof candidate === "string" && candidate.trim()) {
                return candidate.trim();
            }
        }
    }
    return null;
}

function persistUsername(username) {
    if (typeof username === "string" && username.trim()) {
        localStorage.setItem("username", username.trim());
        return username.trim();
    }
    return null;
}

function formatAuthErrorMessage(status, rawState) {
    const state = String(rawState || "").trim();

    if (status === 400) {
        if (state === "Wrong verification code") return "Неверный код подтверждения.";
        if (state === "Invalid email") return "Некорректный формат Email.";
        return state || "Некорректные данные запроса.";
    }
    if (status === 401) {
        if (state === "User not found" || state === "Unauthorized") {
            return "Неверный логин или пароль. Проверьте введенные данные.";
        }
        return "Сессия истекла или указаны неверные данные.";
    }
    if (status === 404) {
        if (state === "User not found") {
            return "Пользователь с таким Email не найден.";
        }

        if (
            state === "Registration not found" ||
            state === "Verification code not found"
        ) {
            return "Заявка на регистрацию или код подтверждения не найдены.";
        }

        if (state === "Password recovery not found") {
            return "Запрос на восстановление пароля не найден. Начните восстановление заново.";
        }

        if (state === "Verification code not found") {
            return "Код подтверждения не найден. Запросите новый.";
        }

        return state || "Запрашиваемые данные не найдены.";
    }
    if (status === 409) {
        if (state === "Email already registered") return "Эта почта уже зарегистрирована.";
        if (state === "User already exists") return "Пользователь с таким именем или почтой уже существует.";
        return state || "Почта или имя пользователя уже заняты.";
    }
    if (status === 410) {
        return "Срок действия кода истёк (5 минут). Запросите новый код.";
    }
    if (status === 422) {
        return state || "Некорректные данные настроек (Unprocessable Entity).";
    }
    if (status === 429) {
        if (state === "Too many verification attempts") {
            return "Превышено количество попыток (5). Запросите новый код.";
        }
        return "Слишком много запросов. Повторить можно через 60 секунд.";
    }

    return state || "Ошибка запроса к серверу";
}

function isAuthEndpoint(endpoint) {
    return endpoint.startsWith("/api/auth/");
}

async function rawRequest(endpoint, { method = "GET", body, redirectToSwipeOnDecline = true } = {}) {
    const headers = { "Content-Type": "application/json" };
    const token = tokenStorage.get();
    const hadToken = Boolean(token);
    if (token) {
        headers["Authorization"] = `Bearer ${token}`;
    }

    const cleanEndpoint = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;

    let response;
    try {
        response = await fetch(`${API_BASE}${cleanEndpoint}`, {
            method,
            headers,
            body: body ? JSON.stringify(body) : undefined
        });
    } catch (e) {
        throw new ApiError("Ошибка соединения: сервер недоступен", 0, null);
    }

    let data = null;
    try { data = await response.json(); } catch (_) {}

    if (!response.ok) {
        if (response.status === 401 && hadToken && !isAuthEndpoint(cleanEndpoint)) {
            handleExpiredSession({ redirectToSwipeOnDecline });
        }
        const rawError = data?.state || data?.message;
        const readableMessage = formatAuthErrorMessage(response.status, rawError);
        throw new ApiError(readableMessage, response.status, data);
    }

    return data;
}

/**
 * После успешного входа/регистрации:
 * 1) username из ответа auth
 * 2) иначе username из /api/db/me
 * 3) иначе pendingUsername (только регистрация)
 * Email больше не режем по @.
 */
async function resolveAndPersistUsername({ authData, pendingUsername } = {}) {
    let username = pickUsername(authData, pendingUsername);

    if (!username) {
        try {
            const profile = await rawRequest("/api/db/me", { method: "GET" });
            username = pickUsername(profile);

            // Кешируем профиль сразу, чтобы шапка и аккаунт видели одни данные
            if (profile && typeof profile === "object") {
                try {
                    localStorage.setItem("global_cache_profile", JSON.stringify(profile));
                } catch (_) {}
            }
        } catch (e) {
            console.warn("[api.js] Не удалось получить username из /api/db/me:", e);
        }
    }

    if (username) {
        persistUsername(username);
    } else {
        console.warn("[api.js] Backend не вернул username ни в auth, ни в /api/db/me");
    }

    return username;
}

const AuthAPI = {
    compressAvatarFile,
    handleExpiredSession,

    async login(email, password) {
        clearCachedAvatar();
        clearCachedEquipment();
        localStorage.removeItem("global_cache_profile");

        const data = await rawRequest("/api/auth/login", {
            method: "POST",
            body: { email: email, password }
        });

        if (data && data.access_token) {
            tokenStorage.set(data.access_token);
            localStorage.setItem("email", email);

            // Имя только с бэка (auth-ответ или /api/db/me), без email.split("@")
            await resolveAndPersistUsername({ authData: data });
        }

        return data;
    },

    logout() {
        clearAllSessionCache();
        this.updateHeaderUI();
    },

    // Шаг 1 регистрации: отправляет код на почту, возвращает { code: 200, state: "OK" }
    async register(email, username, password, customEndpoint = "/api/auth/register") {
        return await rawRequest(customEndpoint, {
            method: "POST",
            body: { email, username, password }
        });
    },

    // Шаг 2 регистрации: подтверждает код и сразу авторизует пользователя
    async verifyRegisterCode(email, code, customEndpoint = "/api/auth/register/verify") {
        clearCachedAvatar();
        clearCachedEquipment();
        localStorage.removeItem("global_cache_profile");

        const data = await rawRequest(customEndpoint, {
            method: "POST",
            body: { email, code }
        });

        if (data && data.access_token) {
            tokenStorage.set(data.access_token);
            localStorage.setItem("email", email);

            const pendingUsername = sessionStorage.getItem("pendingUsername");

            // Приоритет: auth → /api/db/me → pendingUsername с формы регистрации
            await resolveAndPersistUsername({
                authData: data,
                pendingUsername
            });

            // Стираем гостевые кэши после успешной регистрации
            localStorage.removeItem("guest_cache_liked_ids");
            localStorage.removeItem("guest_cache_disliked_ids");
        }

        return data;
    },

    // Шаг 1 восстановления пароля: отправляет почту + новый пароль, на почту уходит код
    async recoverPassword(email, newPassword, customEndpoint = "/api/auth/password/recover") {
        return await rawRequest(customEndpoint, {
            method: "POST",
            body: { email, new_password: newPassword }
        });
    },

    // Шаг 2 восстановления пароля: подтверждает код, меняет пароль и сбрасывает старые сессии
    async verifyPasswordRecovery(email, code, customEndpoint = "/api/auth/password/recover/verify") {
        const data = await rawRequest(customEndpoint, {
            method: "POST",
            body: { email, code }
        });
        clearAllSessionCache();
        return data;
    },

    async updatePreferences(preferencesData, customEndpoint = "/api/db/me/preferences") {
        const normalized = normalizePreferences(preferencesData);

        if (!this.isAuthenticated()) {
            writeCachedEquipment(normalized);
            sessionStorage.removeItem("recipeQueue");
            return { code: 200, state: "OK (Guest Cached)", preferences: normalized };
        }

        clearCachedEquipment();
        const patchResponse = await rawRequest(customEndpoint, {
            method: "PATCH",
            body: normalized
        });

        let syncedPreferences = normalized;
        try {
            const freshData = await this.getPreferences(customEndpoint, { forceRefresh: true });
            if (freshData) {
                syncedPreferences = writeCachedEquipment(freshData);
            }
        } catch (syncErr) {
            console.warn("[api.js] Не удалось выполнить обратный GET фильтров после PATCH:", syncErr);
        }

        sessionStorage.removeItem("recipeQueue");
        return {
            ...(patchResponse && typeof patchResponse === "object" ? patchResponse : { code: 200, state: "OK" }),
            preferences: syncedPreferences
        };
    },

    async getPreferences(customEndpoint = "/api/db/me/preferences", { forceRefresh = false } = {}) {
        if (!forceRefresh) {
            const cached = readCachedEquipment();
            if (cached) {
                return cached;
            }
        }

        if (!this.isAuthenticated()) {
            const emptyEq = writeCachedEquipment({
                allergies: [],
                diets: [],
                religions: [],
                kitchen_equipment: []
            });
            return emptyEq;
        }

        const data = await rawRequest(customEndpoint, { method: "GET" });
        if (data) {
            return writeCachedEquipment(data);
        }
        return normalizePreferences(null);
    },

    // --- СХЕМА КЕШИРОВАНИЯ И ПРОВЕРОК ---

    async getCachedEquipment({ forceRefresh = false } = {}) {
        if (!forceRefresh) {
            const cached = readCachedEquipment();
            if (cached) {
                return cached;
            }
        }

        if (!this.isAuthenticated()) {
            return writeCachedEquipment({
                allergies: [],
                diets: [],
                religions: [],
                kitchen_equipment: []
            });
        }

        try {
            const data = await this.getPreferences("/api/db/me/preferences", { forceRefresh: true });
            if (data) {
                return writeCachedEquipment(data);
            }
        } catch (e) {
            console.error("[api.js] Ошибка загрузки оборудования:", e);
        }
        return normalizePreferences(null);
    },

    getGuestReactionIds(actionType) {
        const key = `guest_cache_${actionType}_ids`;
        try {
            return JSON.parse(localStorage.getItem(key)) || [];
        } catch (_) {
            return [];
        }
    },

    addGuestReactionId(recipeId, actionType) {
        if (this.isAuthenticated()) return;
        const key = `guest_cache_${actionType}_ids`;
        let list = this.getGuestReactionIds(actionType);
        if (!list.includes(recipeId)) {
            list.push(recipeId);
            localStorage.setItem(key, JSON.stringify(list));
        }
    },

    async getCachedProfile() {
        const cacheKey = "global_cache_profile";
        let cached = localStorage.getItem(cacheKey);
        if (cached) {
            try {
                return JSON.parse(cached);
            } catch (_) {}
        }

        if (!this.isAuthenticated()) return null;

        try {
            const data = await this.getProfile();
            if (data) {
                localStorage.setItem(cacheKey, JSON.stringify(data));

                // Синхронизируем username в localStorage из /me
                const username = pickUsername(data);
                if (username) {
                    persistUsername(username);
                }

                return data;
            }
        } catch (e) {
            console.error("[api.js] Ошибка загрузки профиля:", e);
        }
        return null;
    },

    async getProfile() {
        return await rawRequest("/api/db/me", { method: "GET" });
    },

    async updateProfile(profileData) {
        const data = await rawRequest("/api/db/me", {
            method: "PATCH",
            body: profileData
        });

        localStorage.removeItem("global_cache_profile");

        // Сразу обновляем отображаемое имя в шапке
        const username = pickUsername(profileData, data);
        if (username) {
            persistUsername(username);
        }

        // Обновляем кеш профиля, если бэк вернул объект
        if (data && typeof data === "object") {
            try {
                localStorage.setItem("global_cache_profile", JSON.stringify(data));
            } catch (_) {}
        }

        this.updateHeaderUI();
        return data;
    },

    async uploadAvatar(file) {
        const preparedFile = await compressAvatarFile(file);
        const compressedDataUrl = await blobToDataUrl(preparedFile).catch(() => null);

        const fd = new FormData();
        fd.append("file", preparedFile);

        const headers = {};
        const token = tokenStorage.get();
        const hadToken = Boolean(token);
        if (token) {
            headers["Authorization"] = `Bearer ${token}`;
        }

        let response;
        try {
            response = await fetch(`${API_BASE}/api/db/me/avatar`, {
                method: "POST",
                headers,
                body: fd
            });
        } catch (e) {
            throw new ApiError("Ошибка соединения: сервер недоступен", 0, null);
        }

        let data = null;
        try { data = await response.json(); } catch (_) {}

        if (!response.ok) {
            if (response.status === 401 && hadToken) {
                handleExpiredSession({ redirectToSwipeOnDecline: true });
            }
            const rawError = data?.state || data?.message || data?.detail;
            const readableMessage =
                typeof rawError === "string"
                    ? formatAuthErrorMessage(response.status, rawError)
                    : `Ошибка загрузки аватарки (${response.status})`;
            throw new ApiError(readableMessage, response.status, data);
        }

        localStorage.removeItem("global_cache_profile");
        clearCachedAvatar();

        let resolvedAvatar = null;
        const returnedUrl = data && typeof data === "object"
            ? (data.avatar_url || data.url || data.avatar || null)
            : null;

        if (returnedUrl && typeof returnedUrl === "string") {
            const fullReturnedUrl = returnedUrl.startsWith("/") ? `${API_BASE}${returnedUrl}` : returnedUrl;
            try {
                const imgResp = await fetch(fullReturnedUrl);
                if (imgResp.ok) {
                    const b = await imgResp.blob();
                    resolvedAvatar = await blobToDataUrl(b);
                }
            } catch (_) {}
            if (!resolvedAvatar) {
                resolvedAvatar = compressedDataUrl || fullReturnedUrl;
            }
        } else if (compressedDataUrl) {
            resolvedAvatar = compressedDataUrl;
        }

        if (resolvedAvatar) {
            writeCachedAvatar(resolvedAvatar);
        }

        return {
            ...(data && typeof data === "object" ? data : {}),
            avatar_url: resolvedAvatar || returnedUrl || ""
        };
    },

    async getNextRecipeId(excludedRecipeIds = [], customEndpoint = "/api/db/recipes/next") {
        if (!this.isAuthenticated()) {
            const liked = this.getGuestReactionIds("liked");
            const disliked = this.getGuestReactionIds("disliked");

            let prefs = {};
            try {
                prefs = JSON.parse(localStorage.getItem(EQUIPMENT_CACHE_KEY)) || {};
            } catch (_) {}

            return await rawRequest(customEndpoint, {
                method: "PATCH",
                body: {
                    liked: liked,
                    disliked: disliked,
                    allergies: prefs.allergies || [],
                    diets: prefs.diets || [],
                    religions: prefs.religions || [],
                    kitchen_equipment: prefs.kitchen_equipment || [],
                    excluded_recipe_ids: Array.isArray(excludedRecipeIds)
                        ? excludedRecipeIds.slice(-50)
                        : []
                }
            });
        }

        return await rawRequest(customEndpoint, { method: "GET" });
    },

    async getRecipeById(recipeId) {
        return await rawRequest(`/api/db/recipes/${recipeId}`, { method: "GET" });
    },

    async getFavorites(customEndpoint = "/api/db/recipes/favorite") {
        return await rawRequest(customEndpoint, { method: "GET" });
    },

    async searchFavoriteRecipes(query = "") {
        const trimmed = String(query || "").trim();
        const endpoint = trimmed
            ? `/api/db/recipes/favorite/search?q=${encodeURIComponent(trimmed)}`
            : "/api/db/recipes/favorite/search";
        return await rawRequest(endpoint, { method: "GET" });
    },

    async removeFromFavorites(recipeId) {
        return await rawRequest(`/api/db/recipes/favorite/${encodeURIComponent(recipeId)}`, {
            method: "DELETE"
        });
    },

    // Удаление лайка
    async removeFromLiked(recipeId) {
        return await rawRequest(`/api/db/recipes/liked/${encodeURIComponent(recipeId)}`, {
            method: "DELETE"
        });
    },

    // Удаление дизлайка
    async removeFromDisliked(recipeId) {
        return await rawRequest(`/api/db/recipes/disliked/${encodeURIComponent(recipeId)}`, {
            method: "DELETE"
        });
    },

    async sendRecipeReaction(recipeId, action, customEndpoint = "/api/db/recipes/reaction") {
        if (!this.isAuthenticated() && (action === "like" || action === "dislike")) {
            const actionType = action === "like" ? "liked" : "disliked";
            this.addGuestReactionId(recipeId, actionType);
            return { code: 200, state: "OK (Guest Cached)" };
        }

        return await rawRequest(customEndpoint, {
            method: "PUT",
            body: { recipe_id: recipeId, action }
        });
    },

    async getMyAvatarUrl({ forceRefresh = false } = {}) {
        if (!this.isAuthenticated()) {
            return null;
        }

        if (!forceRefresh) {
            const cached = readCachedAvatar();
            if (cached) {
                return cached;
            }
        }

        const headers = {};
        const token = tokenStorage.get();
        const hadToken = Boolean(token);
        if (token) {
            headers["Authorization"] = `Bearer ${token}`;
        }

        let response;
        try {
            response = await fetch(`${API_BASE}/api/db/me/avatar`, {
                method: "GET",
                headers
            });
        } catch (e) {
            throw new ApiError("Ошибка соединения: сервер недоступен", 0, null);
        }

        if (response.status === 404) {
            return null;
        }

        if (response.status === 401 && hadToken) {
            handleExpiredSession({ redirectToSwipeOnDecline: true });
            throw new ApiError("Сессия истекла или указаны неверные данные.", 401, null);
        }

        const contentType = response.headers.get("content-type") || "";
        if (contentType.startsWith("image/")) {
            if (!response.ok) {
                throw new ApiError(`Ошибка получения аватарки (${response.status})`, response.status, null);
            }
            const blob = await response.blob();
            const dataUrl = await blobToDataUrl(blob);
            if (dataUrl) {
                writeCachedAvatar(dataUrl);
            }
            return dataUrl || null;
        }

        let rawText = "";
        try { rawText = await response.text(); } catch (_) {}

        let data = null;
        try { data = rawText ? JSON.parse(rawText) : null; } catch (_) {}

        if (!response.ok) {
            const rawError = data?.state || data?.message || data?.detail || rawText;
            const readableMessage =
                typeof rawError === "string"
                    ? formatAuthErrorMessage(response.status, rawError)
                    : `Ошибка получения аватарки (${response.status})`;
            throw new ApiError(readableMessage, response.status, data);
        }

        let avatarUrl = null;
        if (typeof data === "string") {
            avatarUrl = data.replace(/^"+|"+$/g, "");
        } else if (data && typeof data === "object") {
            avatarUrl = data.avatar_url || data.url || data.avatar || null;
        } else if (rawText) {
            avatarUrl = rawText.replace(/^"+|"+$/g, "");
        }

        if (typeof avatarUrl === "string" && avatarUrl.startsWith("/")) {
            avatarUrl = `${API_BASE}${avatarUrl}`;
        }

        if (avatarUrl) {
            try {
                const imgResp = await fetch(avatarUrl);
                if (imgResp.ok) {
                    const imgBlob = await imgResp.blob();
                    const dataUrl = await blobToDataUrl(imgBlob);
                    if (dataUrl) {
                        writeCachedAvatar(dataUrl);
                        return dataUrl;
                    }
                }
            } catch (_) {}
            writeCachedAvatar(avatarUrl);
            return avatarUrl;
        }

        return null;
    },

    setHeaderAvatar(url) {
        const avatarContainer = document.querySelector(".frame-5");
        const baseCircleImg = avatarContainer ? avatarContainer.querySelector(".ellipse-2") : null;
        const profileLetterEl = document.getElementById("profile-letter");
        if (!avatarContainer) return;

        avatarContainer.style.overflow = "hidden";
        avatarContainer.style.borderRadius = "50%";

        let headerAvatarImg = document.getElementById("header-avatar-img");
        if (!headerAvatarImg) {
            headerAvatarImg = document.createElement("img");
            headerAvatarImg.id = "header-avatar-img";
            headerAvatarImg.alt = "Аватар";
            headerAvatarImg.style.position = "absolute";
            headerAvatarImg.style.inset = "0";
            headerAvatarImg.style.width = "100%";
            headerAvatarImg.style.height = "100%";
            headerAvatarImg.style.borderRadius = "50%";
            headerAvatarImg.style.objectFit = "cover";
            headerAvatarImg.style.display = "none";
            avatarContainer.appendChild(headerAvatarImg);
        }

        const showFallback = () => {
            headerAvatarImg.style.display = "none";
            headerAvatarImg.removeAttribute("src");
            if (baseCircleImg) baseCircleImg.style.display = "";
            if (profileLetterEl) {
                profileLetterEl.style.display = "";
                profileLetterEl.style.visibility = "";
            }
        };

        if (url) {
            headerAvatarImg.onload = () => {
                headerAvatarImg.style.display = "block";
                if (baseCircleImg) baseCircleImg.style.display = "none";
                if (profileLetterEl) {
                    profileLetterEl.style.display = "none";
                    profileLetterEl.style.visibility = "hidden";
                }
            };
            headerAvatarImg.onerror = () => {
                console.warn("[api.js] Не удалось загрузить картинку аватарки по ссылке:", url);
                showFallback();
            };
            headerAvatarImg.src = url;
        } else {
            showFallback();
        }
    },

    updateHeaderUI() {
        const authContainer = document.getElementById("auth-container");
        const profileLetter = document.getElementById("profile-letter");

        const isAuth = this.isAuthenticated();
        let username = localStorage.getItem("username");

        // Если в localStorage пусто/устарело — подтянем из кеша профиля
        if (isAuth && !username) {
            try {
                const cachedProfile = localStorage.getItem("global_cache_profile");
                if (cachedProfile) {
                    const parsed = JSON.parse(cachedProfile);
                    username = pickUsername(parsed);
                    if (username) {
                        persistUsername(username);
                    }
                }
            } catch (_) {}
        }

        if (isAuth && username) {
            if (authContainer) {
                authContainer.innerHTML = `<a href="/account/" class="div4">${username}</a>`;
            }
            if (profileLetter) {
                profileLetter.innerText = username.charAt(0).toUpperCase();
            }
            this.getMyAvatarUrl()
                .then((url) => this.setHeaderAvatar(url))
                .catch(() => this.setHeaderAvatar(null));
        } else if (isAuth && !username) {
            // Токен есть, имени ещё нет — догружаем /me и обновляем шапку
            if (authContainer) {
                authContainer.innerHTML = `<a href="/account/" class="div4">Аккаунт</a>`;
            }
            if (profileLetter) {
                profileLetter.innerText = "А";
            }

            this.getCachedProfile()
                .then((profile) => {
                    const resolved = pickUsername(profile);
                    if (resolved) {
                        persistUsername(resolved);
                        this.updateHeaderUI();
                    }
                })
                .catch(() => {});

            this.getMyAvatarUrl()
                .then((url) => this.setHeaderAvatar(url))
                .catch(() => this.setHeaderAvatar(null));
        } else {
            if (authContainer) {
                authContainer.innerHTML = `
                    <a href="/login/" class="div4">Вход</a>
                    <span class="slash-separator">/</span>
                    <a href="/registration/" class="div4">Регистрация</a>
                `;
            }
            if (profileLetter) {
                profileLetter.innerText = "Г";
            }
            this.setHeaderAvatar(null);
        }
    },

    isAuthenticated() {
        return !!tokenStorage.get();
    }
};

document.addEventListener("DOMContentLoaded", () => {
    AuthAPI.updateHeaderUI();
});

window.AuthAPI = AuthAPI;
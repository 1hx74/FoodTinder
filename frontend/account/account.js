(function () {
  "use strict";

  const REDIRECT_LOGIN = "/login/";
  const REDIRECT_REGISTER = "/registration/";
  const DEFAULT_AVATAR = "/common/default-avatar.svg";

  // DOM-узлы
  const profileName = document.getElementById("profile-name");
  const authLinksBlock = document.getElementById("auth-links");
  const authContainer = document.getElementById("auth-container");

  // Аватарки
  const smallAvatarImg = document.querySelector(".frame-5 .ellipse-2");
  const bigAvatarImg = document.getElementById("big-avatar");
  const smallAvatarLetter = document.getElementById("profile-letter");
  const bigAvatarLetter = document.getElementById("big-avatar-letter");

  const tabLinks = document.querySelectorAll(".tab-link");

  // Первые 3 кнопки доступны гостю
  const guestAllowedTabs = Array.from(tabLinks).slice(0, 3);
  // Последние 5 кнопок заблокированы
  const guestLockedTabs = Array.from(tabLinks).slice(3);

  function isAuthenticated() {
    return window.AuthAPI && typeof window.AuthAPI.isAuthenticated === "function"
      ? window.AuthAPI.isAuthenticated()
      : !!localStorage.getItem("accessToken");
  }

  function getUsername() {
    return localStorage.getItem("username") || "Пользователь";
  }

  function setTabEnabled(link, enabled) {
    if (!link) return;
    if (enabled) {
      link.classList.remove("is-locked");
    } else {
      link.classList.add("is-locked");
    }
  }

  function applyAvatars(avatarUrl, letterText) {
    const resolvedLetter = letterText || "Г";

    if (smallAvatarLetter) {
      smallAvatarLetter.textContent = resolvedLetter;
    }
    if (bigAvatarLetter) {
      bigAvatarLetter.textContent = resolvedLetter;
    }

    const showDefault = () => {
      if (smallAvatarImg) {
        smallAvatarImg.style.display = "";
        smallAvatarImg.src = DEFAULT_AVATAR;
      }
      if (bigAvatarImg) {
        bigAvatarImg.style.display = "";
        bigAvatarImg.src = DEFAULT_AVATAR;
      }
      if (smallAvatarLetter) {
        smallAvatarLetter.style.display = "";
        smallAvatarLetter.style.visibility = "";
      }
      if (bigAvatarLetter) {
        bigAvatarLetter.style.display = "";
        bigAvatarLetter.style.visibility = "";
      }
    };

    if (!avatarUrl) {
      showDefault();
      if (window.AuthAPI && typeof window.AuthAPI.setHeaderAvatar === "function") {
        window.AuthAPI.setHeaderAvatar(null);
      }
      return;
    }

    if (bigAvatarImg) {
      bigAvatarImg.onload = () => {
        bigAvatarImg.style.display = "block";
        if (bigAvatarLetter) {
          bigAvatarLetter.style.display = "none";
          bigAvatarLetter.style.visibility = "hidden";
        }
      };
      bigAvatarImg.onerror = () => {
        showDefault();
      };
      bigAvatarImg.src = avatarUrl;
    }

    if (smallAvatarImg) {
      smallAvatarImg.onload = () => {
        smallAvatarImg.style.display = "block";
        if (smallAvatarLetter) {
          smallAvatarLetter.style.display = "none";
          smallAvatarLetter.style.visibility = "hidden";
        }
      };
      smallAvatarImg.onerror = () => {
        showDefault();
      };
      smallAvatarImg.src = avatarUrl;
    }

    if (window.AuthAPI && typeof window.AuthAPI.setHeaderAvatar === "function") {
      window.AuthAPI.setHeaderAvatar(avatarUrl);
    }
  }

  // =========================================================
  // ЗАГРУЗКА АВАТАРКИ (ИЗ КЕША ИЛИ GET /api/db/me/avatar)
  // =========================================================
  async function loadProfileAvatar(letterText) {
    if (!isAuthenticated()) {
      applyAvatars(null, "Г");
      return;
    }

    applyAvatars(null, letterText);

    try {
      let avatarUrl = null;
      if (window.AuthAPI && typeof window.AuthAPI.getMyAvatarUrl === "function") {
        avatarUrl = await window.AuthAPI.getMyAvatarUrl();
      } else if (window.AuthAPI && typeof window.AuthAPI.getProfile === "function") {
        const profileData = await window.AuthAPI.getProfile();
        avatarUrl = profileData?.avatar_url || null;
      }

      if (avatarUrl) {
        applyAvatars(avatarUrl, letterText);
      } else {
        applyAvatars(null, letterText);
      }
    } catch (error) {
      console.error("[account] Не удалось загрузить аватарку:", error);
      applyAvatars(null, letterText);
      if (error && error.status === 401) {
        logoutUser();
      }
    }
  }

  // =========================================================
  // ОТРИСОВКА ИНТЕРФЕЙСА
  // =========================================================

  function renderGuestState() {
    if (profileName) profileName.textContent = "Гость";

    if (authContainer) {
      authContainer.innerHTML = `
        <a href="${REDIRECT_LOGIN}" class="div4">Вход</a>
        <span class="slash-separator">/</span>
        <a href="${REDIRECT_REGISTER}" class="div4">Регистрация</a>
      `;
    }

    if (authLinksBlock) {
      authLinksBlock.style.display = "";
      authLinksBlock.innerHTML = `
        <a href="${REDIRECT_LOGIN}" class="div7">
          <div class="div4">Вход</div>
        </a>
        <div class="div8">/</div>
        <a href="${REDIRECT_REGISTER}" class="div9">
          <div class="div4">Регистрация</div>
        </a>
      `;
    }

    applyAvatars(null, "Г");

    guestAllowedTabs.forEach((link) => setTabEnabled(link, true));
    guestLockedTabs.forEach((link) => setTabEnabled(link, false));
  }

  function renderAuthorizedState() {
    const username = getUsername();
    const letter = username.charAt(0).toUpperCase() || "П";

    if (profileName) profileName.textContent = username;

    if (authContainer) {
      authContainer.innerHTML = `<a href="/account/" class="div4">${username}</a>`;
    }

    if (authLinksBlock) {
      authLinksBlock.style.display = "";
      authLinksBlock.innerHTML = `
        <a href="#" class="logout-link" id="logout-btn">
          <div class="div4">Выйти</div>
        </a>
      `;

      document.getElementById("logout-btn").addEventListener("click", (e) => {
        e.preventDefault();
        logoutUser();
      });
    }

    Array.from(tabLinks).forEach((link) => setTabEnabled(link, true));

    loadProfileAvatar(letter);
  }

  // =========================================================
  // ВЫХОД ИЗ АККАУНТА
  // =========================================================
  async function logoutUser() {
    if (window.AuthAPI && typeof window.AuthAPI.logout === "function") {
      await AuthAPI.logout();
    } else {
      localStorage.clear();
    }

    window.location.href = "/swipe/";
  }

  function init() {
    if (isAuthenticated()) {
      renderAuthorizedState();
    } else {
      renderGuestState();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
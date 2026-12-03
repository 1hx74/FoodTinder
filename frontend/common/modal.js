(function () {
    const MODAL_ID = "app-common-modal";

    function ensureStyles() {
        if (document.getElementById("app-common-modal-style")) return;

        const style = document.createElement("style");
        style.id = "app-common-modal-style";
        style.textContent = `
            #${MODAL_ID}-backdrop {
                position: fixed;
                inset: 0;
                z-index: 99999;
                display: none;
                align-items: center;
                justify-content: center;
                padding: max(16px, env(safe-area-inset-top, 0px)) max(16px, env(safe-area-inset-right, 0px)) max(16px, env(safe-area-inset-bottom, 0px)) max(16px, env(safe-area-inset-left, 0px));
                background: rgba(0, 0, 0, 0.45);
                backdrop-filter: blur(2px);
                font-family: var(--main-font, "Inter-Bold", sans-serif);
            }
            #${MODAL_ID}-backdrop.is-open {
                display: flex;
            }
            #${MODAL_ID}-box {
                width: 100%;
                min-width: 240px;
                max-width: 360px;
                max-height: calc(100vh - 32px);
                overflow-y: auto;
                background: #ffffff;
                color: #000000;
                border-radius: 16px;
                padding: 20px 18px 16px;
                box-shadow: 0 12px 32px rgba(0, 0, 0, 0.18);
                font-family: var(--main-font, "Inter-Bold", sans-serif);
                text-align: center;
                box-sizing: border-box;
            }
            #${MODAL_ID}-title {
                margin: 0 0 8px;
                font-family: var(--main-font, "Inter-Bold", sans-serif);
                font-size: clamp(16px, 4.5vw, 18px);
                font-weight: 700;
                line-height: 1.3;
                color: #000000;
            }
            #${MODAL_ID}-message {
                margin: 0 0 18px;
                font-family: var(--main-font, "Inter-Bold", sans-serif);
                font-size: clamp(13px, 4vw, 15px);
                font-weight: 700;
                line-height: 1.4;
                color: #000000;
                white-space: pre-line;
                word-break: break-word;
            }
            #${MODAL_ID}-actions {
                display: flex;
                gap: 10px;
                justify-content: center;
            }
            .${MODAL_ID}-btn {
                flex: 1;
                min-width: 0;
                min-height: 42px;
                padding: 9px 14px;
                border-radius: 12px;
                border: none;
                font-family: var(--main-font, "Inter-Bold", sans-serif);
                font-size: clamp(13px, 4vw, 16px);
                font-weight: 700;
                line-height: 1.2;
                cursor: pointer;
                transition: opacity 0.2s ease, transform 0.1s ease;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
            }
            .${MODAL_ID}-btn:hover {
                opacity: 0.95;
            }
            .${MODAL_ID}-btn:active {
                transform: scale(0.98);
            }
            .${MODAL_ID}-btn--primary {
                background: var(--primary-color, rgba(120, 27, 27, 0.78));
                color: #ffffff;
            }
            .${MODAL_ID}-btn--secondary {
                background: #f9f3f3;
                color: #000000;
            }

            @media (max-width: 440px) {
                #${MODAL_ID}-box {
                    max-width: 320px;
                    padding: 18px 14px 14px;
                    border-radius: 14px;
                }
                #${MODAL_ID}-message {
                    margin-bottom: 16px;
                    font-size: 13px;
                }
                .${MODAL_ID}-btn {
                    min-height: 38px;
                    padding: 8px 10px;
                    font-size: 13px;
                    border-radius: 10px;
                }
            }

            @media (max-width: 370px) {
                #${MODAL_ID}-box {
                    max-width: 290px;
                    padding: 16px 12px 12px;
                }
                #${MODAL_ID}-title {
                    font-size: 15px;
                }
                #${MODAL_ID}-message {
                    font-size: 12px;
                    line-height: 1.35;
                }
                #${MODAL_ID}-actions {
                    gap: 8px;
                }
                .${MODAL_ID}-btn {
                    min-height: 36px;
                    font-size: 12px;
                }
            }

            @media (max-width: 350px) {
                #${MODAL_ID}-box {
                    max-width: 264px;
                    padding: 14px 10px 10px;
                    border-radius: 12px;
                }
                #${MODAL_ID}-title {
                    font-size: 14px;
                }
                #${MODAL_ID}-message {
                    margin-bottom: 14px;
                    font-size: 11px;
                }
                .${MODAL_ID}-btn {
                    min-height: 34px;
                    padding: 6px 8px;
                    font-size: 11px;
                }
            }
        `;
        document.head.appendChild(style);
    }

    function ensureDom() {
        ensureStyles();
        let backdrop = document.getElementById(`${MODAL_ID}-backdrop`);
        if (backdrop) return backdrop;

        backdrop = document.createElement("div");
        backdrop.id = `${MODAL_ID}-backdrop`;
        backdrop.setAttribute("role", "dialog");
        backdrop.setAttribute("aria-modal", "true");

        backdrop.innerHTML = `
            <div id="${MODAL_ID}-box">
                <h3 id="${MODAL_ID}-title" style="display: none;"></h3>
                <p id="${MODAL_ID}-message"></p>
                <div id="${MODAL_ID}-actions"></div>
            </div>
        `;

        document.body.appendChild(backdrop);
        return backdrop;
    }

    /**
     * Открывает модальное окно.
     * @param {Object} options
     * @param {string} options.message - Текст сообщения
     * @param {string} [options.title] - Заголовок (опционально)
     * @param {"ok"|"yesno"} [options.type="ok"] - Режим кнопок: "ok" (ОК) или "yesno" (Да / Нет)
     * @param {string} [options.okText="ОК"] - Текст кнопки в режиме "ok"
     * @param {string} [options.yesText="Да"] - Текст кнопки "Да" в режиме "yesno"
     * @param {string} [options.noText="Нет"] - Текст кнопки "Нет" в режиме "yesno"
     * @returns {Promise<boolean>}
     */
    function openModal(options = {}) {
        const {
            message = "",
            title = "",
            type = "ok",
            okText = "ОК",
            yesText = "Да",
            noText = "Нет"
        } = typeof options === "string" ? { message: options } : options;

        return new Promise((resolve) => {
            const backdrop = ensureDom();
            const titleEl = document.getElementById(`${MODAL_ID}-title`);
            const messageEl = document.getElementById(`${MODAL_ID}-message`);
            const oldActionsEl = document.getElementById(`${MODAL_ID}-actions`);

            if (title) {
                titleEl.textContent = title;
                titleEl.style.display = "block";
            } else {
                titleEl.textContent = "";
                titleEl.style.display = "none";
            }

            messageEl.textContent = String(message);

            const actionsEl = oldActionsEl.cloneNode(false);
            oldActionsEl.parentNode.replaceChild(actionsEl, oldActionsEl);

            let settled = false;
            const unlockTime = Date.now() + 250;

            const onKeyDown = (e) => {
                if (e.key === "Escape") {
                    close(type === "ok" ? true : false);
                }
            };

            const close = (result) => {
                if (settled) return;
                if (Date.now() < unlockTime) return;
                settled = true;
                backdrop.classList.remove("is-open");
                document.removeEventListener("keydown", onKeyDown);
                resolve(result);
            };

            if (type === "yesno") {
                const noBtn = document.createElement("button");
                noBtn.type = "button";
                noBtn.className = `${MODAL_ID}-btn ${MODAL_ID}-btn--secondary`;
                noBtn.textContent = noText;
                noBtn.addEventListener("click", (e) => {
                    e.stopPropagation();
                    close(false);
                });

                const yesBtn = document.createElement("button");
                yesBtn.type = "button";
                yesBtn.className = `${MODAL_ID}-btn ${MODAL_ID}-btn--primary`;
                yesBtn.textContent = yesText;
                yesBtn.addEventListener("click", (e) => {
                    e.stopPropagation();
                    close(true);
                });

                actionsEl.appendChild(noBtn);
                actionsEl.appendChild(yesBtn);
            } else {
                const okBtn = document.createElement("button");
                okBtn.type = "button";
                okBtn.className = `${MODAL_ID}-btn ${MODAL_ID}-btn--primary`;
                okBtn.textContent = okText;
                okBtn.addEventListener("click", (e) => {
                    e.stopPropagation();
                    close(true);
                });

                actionsEl.appendChild(okBtn);
            }

            document.addEventListener("keydown", onKeyDown);
            backdrop.classList.add("is-open");
        });
    }

    window.AppModal = {
        open: openModal,
        alert: (message, title = "") => openModal({ message, title, type: "ok" }),
        confirm: (message, title = "") => openModal({ message, title, type: "yesno" })
    };

    const nativeAlert = window.alert.bind(window);
    const nativeConfirm = window.confirm.bind(window);

    window.alert = function (message) {
        if (!document.body) {
            nativeAlert(message);
            return Promise.resolve(true);
        }
        return window.AppModal.alert(String(message ?? ""));
    };

    window.confirm = function (message) {
        if (!document.body) {
            return nativeConfirm(message);
        }
        return window.AppModal.confirm(String(message ?? ""));
    };
})();
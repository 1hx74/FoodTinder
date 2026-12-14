<div align="center">

<img src="frontend/common/icons/icon-192.png" width="120" alt="FoodTinder">

<h1>FoodTinder</h1>

<p><b>Рецепты, которые выбирают свайпами — как в тиндере</b></p>

<img src="https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white" alt="Python">
<img src="https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white" alt="FastAPI">
<img src="https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white" alt="PostgreSQL">
<img src="https://img.shields.io/badge/MinIO-C72E49?logo=minio&logoColor=white" alt="MinIO">
<img src="https://img.shields.io/badge/Nginx-009639?logo=nginx&logoColor=white" alt="Nginx">
<img src="https://img.shields.io/badge/Caddy-1F88C0?logo=caddy&logoColor=white" alt="Caddy">
<img src="https://img.shields.io/badge/Docker_Compose-2496ED?logo=docker&logoColor=white" alt="Docker">
<img src="https://img.shields.io/badge/PWA-5A0FC8?logo=pwa&logoColor=white" alt="PWA">

</div>

## О проекте

FoodTinder — учебный full-stack проект: сайт с рецептами, где блюда листают свайпами. Лайк, дизлайк или «в избранное» — и рекомендательная система подстраивает следующие карточки под вкус пользователя, учитывая его лайки и избранное. Сайт открывается в браузере на компьютере и телефоне и ставится на телефон как приложение (PWA).

## Скриншоты

<table align="center">
  <tr>
    <td align="center"><img src="docs/screenshots/swipe.png" width="200" alt="Свайпы"><br><sub>Свайпы</sub></td>
    <td align="center"><img src="docs/screenshots/liked.png" width="200" alt="Понравившиеся рецепты"><br><sub>Понравившиеся</sub></td>
    <td align="center"><img src="docs/screenshots/favorites.png" width="200" alt="Избранное"><br><sub>Избранное</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="docs/screenshots/planner.png" width="200" alt="Планировщик"><br><sub>Планировщик</sub></td>
    <td align="center"><img src="docs/screenshots/account.png" width="200" alt="Аккаунт"><br><sub>Аккаунт</sub></td>
    <td align="center"><img src="docs/screenshots/profile.png" width="200" alt="Профиль"><br><sub>Профиль</sub></td>
  </tr>
</table>

## ✨ Возможности

- **Свайпы** — лайк, дизлайк и «в избранное», кнопка «Посмотреть рецепт» с ингредиентами и способом приготовления.
- **Рекомендации** — следующий рецепт подбирается по лайкам, избранному и дизлайкам пользователя и по похожим тегам.
- **Фильтры** — аллергии, диеты (веганство, вегетарианство), вероисповедание (халяль, постное) и оборудование, которое есть на кухне.
- **Списки** — понравившиеся, избранное и непонравившиеся рецепты; из списка рецепт можно убрать.
- **Планировщик** — меню по дням из избранного, вес порции, сумма КБЖУ за день и расчёт дневной нормы КБЖУ.
- **Список покупок** — собирается из рецептов планировщика, продукты можно отмечать, список можно скопировать или отправить через «Поделиться».
- **Достижения** — открываются за регистрацию, первые реакции, количество лайков и другие действия.
- **Профиль** — имя, аватар, дата рождения, пол, рост и вес.
- **Регистрация и вход** — регистрация и восстановление пароля с кодом на почту, смена пароля.
- **Гостевой режим** — свайпы доступны без входа, реакции гостя хранятся в браузере.
- **PWA** — сайт можно установить на телефон как приложение.

## 🧱 Стек

| Часть | Технологии |
|-------|------------|
| Бэкенд | Python 3.12, FastAPI, SQLAlchemy |
| Базы и хранилище | PostgreSQL 16, MinIO (S3), SQLite |
| Фронтенд | HTML, CSS, JavaScript, PWA |
| Веб-серверы | Caddy (HTTPS), Nginx |
| Запуск | Docker Compose |

Как это устроено, коротко: снаружи стоит Caddy — он даёт HTTPS и передаёт запросы в Nginx. Nginx отдаёт статичный фронтенд и направляет запросы API в микросервисы: auth (регистрация, вход, JWT), recipes (рецепты, реакции, рекомендации, профиль, достижения) и media (аватары, фото и тексты рецептов). Сервис media хранит файлы через fileloud в MinIO, а email_verificator отправляет коды подтверждения на почту. Данные лежат в PostgreSQL.

## 🚀 Быстрый старт

Нужен Docker с плагином Compose.

~~~bash
git clone https://github.com/1hx74/FoodTinder.git
cd FoodTinder

# .env из примеров (они одинаковые)
for f in .env.example auth/.env.example backend/*/.env.example db/.env.example web/.env.example; do
  cp "$f" "${f%.example}"
done

docker compose up -d --build
~~~

Сайт: http://localhost/

Ключ для JWT создавать не нужно: если его нет, сервис auth сам сгенерирует его при старте. Если GMAIL и APP_PASSWORD в backend/email_verificator/.env пустые, письма не отправляются, а код подтверждения печатается в лог: docker compose logs email_verificator.

## 🌐 Деплой на сервер

Для сервера с доменом: DNS-запись на сервер, DOMAIN в корневом .env, открытые порты 80 и 443. Caddy сам получит сертификат. Автодеплой из GitHub при пуше в main тоже настроен. Подробно — в [docs/deploy.md](docs/deploy.md).

## 📁 Структура проекта

~~~
FoodTinder/
├── backend/        сервисы: auth, recipes, media, fileloud, email_verificator
├── frontend/       страницы сайта, общие стили и скрипты, PWA
├── nginx/          конфиг Nginx: фронтенд и маршруты /api/
├── caddy/          конфиг Caddy: HTTPS
├── db/             настройки PostgreSQL
├── docs/           документация и скриншоты
├── .github/        workflow автодеплоя
└── compose.yml     все сервисы
~~~

## 📚 Документация

- [docs/DOCS.md](docs/DOCS.md) — запуск, сервисы, демо-рецепты, почта, API
- [docs/deploy.md](docs/deploy.md) — деплой на сервер с доменом и автодеплой из GitHub

## 👥 Команда

По истории коммитов: maryin, Kramchaninova, AnShestak0va, Валерия, nika, assman.

## Лицензия

[MIT](LICENSE)

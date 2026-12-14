# FoodTinder

Учебный full-stack проект: сайт с рецептами, где блюда выбирают свайпами, как в тиндере. Есть лайки, избранное, фильтры, планировщик недели, список покупок и достижения. Работает в браузере и ставится на телефон как приложение (PWA).

<p>
  <img src="docs/screenshots/swipe.png" width="220" alt="Свайпы">
  <img src="docs/screenshots/liked.png" width="220" alt="Понравившиеся рецепты">
  <img src="docs/screenshots/account.png" width="220" alt="Аккаунт">
  <img src="docs/screenshots/profile.png" width="220" alt="Профиль">
</p>

## Быстрый старт

Нужен Docker с плагином compose. Создайте `.env` из примеров и запустите:

```bash
for f in .env.example auth/.env.example backend/*/.env.example db/.env.example web/.env.example; do
  cp "$f" "${f%.example}"
done
docker compose up -d --build
```

Сайт: http://localhost/

## Документация

- [docs/DOCS.md](docs/DOCS.md) — запуск, сервисы, демо-рецепты, почта, API
- [docs/deploy.md](docs/deploy.md) — деплой на сервер с доменом и автодеплой из GitHub

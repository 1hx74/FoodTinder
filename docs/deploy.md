# Деплой на сервер и автодеплой из GitHub

## Что где лежит

| Путь | Что это |
|------|---------|
| `compose.yml` | все сервисы |
| `caddy/Caddyfile` | HTTPS: caddy берёт сертификат для `DOMAIN` и передаёт запросы в nginx |
| `nginx/nginx.conf` | раздача фронта и маршруты `/api/...` |
| `frontend/` | сайт |
| `backend/` | сервисы auth, recipes, media, fileloud, email_verificator |
| `.env` в корне | `SERVICE_ADMIN_*` и `DOMAIN` |
| `backend/auth/secrets/jwt_private.pem` | ключ JWT, создаётся сам при первом старте auth |
| `.github/workflows/deploy.yml` | автодеплой при пуше в `main` |

## Первый запуск на сервере

Нужны Docker с плагином compose и git. Порты 80 и 443 должны быть открыты, а DNS-запись `A` домена — указывать на IP сервера.

```bash
git clone https://github.com/1hx74/FoodTinder.git
cd FoodTinder

# .env из примеров (они одинаковые)
for f in .env.example auth/.env.example backend/*/.env.example db/.env.example web/.env.example; do
  cp "$f" "${f%.example}"
done
```

Потом поправьте:

- в корневом `.env`: `DOMAIN=ваш-домен.ru` (без `https://`);
- в `backend/email_verificator/.env`: `GMAIL` и `APP_PASSWORD` (пароль приложения Google), иначе коды регистрации не будут приходить на почту.

Запуск:

```bash
docker compose up -d --build
```

При первом старте auth создаёт `backend/auth/secrets/jwt_private.pem`, если его нет. Если там лежит старый ключ из `jwt_private.pem.test` (он был в открытом репозитории), auth заменит его новым. Этот файл надо сохранить: при его потере все пользователи просто войдут заново.

Проверка: `docker compose ps` — все сервисы запущены, `docker compose logs caddy` — сертификат получен.

## Обновление вручную

```bash
cd FoodTinder
git pull
docker compose up -d --build --remove-orphans
```

`git pull` не трогает неотслеживаемые `.env` и ключ JWT. `docker compose down -v` удалит все данные (базу, файлы, сертификаты).

## Автодеплой из GitHub

После каждого пуша в `main` GitHub Actions заходит на сервер по SSH и выполняет `git fetch` + `git reset --hard origin/main`, затем `docker compose up -d --build --remove-orphans` и `docker image prune -f`. Запустить вручную можно во вкладке Actions → Deploy → Run workflow.

### 1. Ключ для GitHub

На своём компьютере (или на сервере):

```bash
ssh-keygen -t ed25519 -C "github-deploy" -f foodtinder_deploy -N ""
```

### 2. Разрешить этот ключ на сервере

```bash
ssh-copy-id -i foodtinder_deploy.pub <пользователь>@<сервер>
# или вручную: дописать содержимое foodtinder_deploy.pub в ~/.ssh/authorized_keys на сервере
```

Пользователь на сервере должен иметь право запускать docker (быть в группе `docker`: `sudo usermod -aG docker <пользователь>`).

### 3. Доступ сервера к репозиторию

Репозиторий публичный — `git fetch` работает без ключа. Если сделать его приватным, добавьте на сервер deploy key (только чтение):

```bash
# на сервере
ssh-keygen -t ed25519 -f ~/.ssh/foodtinder_readonly -N ""
cat ~/.ssh/foodtinder_readonly.pub
```

Публичный ключ добавьте в GitHub: Settings → Deploy keys → Add deploy key (без права записи). Затем:

```bash
printf 'Host github.com\n  IdentityFile ~/.ssh/foodtinder_readonly\n' >> ~/.ssh/config
git remote set-url origin git@github.com:1hx74/FoodTinder.git
ssh -T git@github.com
```

### 4. Секреты в GitHub

Settings → Secrets and variables → Actions → New repository secret:

| Секрет | Значение |
|--------|----------|
| `SSH_HOST` | IP или домен сервера |
| `SSH_USER` | пользователь на сервере |
| `SSH_KEY` | содержимое файла `foodtinder_deploy` (приватный ключ, целиком) |
| `DEPLOY_PATH` | путь к репозиторию на сервере, например `/home/user/FoodTinder` |
| `SSH_PORT` | необязательно, если SSH не на порту 22 |

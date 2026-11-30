# BugReport Lab

Telegram Mini App для практики написания баг-репортов. Пользователь сохраняет черновик, отправляет текст в Gemini, получает оценку по семи критериям и сравнивает результаты после правок. В браузере предусмотрен локальный режим разработки.

## 1. Подготовка

Установите Docker Engine с плагином Docker Compose v2 или Docker Desktop. Откройте терминал в каталоге проекта и проверьте установку:

```sh
docker compose version
```

Для запуска в браузере Telegram-токен не нужен. Для настоящих проверок нужен ключ Gemini.

## 2. Ключ Gemini

1. Войдите в [Google AI Studio](https://aistudio.google.com/apikey).
2. Нажмите **Create API key** и выберите или создайте проект. Скопируйте ключ.
3. Проверьте, что для выбранной модели в вашем регионе доступен бесплатный тариф и проект подходит под его условия. Лимиты и доступность зависят от модели, региона и аккаунта. [Тарифы Gemini](https://ai.google.dev/gemini-api/docs/pricing) · [Лимиты Gemini](https://ai.google.dev/gemini-api/docs/rate-limits)
4. Поместите ключ в `GEMINI_API_KEY` в файле `.env`. По умолчанию используется `gemini-3.1-flash-lite`. При изменении доступности укажите в `GEMINI_MODEL` идентификатор доступной модели Gemini со структурированным выводом. Биллинг для работы на бесплатном тарифе включать не нужно. Приложение самостоятельно модель не меняет.

## 3. Настройка и локальный запуск

Скопируйте шаблон и откройте созданный файл в редакторе:

```sh
cp .env.example .env
```

| Переменная | Назначение |
| --- | --- |
| `APP_ENV` | `production` по умолчанию. Скрипт запуска явно выбирает окружение. |
| `APP_URL` | Адрес приложения. Для Telegram укажите публичный HTTPS URL без пути. |
| `TELEGRAM_BOT_TOKEN` | Токен BotFather. Оставьте пустым для локальной работы вне Telegram. |
| `GEMINI_API_KEY` | Ключ из Google AI Studio. |
| `GEMINI_MODEL` | Идентификатор модели Gemini. |
| `AI_TIMEOUT_SECONDS` | Общий таймаут запроса оценки или примера, по умолчанию 40 секунд. |
| `TELEGRAM_AUTH_MAX_AGE` | Время действия подписанного initData в секундах, по умолчанию 43 200. |
| `DATABASE_URL` | Путь SQLite. Для Docker оставьте `sqlite:///./data/lab.db`, чтобы база находилась в постоянном томе. |
| `REVIEW_DAILY_LIMIT` | Лимит запросов к ИИ на пользователя в сутки, по умолчанию 20. |
| `GLOBAL_REVIEW_DAILY_LIMIT` | Общий лимит запросов к ИИ в сутки, по умолчанию 100. |
| `HOST_PORT` | Локальный порт Docker, по умолчанию 8080. |

```sh
./scripts/start.sh local
docker compose ps
```

Откройте [http://localhost:8080](http://localhost:8080). В этом режиме API принимает локального пользователя без Telegram. Контейнер запускает миграции автоматически. Docker публикует порт только на loopback. Подключайте публичный прокси только после запуска в production.

Если сборка выполняется за корпоративным HTTPS-прокси и доверенный сертификат отсутствует в образе, передайте PEM-сертификат через BuildKit. Проверка TLS останется включённой.

```sh
docker build --secret id=build_ca,src=/путь/к/доверенному-ca.pem -t bugreport-lab:1.0 .
APP_ENV=development docker compose up --no-build -d web
```

Для остановки используйте `docker compose stop`. Просмотр состояния веб-сервиса доступен через `docker compose logs --tail 100 web`.

### Запуск без Docker и разработка

Нужны Python 3.12 и Node.js 22.12+ (LTS) или 24+ (LTS). Из корня проекта выполните:

```sh
python -m venv .venv
. .venv/bin/activate
pip install -r backend/requirements-dev.txt
(cd frontend && npm ci && npm run build)
cd backend
export APP_ENV=development
alembic upgrade head
uvicorn lab.main:app --host 127.0.0.1 --port 8080 --no-access-log
```

Откройте [http://localhost:8080](http://localhost:8080). Для разработки frontend с горячей перезагрузкой оставьте API запущенным и во втором терминале из корня выполните `cd frontend && npm run dev`, затем откройте адрес Vite. По умолчанию Vite проксирует `/api` на порт 8080.

## 4. Токен Telegram и публичный HTTPS

1. Откройте [@BotFather](https://t.me/BotFather) в Telegram. Выполните `/newbot`, задайте отображаемое имя и уникальный username, оканчивающийся на `bot).
2. Скопируйте токен в `TELEGRAM_BOT_TOKEN` в серверном файле `.env`. Храните этот файл вне Git и ограничьте доступ командой `chmod 600 .env`.
3. На сервере укажите ваш домен, например `APP_URL=https://qa.example.org`, и оставьте `APP_ENV=production`. Направьте DNS-запись домена на сервер. Разрешите входящие соединения к портам 80 и 443.
4. Настройте HTTPS reverse proxy к `127.0.0.1:8080`. Например, установленный на хосте Caddy сам получит сертификат при корректном DNS:

   ```caddyfile
   qa.example.org {
       reverse_proxy 127.0.0.1:8080
   }
   ```

   Проверьте, что прокси передаёт заголовок `Authorization`, принимает тела до 6 МиБ и допускает ожидание ответа дольше настроенного таймаута ИИ. Не включайте логирование тела запросов, заголовка авторизации и query-параметров ссылок скачивания.
5. Запустите production из каталога приложения:

   ```sh
   ./scripts/start.sh telegram
   docker compose --profile telegram ps
   docker compose --profile telegram logs --tail 100 bot
   ```

6. Откройте чат с ботом на телефоне, вызовите `/start` и нажмите кнопку открытия. Бот регистрирует команды и постоянную кнопку меню при запуске. Для запуска через кнопку профиля бота дополнительно настройте **Main Mini App** в BotFather, указав тот же HTTPS-адрес. Документация: [Telegram Mini Apps](https://core.telegram.org/bots/webapps).
7. Создайте тестовый отчёт без конфиденциальных сведений и запросите реальную оценку. Проверьте кнопку скачивания в используемой версии Telegram.

Владелец вручную регистрирует бота, получает ключ Gemini, выбирает доступную модель, настраивает DNS и HTTPS, заполняет серверный `.env` и подтверждает работу на своём аккаунте. Запускайте один экземпляр бота с long polling на один токен.

## 5. Развёртывание на Railway с телефона

Понадобятся аккаунты GitHub и Railway, токен бота и ключ Gemini для AI-проверок. Все шаги можно выполнить в браузере телефона. Если панель настроек не помещается на экране, включите в браузере режим «Версия для компьютера».

### Подключите репозиторий

1. Опубликуйте исходники в GitHub и подготовьте ветку для развёртывания. Для постоянного окружения используйте основную ветку после слияния Pull Request.
2. Войдите в Railway. Нажмите **New Project** → **Deploy from GitHub repo**. Если Railway запросит доступ, установите его GitHub App и выберите нужный репозиторий.
3. Откройте созданный сервис. В **Settings** проверьте источник, выбранную ветку и корень репозитория. Используется корневой `railway.toml`, который выбирает `Dockerfile` и путь проверки готовности `/api/health`.

[Создать проект Railway](https://railway.com/new) · [Конфигурация из репозитория](https://docs.railway.com/config-as-code/reference)

### Подключите постоянный диск и секреты

4. На схеме проекта откройте меню добавления ресурсов и выберите **Volume**. Подключите его к созданному сервису и укажите путь **`/data`**. Дождитесь применения изменений. Сервис ожидает этот том перед запуском. На нём хранятся SQLite, вложения и история проверок.
5. Откройте у того же сервиса вкладку **Variables**. Добавьте переменные из таблицы. Секреты вводите в Railway и храните в серверной конфигурации.

   | Переменная | Значение |
   | --- | --- |
   | `APP_ENV` | `production` |
   | `DATABASE_URL` | `sqlite:////data/lab.db` |
   | `RAILWAY_RUN_UID` | `0`. В момент старта процесс настраивает владельца тома и запускает приложение с правами пользователя `lab`. |
   | `TELEGRAM_BOT_TOKEN` | Актуальный токен BotFather. Если токен ранее был опубликован или отправлен в переписке, перевыпустите его. |
   | `GEMINI_API_KEY` | Ключ Google AI Studio. Для входа в приложение и черновиков это поле можно заполнить позже. |
   | `GEMINI_MODEL` | По умолчанию `gemini-3.1-flash-lite`. |
   | `APP_URL` | Для стандартного домена сервис возьмёт адрес из `RAILWAY_PUBLIC_DOMAIN`. Для собственного домена задайте полный `https://`-адрес без пути. |

   `PORT`, `RAILWAY_VOLUME_MOUNT_PATH` и `RAILWAY_PUBLIC_DOMAIN` предоставляет Railway. Шаблон локальной конфигурации находится в `.env.example`. Ставки, лимиты и наличие пробных кредитов зависят от аккаунта. [Тарифы Railway](https://railway.com/pricing) · [Railway Volumes](https://docs.railway.com/volumes)

### Откройте HTTPS-адрес и проверьте Telegram

6. Перейдите в **Settings** → **Networking** → **Public Networking** → **Generate Domain**. Если Railway попросит выбрать целевой порт, укажите `8080` либо уже заданный `PORT` сервиса. Railway выпустит TLS-сертификат.
7. Примените отложенные изменения через **Deploy**. Если домен был добавлен после первого запуска, выполните **Redeploy**. После статуса **Active** откройте свой домен с путём `/api/health`. Ответ должен быть `{"ok":true}`. React и API обслуживаются с одного HTTPS-домена. Запросы frontend идут на относительные пути `/api/…`.
8. Откройте чат со своим ботом, отправьте `/start` и нажмите **Открыть BugReport Lab**. Проверьте сохранение черновика, запустите **Redeploy** и убедитесь, что черновик сохранился. После добавления ключа Gemini отправьте один отчёт на проверку. Для кнопки запуска в профиле бота настройте **Main Mini App** в BotFather с тем же адресом. [Публичные домены Railway](https://docs.railway.com/networking/public-networking) · [Telegram Mini Apps](https://core.telegram.org/bots/webapps)

Railway запускает web и бота в одном сервисе с одной репликой. Миграции выполняются при запуске после подключения тома. При проблемах со стартом откройте **Deployments** → **View Logs**. Для SQLite используйте резервные копии Railway Volume. [Резервные копии Railway](https://docs.railway.com/volumes/backups)

## 6. Тесты

Из корня проекта с активированной Python-виртуальной средой:

```sh
pip install -r backend/requirements-dev.txt
ruff check backend
ruff format --check backend
(cd backend && python -m pytest)
(cd frontend && npm ci && npm run build && npm test)
(cd frontend && npx playwright install chromium && npm run e2e)
```

На Linux могут понадобиться системные библиотеки Chromium. На CI используется `npx playwright install --with-deps chromium`. Для системного Chromium задайте `PLAYWRIGHT_CHROMIUM=/путь/к/chromium`. Playwright поднимает FastAPI с временной SQLite и тестовым AI-адаптером. Тестовый режим помечен в интерфейсе и запрещён конфигурацией вне `APP_ENV=test`. Ключи для тестов не требуются.

## 7. Резервное копирование и восстановление

База SQLite вместе с изображениями хранится в томе `lab-data`. Для резервирования используйте SQLite Backup API, который получает согласованный снимок даже при работающем веб-сервисе. При стандартном `DATABASE_URL`:

```sh
mkdir -p backups
chmod 700 backups
backup="backups/lab-$(date +%Y%m%d-%H%M%S).db"
docker compose exec -T web python -c 'import sqlite3; src=sqlite3.connect("/app/data/lab.db"); dst=sqlite3.connect("/tmp/lab-backup.db"); src.backup(dst); dst.close(); src.close()'
(umask 077; docker compose cp web:/tmp/lab-backup.db "$backup")
docker compose exec -T web rm -f /tmp/lab-backup.db
```

Храните копии в защищённом месте. Они содержат пользовательские отчёты и изображения. Для восстановления сначала сделайте копию текущего состояния. Остановите веб-сервис и запишите выбранную копию в том через одноразовый контейнер. Команда заменяет действующую базу:

```sh
docker compose stop web
docker compose run --rm --no-deps -T web sh -c 'cat > /app/data/restore.db && python -c "import sqlite3; d=sqlite3.connect(\"/app/data/restore.db\"); assert d.execute(\"pragma integrity_check\").fetchone()[0] == \"ok\"" && rm -f /app/data/lab.db-wal /app/data/lab.db-shm && mv /app/data/restore.db /app/data/lab.db' < backups/ИМЯ-КОПИИ.db
docker compose up -d web
```

`docker compose down -v` удаляет том вместе с отчётами и вложениями.

## Архитектура и правила оценки

- `frontend/src` содержит React-интерфейс, редактор, историю, статистику, локализацию и Telegram Web App SDK. Черновики автоматически сохраняются через REST. Несохранённый текст временно хранится в localStorage текущего браузера.
- `backend/lab` содержит FastAPI, проверку Telegram initData, SQLite-модели, работу с файлами, экспорт, статистику, Gemini-адаптер и Aiogram-бота.
- `backend/migrations` содержит миграцию схемы. Изображения хранятся в базе и используют общие бинарные записи для исторических снимков. Выгрузки перечисляют имена вложений. Изображения можно скачать отдельно из приложения.
- `backend/tests`, `frontend/src/*.test.tsx` и `frontend/e2e` содержат Pytest, Vitest и Playwright. `scripts` и `.github/workflows/ci.yml` отвечают за запуск и CI.
- Сервер суммирует баллы по критериям. Изменившийся текст порождает новый снимок при успешной проверке. Явная повторная оценка неизменённого снимка сохраняется как отдельная проверка. Проверку можно запрашивать с пустыми полями.
- В статистике и графике учитывается по одной последней подходящей оценке на уникальный отчёт. Изменение за неделю сравнивает средние за последние 7 дней и предыдущие 7 дней. Среднее улучшение использует разницу между первой и последней проверками, когда у отчёта есть хотя бы две оценки. Навыки сравниваются по доле от максимума своего критерия.
- Дневные лимиты считают фактические попытки обращения к провайдеру, включая запросы примера и неудачные обращения. Сутки считаются по UTC. В Telegram 8.0+ HTTPS-скачивание использует подписанную временную ссылку на 90 секунд. Доступны также загрузка средствами браузера и копирование текста.

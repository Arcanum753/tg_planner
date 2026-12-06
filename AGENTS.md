# AGENTS.md — Telegram Planner

## Назначение

Локальное offline-first SPA для управления нативными отложенными постами Telegram: мультиаккаунт,
календарь День/Неделя/Месяц/Год, 24-часовая шкала дня с настраиваемой точностью, Drag & Drop файлов
и постов, редактор с Markdown-разметкой, сетки-расписания с шагом и диапазоном времени. Без БД:
источник истины — серверы Telegram; `grids.json` хранит только параметры сеток.

## Стек и запуск

- Python 3.13, Flask 3, Telethon 1.46, python-dotenv.
- Запуск: `python app.py` или `start.bat` (окно не закрывается). Адрес: http://127.0.0.1:5000, только 127.0.0.1.
- Зависимости: `pip install -r requirements.txt`.
- API_ID/API_HASH вводятся в UI (окно авторизации или настройки), приложение само пишет `.env`
  через `POST /api/config`. Вручную править `.env` не требуется.
- `sessions/`, `static/uploads/`, `static/avatars/`, `static/thumbs/`, `grids.json`, `.env`, `__pycache__` —
  рантайм, в SVN не коммитятся.

## Структура

- `app.py` — Flask: REST API, статика, `api_view` (единый формат ошибок `{ok:false,error,flood_wait?}`).
- `account_manager.py` — единый asyncio-loop в daemon-потоке, пул `TelegramClient`, `ServiceError`,
  auth-flow телефон → код → 2FA, logout + удаление сессии/аватара, `configure()`.
- `telegram_service.py` — диалоги с флагом `can_schedule`, `GetScheduledHistoryRequest`,
  create/edit/delete/send-now/reschedule, маппинг entities и ошибок Telegram.
- `grids_service.py` — локальное хранилище сеток: валидация, частичное обновление, атомарная запись.
- `markdown_parser.py` — кастомный Markdown ↔ entities (7 стилей + ссылки).
- `templates/index.html` — разметка SPA, inline SVG, без внешних ресурсов.
- `static/css/style.css` — палитры тёмная/светлая через `[data-theme]` и CSS-переменные, layout-grid.
- `static/js/app.js` — состояние, API-клиент, аккаунты, настройки, вкладки, сайдбар, сплиттер.
- `static/js/calendar.js` — виды календаря, DnD, шкала дня.
- `static/js/editor.js` — модалка поста, форматирование, медиа, вставка из буфера.
- `static/js/grids.js` — вкладка «Сетка», карточки, слоты, drop-зона, кэши отложки и диалогов.

## Правила кода

- Без комментариев в коде (жёсткое требование ТЗ) — ни в Python, ни в JS/CSS/HTML.
- UI и сообщения об ошибках — на русском; код и имена — английские.
- Никаких внешних сетевых запросов, CDN, внешних шрифтов/иконок: всё локально, SVG inline.
- Все Telegram-вызовы — только через `AccountManager.run(coro)` (один event loop); синхронные HTTP-роуты
  оборачивать в `@api_view`, кидать `ServiceError` с человекочитаемым текстом.
- Загруженные файлы кладутся в `static/uploads/<uuid>/` и удаляются в `finally` (и при ошибках).
- Лимиты Telegram: ≤10 файлов на сообщение, ≤100 отложенных постов на чат, горизонт ≤365 дней —
  валидировать на фронте и на бэке.
- Сетки: пост занимает слот `floor((postMinutes - startMinutes) / step)`; альбом считается одним
  слотом; недоступны занятые и прошедшие слоты; кандидат — `slots[count(unavailable)]`.
- Медиа отложенного поста не заменяется через edit: редактируются только текст/время; в editor.js
  медиа в режиме редактирования read-only.

## Критичные детали

- Офсеты и длины entities в `markdown_parser.py` — в UTF-16 code units (суррогатные пары эмодзи = 2).
  Любые изменения парсера проверять на эмодзи, вложенности, экранировании и round-trip.
- Telethon 1.46: класс отправки сейчас — `messages.SendScheduledMessagesRequest` (не `SendScheduledRequest`);
  `messages.EditMessageRequest` принимает `entities` (не `formatting_entities`) и `schedule_date` для переноса.
  Перед использованием сверять сигнатуры установленной версии: `inspect.signature`.
- `phone_code_hash` хранится только в памяти (`AccountManager.code_hashes`), не персистится.
- `account_id` = имя файла сессии = цифры телефона без `+`.
- Альбомы: фото+видео уходят одним альбомом, документы — отдельным; caption только у первого альбома.
  `client.send_file` при передаче списка файлов возвращает `List[Message]` — id собирать через
  `created_ids()`, не индексировать результат напрямую.
- Список чатов: бейдж отложки и ближайшее время — из `GET /api/accounts/<id>/scheduled-summary`
  (`?chat_id=` — точечное обновление одного чата, `?refresh=1` — сброс кэша). Это по одному
  `GetScheduledHistory` на чат с `can_schedule`, поэтому кэш `SUMMARY_TTL=120`, параллельность 4,
  при любой мутации постов кэш аккаунта сбрасывается.
- Открытие чата: первый клик создаёт вкладку и ставит курсор календаря на ближайший отложенный пост;
  если он вне текущего периода «День»/«Неделя» — вид переключается на «Месяц» без записи в `tp_view`.
  По умолчанию чат открывается одним кликом, двойной клик включается настройкой `tp_dblclick`.
- Шкала дня: ширина панели клампится по окну `200…min(600, окно − сайдбар − 360 − 6)`, сторона
  панели — `tp_hours_side` (`right`/`left`), колонки сетки `#app` заданы явно через `grid-column`.
- Месяц: клик по числу только выбирает день (обновляет шкалу справа), модалку не открывает.
  Создание поста — DnD, виды День/Неделя или шкала дня.
- Шкала дня всегда 24 строки; точность 30/20/15/10/5 делит строку часа на столбцы, клик/drop
  в ячейке = точное время её начала.
- Ctrl+V в модалке нового поста добавляет картинки из буфера (если в буфере нет текста).
- Сетки: смена даты/канала и «Обновить слоты» перечитывают отложку из Telegram; смена времени/шага
  только пересчитывает слоты из кэша. После любой мутации постов вызывать `notifyChannelChanged`.
- `grids.json` — только параметры сеток, не отложка. Повреждённый файл читается как пустой и
  перезаписывается при следующем изменении; запись атомарная под `threading.Lock`.

## Состояние UI (localStorage)

`tp_theme`, `tp_account`, `tp_admin_filter`, `tp_view`, `tp_precision`, `tp_sidebar`, `tp_hours_w`,
`tp_dblclick`, `tp_hours_side`.

## Проверка перед коммитом

```
python -m py_compile app.py account_manager.py telegram_service.py markdown_parser.py grids_service.py
pip install esprima
python -c "import esprima, io; [esprima.parseScript(io.open('static/js/'+f, encoding='utf-8').read(), {'tolerant': False}) for f in ['app.js','calendar.js','editor.js','grids.js']]; print('js OK')"
python app.py
```

Смоук: `GET /api/config`, `GET /`, `GET /api/grids`, `GET /api/accounts/<id>/scheduled-summary`,
статика `/static/js/*.js`, `/static/css/style.css`.
Проверить также, что все `getElementById` из JS присутствуют в `templates/index.html`.

Юнит-проверки `markdown_parser` (вручную или скриптом): каждый из 7 стилей, вложенность, эмодзи/суррогаты,
экранирование `\`, незакрытые маркеры, round-trip `entities_to_markdown` → `parse_markdown`,
неподдерживаемые entity не теряют текст.

## SVN

- Рабочая копия: `D:\projects` (репозиторий `file:///D:/nextcloud/svn_repository`), проект — `tg_planner_py`.
- Исключения настроены через `svn:ignore` (`.env`, `sessions`, `static/uploads`, `static/avatars`,
  `grids.json`, `__pycache__`, `*.session`, `*.session-journal`). Новые файлы добавлять явно: `svn add <path>`.
- Коммит только по запросу пользователя, с описательным сообщением на русском.

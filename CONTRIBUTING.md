# Как помочь Focus Deck

Спасибо за интерес к проекту! Focus Deck — открытый проект под лицензией MIT, и мы рады баг-репортам,
идеям, исправлениям и улучшениям документации.

## Кодекс поведения

Общайтесь уважительно и по делу. Мы не терпим оскорбления, травлю и дискриминацию в любых формах.

## Быстрый старт

```bash
# Требуется Node.js 22.5+ (рекомендуется 24 LTS) и npm
npm install
node node_modules/electron/install.js   # обязательно один раз: Electron 45 не скачивает бинарник в postinstall
npm run dev                              # Vite-сервер: http://127.0.0.1:5173
npm run desktop                          # сборка + запуск Electron
npm test                                 # unit-тесты (vitest)
```

## Структура

- `src/` — общий интерфейс React для десктопа и веба; бизнес-логика в `src/lib/`, состояние в `src/state/`.
- `electron/main.cjs` — главный процесс: окно, SQLite (`node:sqlite`), IPC, трей, горячая клавиша, защита `<webview>`.
- `electron/preload.cjs` — узкий мост `window.focusDeck` (`contextIsolation`, `sandbox`).
- `electron/policy.cjs` — чистые функции политики безопасности (тестируются в `src/lib/policy.test.ts`).
- `scripts/` — QA-скрипты и публикация релиза.

## Правила для pull request

1. Создайте ветку от `main` с говорящим именем (`fix/...`, `feat/...`).
2. Держите изменения сфокусированными: одна задача — один PR.
3. Запустите перед отправкой:
   ```bash
   npm test
   npm run build
   node scripts/qa-v13-web.mjs       # нужен Chrome и запущенный preview на 127.0.0.1:4180
   node scripts/qa-electron.mjs      # Electron-QA; на Linux — через xvfb-run
   ```
4. Новую логику сопровождайте тестами (`src/**/*.test.ts` или проверками в QA-скриптах).
5. Не ослабляйте безопасность: не отключайте `sandbox`/`contextIsolation`, не добавляйте `nodeIntegration`,
   не пропускайте `file://` и произвольные схемы в гостевые сессии, не обходите ошибки сертификатов.
6. Соблюдайте стиль окружающего кода; интерфейс и документация — на русском языке.

## Безопасность

Не создавайте публичные issues для уязвимостей — пожалуйста, следуйте [SECURITY.md](SECURITY.md).

## Лицензия

Отправляя pull request, вы соглашаетесь, что ваш вклад распространяется под лицензией MIT (см. [LICENSE](LICENSE)).

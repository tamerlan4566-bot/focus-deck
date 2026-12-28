# Проверка проекта

## Локально

```bash
npm ci
npm test
npm run build
```

Для разработки интерфейса используйте `npm run dev`. Для просмотра production-сборки используйте `npm run preview`.

## Сборки

На Windows команда `npm run dist` создаёт установщик и portable в каталоге `release/`. На Linux команда `npm run dist:linux` создаёт AppImage, deb и tar.gz.

GitHub Actions содержит отдельные процессы для Windows и Linux. Результаты запусков доступны в [Actions](https://github.com/tamerlan4566-bot/focus-deck/actions). Контрольные суммы публикуются рядом с файлами релиза после успешной сборки.

## Дополнительные проверки

В каталоге `scripts/` находятся сценарии проверки веб-интерфейса, синхронизации и десктопного приложения. Для веб-сценариев нужен запущенный preview и браузер Chrome. Для десктопных сценариев нужен Electron.

- `node scripts/qa-web-features.mjs`
- `node scripts/qa-sync.mjs`
- `node scripts/qa-electron.mjs`
- `node scripts/qa-public.mjs` — проверка опубликованного сайта

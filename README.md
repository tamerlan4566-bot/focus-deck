# Focus Deck

Личный рабочий стол для фокуса, ссылок и заметок. Работает в браузере, на Windows и Linux.

![Обзор Focus Deck](docs/overview.png)

[Открыть веб-версию](https://tamerlan4566-bot.github.io/focus-deck/) · [Скачать релиз](https://github.com/tamerlan4566-bot/focus-deck/releases/tag/v1.4.1)

## Скачать

| Платформа | Загрузка |
| --- | --- |
| Windows x64 | [Установщик](https://github.com/tamerlan4566-bot/focus-deck/releases/download/v1.4.1/FocusDeck-Setup-1.4.1.exe) · [Portable](https://github.com/tamerlan4566-bot/focus-deck/releases/download/v1.4.1/FocusDeck-Portable-1.4.1.exe) |
| Linux x64 | [Последняя доступная Linux-сборка 1.3.0](https://github.com/tamerlan4566-bot/focus-deck/releases/tag/v1.3.0) |

Linux-сборка 1.4.1 пока отсутствует. На странице релиза 1.3.0 доступны deb для Debian/Ubuntu, AppImage и tar.gz. Контрольные суммы находятся рядом с файлами релиза.

## Возможности

- Таймер фокуса, перерывы, мини-таймер и полноэкранный режим.
- Фоновые звуки с микшером и сценариями для учёбы, работы и отдыха.
- Ссылки, находки, наблюдение за страницами и аналитика.
- Настраиваемые карточки, быстрые действия и переключение RU/EN для основных разделов.
- Локальное хранение, резервные копии и синхронизация между устройствами.

Радар работает, пока приложение открыто. Синхронизация зависит от доступности публичного релея. Для важных данных используйте экспорт резервной копии в настройках.

## Разработка

```bash
npm ci
node node_modules/electron/install.js
npm run dev
```

Сборка веб-версии — `npm run build`, тесты — `npm test`.

## Документация

[Архитектура](docs/ARCHITECTURE.md) · [Проверки и сборки](docs/TESTING.md) · [История изменений](CHANGELOG.md) · [Участие](CONTRIBUTING.md) · [Сообщения об уязвимостях](SECURITY.md)

Лицензия [MIT](LICENSE).

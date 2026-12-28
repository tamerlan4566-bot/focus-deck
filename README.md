# Focus Deck

Личный рабочий стол для фокуса, ссылок и заметок. Работает в браузере, на Windows и Linux.

![Обзор Focus Deck](docs/overview.png)

[Открыть веб-версию](https://tamerlan4566-bot.github.io/focus-deck/) · [Скачать релиз](https://github.com/tamerlan4566-bot/focus-deck/releases/tag/v1.4.1)

## Скачать

| Платформа | Загрузка |
| --- | --- |
| Windows x64 | [Установщик](https://github.com/tamerlan4566-bot/focus-deck/releases/download/v1.4.1/FocusDeck-Setup-1.4.1.exe) · [Portable](https://github.com/tamerlan4566-bot/focus-deck/releases/download/v1.4.1/FocusDeck-Portable-1.4.1.exe) |
| Linux x64 | [Debian/Ubuntu](https://github.com/tamerlan4566-bot/focus-deck/releases/download/v1.4.1/FocusDeck-1.4.1-Linux-x64.deb) · [AppImage](https://github.com/tamerlan4566-bot/focus-deck/releases/download/v1.4.1/FocusDeck-1.4.1-Linux-x64.AppImage) · [tar.gz](https://github.com/tamerlan4566-bot/focus-deck/releases/download/v1.4.1/FocusDeck-1.4.1-Linux-x64.tar.gz) |

Контрольные суммы Windows и Linux находятся в [Assets релиза 1.4.1](https://github.com/tamerlan4566-bot/focus-deck/releases/tag/v1.4.1).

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

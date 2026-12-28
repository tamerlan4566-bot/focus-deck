// Publishes desktop artifacts (release/) as a GitHub Release on the current repo.
// Version comes from package.json (TAG = v<version>).
// Token is read from Windows Credential Manager (target: git:https://github.com) or GITHUB_TOKEN; never printed.
// Usage: node scripts/publish-release.mjs
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO_NAME = process.env.FD_REPO || 'focus-deck';
const API = 'https://api.github.com';
const pkg = JSON.parse(await fs.readFile(path.join(ROOT, 'package.json'), 'utf8'));
const VERSION = pkg.version;
const TAG = `v${VERSION}`;

function readToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN.trim();
  const ps = `
$src = @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class FDCredReaderRel {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct CREDENTIAL {
    public int Flags; public int Type; public string TargetName; public string Comment;
    public long LastWritten; public int CredentialBlobSize; public IntPtr CredentialBlob;
    public int Persist; public int AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName;
  }
  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern bool CredRead(string target, int type, int reservedFlag, out IntPtr credentialPtr);
  [DllImport("advapi32.dll", SetLastError = true)]
  public static extern void CredFree(IntPtr buffer);
  public static string Read(string target) {
    IntPtr ptr;
    if (!CredRead(target, 1, 0, out ptr)) return "";
    CREDENTIAL cred = (CREDENTIAL)Marshal.PtrToStructure(ptr, typeof(CREDENTIAL));
    byte[] bytes = new byte[cred.CredentialBlobSize];
    Marshal.Copy(cred.CredentialBlob, bytes, 0, cred.CredentialBlobSize);
    CredFree(ptr);
    return Encoding.Unicode.GetString(bytes);
  }
}
"@
Add-Type -TypeDefinition $src
[Console]::Out.Write([FDCredReaderRel]::Read('git:https://github.com'))
`;
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8' });
  const token = (out || '').trim();
  if (!token) throw new Error('GitHub token not found in Windows Credential Manager');
  return token;
}

const token = readToken();
const auth = {
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'focus-deck-deploy',
};

async function api(method, url, body, allow404 = false) {
  const res = await fetch(url.startsWith('http') ? url : `${API}${url}`, {
    method,
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (allow404 && res.status === 404) return null;
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

function releaseBody(homepage) {
  const dl = (file) => `https://github.com/tamerlan4566-bot/focus-deck/releases/download/${TAG}/${file}`;
  return [
    `**Focus Deck ${VERSION}** — рабочий стол внимания.`,
    '',
    '### Скачать в один клик',
    '',
    '| Система | Файл | Что это |',
    '| --- | --- | --- |',
    `| Windows x64 | [\`FocusDeck-Setup-${VERSION}.exe\`](${dl(`FocusDeck-Setup-${VERSION}.exe`)}) | Установщик NSIS: ярлыки в «Пуск» и на рабочем столе, обновление поверх прошлой версии |`,
    `| Windows x64 | [\`FocusDeck-Portable-${VERSION}.exe\`](${dl(`FocusDeck-Portable-${VERSION}.exe`)}) | Портативный запуск без установки, один файл |`,
    `| Linux x64 | [\`FocusDeck-${VERSION}-Linux-x64.AppImage\`](${dl(`FocusDeck-${VERSION}-Linux-x64.AppImage`)}) | Один файл: \`chmod +x\` и запуск, без установки и root |`,
    `| Linux x64 | [\`FocusDeck-${VERSION}-Linux-x64.deb\`](${dl(`FocusDeck-${VERSION}-Linux-x64.deb`)}) | Debian / Ubuntu: двойной клик или \`sudo apt install ./файл.deb\` |`,
    `| Linux x64 | [\`FocusDeck-${VERSION}-Linux-x64.tar.gz\`](${dl(`FocusDeck-${VERSION}-Linux-x64.tar.gz`)}) | Архив: распаковать и запустить \`focus-deck\` |`,
    '',
    'Также файлы прикреплены ниже в разделе **Assets**. Сборки не подписаны сертификатом издателя: Windows SmartScreen может попросить подтверждение при первом запуске, а в Linux AppImage может понадобиться установить \`libfuse2\` (или запустить с \`--appimage-extract-and-run\`).',
    '',
    '### Что нового в 1.3.0',
    '- **Linux**: полноценная десктоп-сборка — AppImage, `.deb` и `.tar.gz` для x64. На Linux сохраняется нативная рамка окна (верхняя панель использует всю ширину, без отступа под кнопки Windows), иконка ставится из PNG, данные лежат в `~/.config/Focus Deck/focusdeck.sqlite`. Сборка и Electron-QA выполняются в GitHub Actions на `ubuntu-latest` с `xvfb`.',
    '- **Скачивание в один клик**: в веб-версии появилась кнопка «Скачать» в верхней панели, в «Настройках» — карточка «Скачать для компьютера», в палитре команд — «Скачать приложение для компьютера». Окно загрузки само определяет ОС (Windows → установщик, Linux → AppImage) и даёт прямые ссылки на файлы GitHub Releases.',
    '- **Больше безопасности**:',
    '  - все IPC-обработчики `fd:*` принимают вызовы только от главного фрейма главного окна (`handleTrusted`), остальные отклоняются с событием `ipc-rejected`;',
    '  - у сессии оболочки и у сессии встроенных приложений запрещены устройства (USB / HID / Bluetooth / Serial), захват экрана и все разрешения кроме `clipboard-sanitized-write` (и `fullscreen` для гостей);',
    '  - в гостевой сессии `webRequest.onBeforeRequest` пропускает только `http(s)`, `ws(s)`, `data:`, `blob:`, `about:`; `file://` по-прежнему отвечает `403`;',
    '  - навигация подфреймов гостя ограничена безопасными схемами (`will-frame-navigate`), редиректы главного окна за пределы интерфейса заблокированы (`will-redirect`), `<webview>` нельзя создать вне главного окна;',
    '  - фузы Electron: отключены `ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS` и `--inspect`, включены шифрование cookie, проверка целостности `app.asar` и загрузка только из `app.asar`;',
    '  - «Радар» ограничивает размер скачиваемой страницы 3 МБ и при потоковом чтении (chunked-ответы), в SQLite включён `trusted_schema = OFF`, имена файлов экспорта очищаются от путей;',
    '  - в HTML добавлен `<meta name="referrer" content="no-referrer">`, CSP и правила `<webview>` вынесены в тестируемый модуль `electron/policy.cjs`.',
    '- **Открытый код**: лицензия MIT (`LICENSE`), политика безопасности (`SECURITY.md`), журнал изменений (`CHANGELOG.md`), руководство для участников (`CONTRIBUTING.md`). В «Настройках» — карточка «Открытый код» со ссылками на репозиторий, лицензию, политику безопасности и GitHub Issues.',
    '',
    '### Возможности 1.2.x',
    '- **Настраиваемая раскладка**: карточки обзора можно перетаскивать и менять их ширину и высоту мышью, тачем и клавиатурой. Раскладка сохраняется на устройстве; `minH` — нижняя граница высоты (шаг 8 px, 160…1400), `0` — авто.',
    '- **Замок правки**: блокирует изменения карточек и данных, сохраняя доступ к просмотру и рабочим инструментам.',
    '- **Встроенный браузер**: адресная строка, переходы назад и вперёд, домашняя страница и локальная история. Десктоп использует изолированный `<webview>`, веб-версия — `iframe`; на десктопе окно браузера лежит ниже системной полосы управления окном.',
    '- **Звук и таймер**: шесть атмосфер (тишина / дождь / розовый шум / костёр / ветер / океан), кнопка «Быстрый старт», стеклянный интерфейс.',
    '- **Внешнее приложение и подключённые приложения**: несколько приложений в чипах (монограмма, название, хост), переключение, редактирование, отключение; изолированное встроенное окно с перезагрузкой, полноэкранным режимом и экраном ошибки.',
    '- **Палитра команд `Ctrl+K`**, **импорт закладок из HTML** (Chrome, Edge, Яндекс Браузер, Firefox, Safari), трей с таймером и глобальная горячая клавиша `Ctrl+Shift+Space`.',
    '',
    '### Десктоп (Windows x64)',
    `- \`FocusDeck-Setup-${VERSION}.exe\` — установщик (NSIS): ярлыки в меню «Пуск» и на рабочем столе, выбор папки установки; обновляет 1.2.x поверх и сохраняет рабочее пространство.`,
    `- \`FocusDeck-Portable-${VERSION}.exe\` — портативный запуск без установки.`,
    '- Локальная база: `%APPDATA%/Focus Deck/focusdeck.sqlite` (SQLite, WAL); профиль устройства — там же.',
    '',
    '### Десктоп (Linux x64)',
    '```bash',
    `chmod +x FocusDeck-${VERSION}-Linux-x64.AppImage && ./FocusDeck-${VERSION}-Linux-x64.AppImage`,
    `# или`,
    `sudo apt install ./FocusDeck-${VERSION}-Linux-x64.deb`,
    `# или`,
    `tar -xzf FocusDeck-${VERSION}-Linux-x64.tar.gz && ./FocusDeck-${VERSION}-Linux-x64/focus-deck`,
    '```',
    '- Локальная база: `~/.config/Focus Deck/focusdeck.sqlite` (SQLite, WAL).',
    '- На Linux используется стандартная рамка окна и системные кнопки управления; трей и глобальная горячая клавиша работают, если окружение рабочего стола их поддерживает.',
    '',
    '### Веб-версия',
    `- Публичная ссылка: ${homepage}`,
    '- Устанавливается как PWA, открывается офлайн после первого визита. В верхней панели веб-версии — кнопка «Скачать» с автоопределением ОС.',
    '',
    '### Синхронизация',
    '- Один код пространства (`XXXX-XXXX-…`) объединяет устройства. Данные шифруются AES-256-GCM и сжимаются gzip.',
    '- Офлайн-правки копятся локально и сливаются при подключении (HLC LWW по полям, удаление побеждает).',
    '- Документы версии 1.0.x автоматически получают коллекцию подключённых приложений при обновлении.',
    '',
    '### Безопасность и исходный код',
    `- Политика безопасности и описание защиты: [SECURITY.md](https://github.com/tamerlan4566-bot/focus-deck/blob/main/SECURITY.md).`,
    `- Исходный код под лицензией MIT: [github.com/tamerlan4566-bot/focus-deck](https://github.com/tamerlan4566-bot/focus-deck).`,
  ].join('\n');
}

async function main() {
  const me = await api('GET', '/user');
  const owner = me.login;
  const repo = await api('GET', `/repos/${owner}/${REPO_NAME}`);
  const releaseUrl = `https://github.com/${owner}/${REPO_NAME}/releases/tag/${TAG}`;
  const body = releaseBody(repo.homepage);

  let release = await api('GET', `/repos/${owner}/${REPO_NAME}/releases/tags/${TAG}`, undefined, true);
  if (!release) {
    console.log(`Creating release ${TAG}…`);
    release = await api('POST', `/repos/${owner}/${REPO_NAME}/releases`, {
      tag_name: TAG,
      target_commitish: 'main',
      name: `Focus Deck ${VERSION}`,
      body,
      draft: false,
      prerelease: false,
    });
  } else {
    console.log(`Release ${TAG} already exists — updating notes.`);
    release = await api('PATCH', `/repos/${owner}/${REPO_NAME}/releases/${release.id}`, {
      name: `Focus Deck ${VERSION}`,
      body,
    });
  }

  const assets = await api('GET', `/repos/${owner}/${REPO_NAME}/releases/${release.id}/assets`);
  const assetsByName = new Map((assets || []).map((asset) => [asset.name, asset]));
  const files = [
    { name: `FocusDeck-Setup-${VERSION}.exe`, file: path.join(ROOT, 'release', `FocusDeck-Setup-${VERSION}.exe`), label: `Focus Deck ${VERSION} — установщик Windows x64` },
    { name: `FocusDeck-Setup-${VERSION}.exe.blockmap`, file: path.join(ROOT, 'release', `FocusDeck-Setup-${VERSION}.exe.blockmap`), label: `Focus Deck ${VERSION} — карта блоков установщика` },
    { name: `FocusDeck-Portable-${VERSION}.exe`, file: path.join(ROOT, 'release', `FocusDeck-Portable-${VERSION}.exe`), label: `Focus Deck ${VERSION} — портативная сборка Windows x64` },
  ];
  // Linux artifacts are built by .github/workflows/linux.yml and attached to the release by CI.
  // If they happen to be present locally (e.g. a manual Linux build), upload them here too.
  const linuxAssets = [
    { name: `FocusDeck-${VERSION}-Linux-x64.AppImage`, file: path.join(ROOT, 'release', `FocusDeck-${VERSION}-Linux-x64.AppImage`), label: `Focus Deck ${VERSION} — AppImage Linux x64` },
    { name: `FocusDeck-${VERSION}-Linux-x64.deb`, file: path.join(ROOT, 'release', `FocusDeck-${VERSION}-Linux-x64.deb`), label: `Focus Deck ${VERSION} — .deb Debian/Ubuntu x64` },
    { name: `FocusDeck-${VERSION}-Linux-x64.tar.gz`, file: path.join(ROOT, 'release', `FocusDeck-${VERSION}-Linux-x64.tar.gz`), label: `Focus Deck ${VERSION} — архив Linux x64` },
  ];
  for (const asset of linuxAssets) {
    try {
      await fs.access(asset.file);
      files.push(asset);
    } catch {
      console.log(`  (пропуск ${asset.name}: файла нет локально — его приложит CI-воркфлоу linux.yml)`);
    }
  }

  for (const f of files) {
    const existing = assetsByName.get(f.name);
    if (existing) {
      console.log(`  replacing ${f.name}…`);
      await api('DELETE', `/repos/${owner}/${REPO_NAME}/releases/assets/${existing.id}`);
    }
    const data = await fs.readFile(f.file);
    const sizeMb = (data.length / 1024 / 1024).toFixed(1);
    console.log(`  uploading ${f.name} (${sizeMb} MB)…`);
    const res = await fetch(`https://uploads.github.com/repos/${owner}/${REPO_NAME}/releases/${release.id}/assets?name=${encodeURIComponent(f.name)}`, {
      method: 'POST',
      headers: {
        ...auth,
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(data.length),
      },
      body: data,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`upload ${f.name} -> ${res.status} ${text.slice(0, 300)}`);
    const asset = JSON.parse(text);
    console.log(`  ✓ ${asset.name} (${(asset.size / 1024 / 1024).toFixed(1)} MB) ${asset.browser_download_url}`);
  }
  console.log(`Release: ${releaseUrl}`);
}

main().catch((err) => {
  console.error('Release failed:', err.message);
  process.exit(1);
});

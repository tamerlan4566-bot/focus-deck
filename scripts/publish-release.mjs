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
  return [
    `**Focus Deck ${VERSION}** — рабочий стол внимания.`,
    '',
    '### Что нового в 1.2.1',
    '- **Высота карточек без «прыжков»**: `minH` теперь означает нижнюю границу высоты в пикселях (шаг 8 px, 160…1400), `0` — автоматическая высота. Карточка не прыгает и не прячет контент после перезагрузки или смены ширины.',
    '- **Защита `<webview>` подтверждена проверками**: только `http(s)`, без preload и Node.js, `sandbox` + `contextIsolation`, `webSecurity`, отдельная сессия `persist:focus-apps`; всплывающие окна гостя уходят во внешний браузер, `file://` и другие схемы заблокированы даже для программного `loadURL`, недействительные сертификаты никогда не обходятся.',
    '- **Встроенный браузер над нативной рамкой**: окно и все кнопки toolbar опущены ниже 64 px системной полосы управления окном, полноэкранный режим тоже не заходит под неё.',
    '- **Веб-версия встроенного браузера**: `iframe` в `sandbox` без top-navigation, `referrerpolicy="no-referrer"`, подсказка «открыть во вкладке» на всех загруженных страницах, 12-секундный таймаут с понятным экраном ошибки для сайтов, запрещающих встраивание (`X-Frame-Options`, CSP `frame-ancestors`).',
    '- **Звук и таймер**: три новые атмосферы — «Костёр», «Ветер», «Океан» (всего 6), кнопка «Быстрый старт» в карточке таймера, более плавные переходы и отклик кнопок.',
    '- **Установка и обновление**: установщик обновляет прошлую версию на месте и создаёт ярлык «Focus Deck» на рабочем столе и в меню «Пуск», указывающий на установленную версию 1.2.1.',
    '',
    '### Возможности 1.2.0',
    '- **Настраиваемая раскладка**: карточки обзора можно перетаскивать и менять их ширину и высоту мышью, тачем и клавиатурой. Раскладка сохраняется на устройстве.',
    '- **Замок правки**: блокирует изменения карточек и данных, сохраняя доступ к просмотру и рабочим инструментам.',
    '- **Встроенный браузер**: адресная строка, переходы назад и вперёд, домашняя страница и локальная история. Десктоп использует изолированный `<webview>`, веб-версия — `iframe`.',
    '- **Стеклянный интерфейс**: обновлённые панели и адаптивная верхняя панель.',
    '',
    '### Также включает возможности 1.1.0',
    '- **Внешнее приложение**: блок «Встроенные окна» с полями «Название» и «Ссылка», кнопками «Открыть в встроенном окне» / «Открыть во вкладке» и подсказкой «только http / https».',
    '- **Подключённые приложения**: несколько приложений в виде чипов (монограмма, название, хост, метка «в окне»), переключение, редактирование и отключение. Список синхронизируется между устройствами.',
    '- **Встроенное окно**: в десктопе — изолированный `<webview>` (только http/https, без Node.js и preload, отдельная сессия), кнопки «Назад», «Перезагрузить», «Во вкладке», полноэкранный режим (Esc), экран ошибки с повтором. В веб-версии — безопасный `iframe` с подсказкой и запасным открытием во вкладке.',
    '- **Палитра команд `Ctrl+K`**: переходы по разделам, управление таймером, тихим режимом и звуком, синхронизация, экспорт, открытие подключённых приложений и быстрый запуск ссылок с клавиатуры.',
    '- **Импорт закладок из браузера**: кнопка «Импорт закладок» на странице «Ссылки» читает HTML-экспорт Chrome / Edge / Яндекс Браузера / Firefox / Safari, переносит папки в теги и темы, пропускает дубли и не-http ссылки.',
    '- **Трей и горячая клавиша**: иконка в системном трее с таймером и меню (старт/пауза, сброс, показать/скрыть), глобальная комбинация `Ctrl+Shift+Space` для старта/паузы.',
    '',
    '### Десктоп (Windows x64)',
    `- \`FocusDeck-Setup-${VERSION}.exe\` — установщик (NSIS): ярлыки в меню «Пуск» и на рабочем столе, выбор папки установки; обновляет 1.1.x / 1.2.0 поверх и сохраняет рабочее пространство.`,
    `- \`FocusDeck-Portable-${VERSION}.exe\` — портативный запуск без установки.`,
    '- Локальная база: `%APPDATA%/Focus Deck/focusdeck.sqlite` (SQLite, WAL); профиль устройства — там же.',
    '',
    '### Веб-версия',
    `- Публичная ссылка: ${homepage}`,
    '- Устанавливается как PWA, открывается офлайн после первого визита.',
    '',
    '### Синхронизация',
    '- Один код пространства (`XXXX-XXXX-…`) объединяет устройства. Данные шифруются AES-256-GCM и сжимаются gzip.',
    '- Офлайн-правки копятся локально и сливаются при подключении (HLC LWW по полям, удаление побеждает).',
    '- Документы версии 1.0.x автоматически получают коллекцию подключённых приложений при обновлении.',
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

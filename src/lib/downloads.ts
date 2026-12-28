import type { OsKind } from '../types';

/** Version injected by Vite from package.json (fallback for plain Node / tests). */
export const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.4.0';

export const REPO_OWNER = 'tamerlan4566-bot';
export const REPO_NAME = 'focus-deck';
export const REPO_SLUG = `${REPO_OWNER}/${REPO_NAME}`;
export const REPO_URL = `https://github.com/${REPO_SLUG}`;
export const RELEASES_URL = `${REPO_URL}/releases`;
export const RELEASE_TAG = `v${APP_VERSION}`;
export const RELEASE_URL = `${REPO_URL}/releases/tag/${RELEASE_TAG}`;
export const SOURCE_URL = REPO_URL;
export const LICENSE_NAME = 'MIT';
export const LICENSE_URL = `${REPO_URL}/blob/main/LICENSE`;
export const SECURITY_URL = `${REPO_URL}/blob/main/SECURITY.md`;
export const CONTRIBUTING_URL = `${REPO_URL}/blob/main/CONTRIBUTING.md`;
export const CHANGELOG_URL = `${REPO_URL}/blob/main/CHANGELOG.md`;
export const ISSUES_URL = `${REPO_URL}/issues`;

export type DownloadAssetId = 'windows-installer' | 'windows-portable' | 'linux-appimage' | 'linux-deb' | 'linux-tar';

export interface DownloadAsset {
  id: DownloadAssetId;
  platform: 'windows' | 'linux';
  group: string;
  file: string;
  url: string;
  title: string;
  note: string;
}

const ASSET_FILES: Record<DownloadAssetId, (version: string) => string> = {
  'windows-installer': (v) => `FocusDeck-Setup-${v}.exe`,
  'windows-portable': (v) => `FocusDeck-Portable-${v}.exe`,
  'linux-appimage': (v) => `FocusDeck-${v}-Linux-x64.AppImage`,
  'linux-deb': (v) => `FocusDeck-${v}-Linux-x64.deb`,
  'linux-tar': (v) => `FocusDeck-${v}-Linux-x64.tar.gz`,
};

/** Direct download URL of a release asset on GitHub (one click starts the download). */
export function releaseAssetUrl(file: string, version: string = APP_VERSION): string {
  return `${REPO_URL}/releases/download/v${version}/${encodeURIComponent(file)}`;
}

/** All desktop downloads offered by the app and the public website for this version. */
export function downloadAssets(version: string = APP_VERSION): DownloadAsset[] {
  const file = (id: DownloadAssetId) => ASSET_FILES[id](version);
  const mk = (id: DownloadAssetId, platform: DownloadAsset['platform'], group: string, title: string, note: string): DownloadAsset => {
    const name = file(id);
    return { id, platform, group, file: name, url: releaseAssetUrl(name, version), title, note };
  };
  return [
    mk('windows-installer', 'windows', 'Windows · x64', 'Установщик (.exe)', 'NSIS: ярлыки в «Пуск» и на рабочем столе, обновление поверх прошлой версии'),
    mk('windows-portable', 'windows', 'Windows · x64', 'Portable (.exe)', 'Запуск без установки, один файл'),
    mk('linux-deb', 'linux', 'Linux · x64', 'Debian / Ubuntu (.deb)', 'Установка двойным кликом или sudo apt install ./файл.deb'),
    mk('linux-appimage', 'linux', 'Linux · x64', 'AppImage', 'Один файл: chmod +x и запуск, без установки и root'),
    mk('linux-tar', 'linux', 'Linux · x64', 'Архив (.tar.gz)', 'Распаковать и запустить focus-deck из папки'),
  ];
}

/** Detects the visitor's OS from a user agent / platform string (works in browsers and in tests). */
export function detectOsKind(input?: { userAgent?: string; platform?: string }): OsKind {
  const ua = String(input?.userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '')).toLowerCase();
  const platform = String(input?.platform ?? (typeof navigator !== 'undefined' ? navigator.platform : '')).toLowerCase();
  // The user agent wins over navigator.platform: platforms can be spoofed or inconsistent
  // (e.g. a Linux UA with a generic Win32 platform string in embedded webviews).
  if (/android/.test(ua)) return 'android';
  if (/iphone|ipad|ipod/.test(ua) || (/mac/.test(platform) && /mobile/.test(ua))) return 'ios';
  if (/cros/.test(ua)) return 'unknown';
  if (/windows|win32|win64/.test(ua)) return 'windows';
  if (/linux|x11/.test(ua)) return 'linux';
  if (/mac os x|macintosh/.test(ua)) return 'macos';
  if (/^win/.test(platform)) return 'windows';
  if (/linux|x11/.test(platform)) return 'linux';
  if (/mac/.test(platform)) return 'macos';
  return 'unknown';
}

/** The asset that fits the detected OS best (Windows → installer; Debian/Ubuntu → .deb; other Linux → AppImage). */
export function recommendedDownloadId(osKind: OsKind, userAgent: string = typeof navigator !== 'undefined' ? navigator.userAgent : ''): DownloadAssetId | null {
  if (osKind === 'windows') return 'windows-installer';
  if (osKind === 'linux') return /ubuntu|debian/i.test(userAgent) ? 'linux-deb' : 'linux-appimage';
  return null;
}

export function recommendedAsset(osKind: OsKind, version: string = APP_VERSION): DownloadAsset | null {
  const id = recommendedDownloadId(osKind);
  return id ? downloadAssets(version).find((asset) => asset.id === id) || null : null;
}

export const OS_LABELS: Record<OsKind, string> = {
  windows: 'Windows',
  linux: 'Linux',
  macos: 'macOS',
  android: 'Android',
  ios: 'iOS',
  unknown: 'ваша система',
};

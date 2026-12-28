import { describe, expect, it } from 'vitest';
import {
  APP_VERSION,
  LICENSE_NAME,
  LICENSE_URL,
  RELEASES_URL,
  REPO_URL,
  SECURITY_URL,
  SOURCE_URL,
  detectOsKind,
  downloadAssets,
  recommendedAsset,
  recommendedDownloadId,
  releaseAssetUrl,
} from './downloads';

describe('download links (one click from GitHub Releases)', () => {
  it('builds direct asset URLs for the current version', () => {
    const assets = downloadAssets('1.4.0');
    expect(assets.map((a) => a.id)).toEqual([
      'windows-installer',
      'windows-portable',
      'linux-deb',
      'linux-appimage',
      'linux-tar',
    ]);
    expect(assets.map((a) => a.file)).toEqual([
      'FocusDeck-Setup-1.4.0.exe',
      'FocusDeck-Portable-1.4.0.exe',
      'FocusDeck-1.4.0-Linux-x64.deb',
      'FocusDeck-1.4.0-Linux-x64.AppImage',
      'FocusDeck-1.4.0-Linux-x64.tar.gz',
    ]);
    for (const asset of assets) {
      expect(asset.url).toBe(
        `https://github.com/tamerlan4566-bot/focus-deck/releases/download/v1.4.0/${asset.file}`,
      );
      expect(asset.url.startsWith('https://github.com/tamerlan4566-bot/focus-deck/releases/download/')).toBe(true);
    }
  });

  it('uses the injected app version by default', () => {
    expect(APP_VERSION).toBe('1.4.0');
    expect(releaseAssetUrl('FocusDeck-Setup-1.4.0.exe')).toBe(
      'https://github.com/tamerlan4566-bot/focus-deck/releases/download/v1.4.0/FocusDeck-Setup-1.4.0.exe',
    );
    expect(downloadAssets()[0].url).toContain('/releases/download/v1.4.0/');
  });

  it('offers Windows and Linux builds and nothing else', () => {
    const assets = downloadAssets('1.4.0');
    expect(assets.filter((a) => a.platform === 'windows')).toHaveLength(2);
    expect(assets.filter((a) => a.platform === 'linux')).toHaveLength(3);
  });
});

describe('OS detection and recommendation', () => {
  it('detects Windows user agents', () => {
    expect(detectOsKind({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36', platform: 'Win32' })).toBe('windows');
    expect(recommendedDownloadId('windows')).toBe('windows-installer');
  });

  it('detects Linux user agents and recommends the AppImage', () => {
    expect(detectOsKind({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140 Safari/537.36', platform: 'Linux x86_64' })).toBe('linux');
    expect(recommendedDownloadId('linux')).toBe('linux-appimage');
    expect(recommendedAsset('linux', '1.4.0')?.file).toBe('FocusDeck-1.4.0-Linux-x64.AppImage');
  });

  it('recommends the deb package for Ubuntu and Debian', () => {
    expect(recommendedDownloadId('linux', 'Ubuntu Linux')).toBe('linux-deb');
    expect(recommendedDownloadId('linux', 'Debian Linux')).toBe('linux-deb');
    expect(recommendedDownloadId('linux', 'Fedora Linux')).toBe('linux-appimage');
  });

  it('does not confuse Android with desktop Linux or iPhone with macOS', () => {
    expect(detectOsKind({ userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/140 Mobile Safari/537.36', platform: 'Linux armv8l' })).toBe('android');
    expect(detectOsKind({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148', platform: 'iPhone' })).toBe('ios');
    expect(detectOsKind({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15', platform: 'MacIntel' })).toBe('macos');
    expect(detectOsKind({ userAgent: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) Chrome/140 Safari/537.36', platform: 'Linux x86_64' })).toBe('unknown');
    expect(recommendedDownloadId('android')).toBeNull();
    expect(recommendedDownloadId('ios')).toBeNull();
    expect(recommendedAsset('macos', '1.4.0')).toBeNull();
    expect(recommendedAsset('unknown', '1.4.0')).toBeNull();
  });
});

describe('open-source links', () => {
  it('points to the public repository, MIT license and security policy', () => {
    expect(REPO_URL).toBe('https://github.com/tamerlan4566-bot/focus-deck');
    expect(SOURCE_URL).toBe(REPO_URL);
    expect(RELEASES_URL).toBe(`${REPO_URL}/releases`);
    expect(LICENSE_NAME).toBe('MIT');
    expect(LICENSE_URL).toBe(`${REPO_URL}/blob/main/LICENSE`);
    expect(SECURITY_URL).toBe(`${REPO_URL}/blob/main/SECURITY.md`);
  });
});

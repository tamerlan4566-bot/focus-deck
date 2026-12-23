// Publishes desktop artifacts (release/) as a GitHub Release on the current repo.
// Token is read from Windows Credential Manager (target: git:https://github.com) or GITHUB_TOKEN; never printed.
// Usage: node scripts/publish-release.mjs
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO_NAME = process.env.FD_REPO || 'focus-deck';
const TAG = 'v1.0.0';
const API = 'https://api.github.com';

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

async function main() {
  const me = await api('GET', '/user');
  const owner = me.login;
  const repo = await api('GET', `/repos/${owner}/${REPO_NAME}`);
  const releaseUrl = `https://github.com/${owner}/${REPO_NAME}/releases/tag/${TAG}`;

  let release = await api('GET', `/repos/${owner}/${REPO_NAME}/releases/tags/${TAG}`, undefined, true);
  if (!release) {
    console.log(`Creating release ${TAG}…`);
    release = await api('POST', `/repos/${owner}/${REPO_NAME}/releases`, {
      tag_name: TAG,
      target_commitish: 'main',
      name: 'Focus Deck 1.0.0',
      body: [
        '**Focus Deck 1.0.0** — рабочий стол внимания.',
        '',
        '### Десктоп (Windows x64)',
        '- `FocusDeck-Setup-1.0.0.exe` — установщик (NSIS): ярлыки в меню «Пуск» и на рабочем столе, выбор папки установки.',
        '- `FocusDeck-Portable-1.0.0.exe` — портативный запуск без установки.',
        '- Локальная база: `%APPDATA%/FocusDeck/focusdeck.sqlite` (SQLite, WAL).',
        '',
        '### Веб-версия',
        `- Публичная ссылка: ${repo.homepage}`,
        '- Устанавливается как PWA, открывается офлайн после первого визита.',
        '',
        '### Синхронизация',
        '- Один код пространства (`XXXX-XXXX-…`) объединяет устройства. Данные шифруются AES-256-GCM и сжимаются gzip.',
        '- Офлайн-правки копятся локально и сливаются при подключении (HLC LWW по полям, удаление побеждает).',
      ].join('\n'),
      draft: false,
      prerelease: false,
    });
  } else {
    console.log(`Release ${TAG} already exists.`);
  }

  const assets = await api('GET', `/repos/${owner}/${REPO_NAME}/releases/${release.id}/assets`);
  const have = new Set((assets || []).map((a) => a.name));
  const files = [
    { name: 'FocusDeck-Setup-1.0.0.exe', file: path.join(ROOT, 'release', 'FocusDeck-Setup-1.0.0.exe'), label: 'Focus Deck 1.0.0 — установщик Windows x64' },
    { name: 'FocusDeck-Portable-1.0.0.exe', file: path.join(ROOT, 'release', 'FocusDeck-Portable-1.0.0.exe'), label: 'Focus Deck 1.0.0 — портативная сборка Windows x64' },
  ];

  for (const f of files) {
    if (have.has(f.name)) {
      console.log(`  ${f.name} already uploaded.`);
      continue;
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

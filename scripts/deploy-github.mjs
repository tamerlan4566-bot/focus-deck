// Publishes Focus Deck to GitHub:
//   - main      -> source code
//   - gh-pages  -> built web app (dist/) + GitHub Pages enabled
// Token is read from Windows Credential Manager (target: git:https://github.com) and never printed.
// Usage: node scripts/deploy-github.mjs
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = process.env.FD_REPO || 'focus-deck';
const API = 'https://api.github.com';

function readToken() {
  if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN.trim();
  const ps = `
$src = @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class FDCredReader {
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
[Console]::Out.Write([FDCredReader]::Read('git:https://github.com'))
`;
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8' });
  const token = (out || '').trim();
  if (!token) throw new Error('GitHub token not found in Windows Credential Manager');
  return token;
}

const token = readToken();
const headers = {
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'focus-deck-deploy',
  'Content-Type': 'application/json',
};

async function api(method, url, body, { allow404 = false, raw = false } = {}) {
  const res = await fetch(url.startsWith('http') ? url : `${API}${url}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (allow404 && (res.status === 404 || res.status === 409)) return null;
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${url} -> ${res.status} ${text.slice(0, 400)}`);
  return raw ? text : text ? JSON.parse(text) : null;
}

async function walk(dir, base = dir, out = []) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(full, base, out);
    else out.push({ full, rel: path.relative(base, full).split(path.sep).join('/') });
  }
  return out;
}

async function pushBranch(owner, repo, branch, files, message) {
  const refPath = `/repos/${owner}/${repo}/git/ref/heads/${branch}`;
  const existing = await api('GET', refPath, undefined, { allow404: true });
  const parentSha = existing?.object?.sha || null;

  // Upload blobs in small parallel batches.
  const blobs = [];
  for (let i = 0; i < files.length; i += 6) {
    const chunk = files.slice(i, i + 6);
    const results = await Promise.all(
      chunk.map(async ({ full, rel }) => {
        const content = await fs.readFile(full);
        const blob = await api('POST', `/repos/${owner}/${repo}/git/blobs`, {
          content: content.toString('base64'),
          encoding: 'base64',
        });
        return { path: rel, mode: '100644', type: 'blob', sha: blob.sha };
      }),
    );
    blobs.push(...results);
  }

  const tree = await api('POST', `/repos/${owner}/${repo}/git/trees`, { tree: blobs });
  const commit = await api('POST', `/repos/${owner}/${repo}/git/commits`, {
    message,
    tree: tree.sha,
    parents: parentSha ? [parentSha] : [],
  });
  if (existing) {
    await api('PATCH', `/repos/${owner}/${repo}/git/refs/heads/${branch}`, { sha: commit.sha, force: true });
  } else {
    await api('POST', `/repos/${owner}/${repo}/git/refs`, { ref: `refs/heads/${branch}`, sha: commit.sha });
  }
  console.log(`  ${branch}: ${commit.sha.slice(0, 7)} (${blobs.length} files)`);
}

async function main() {
  const me = await api('GET', '/user');
  const owner = me.login;
  console.log(`Authenticated as ${owner}`);

  let repo = await api('GET', `/repos/${owner}/${REPO}`, undefined, { allow404: true });
  if (!repo) {
    console.log(`Creating repository ${owner}/${REPO}…`);
    repo = await api('POST', '/user/repos', {
      name: REPO,
      description: 'Focus Deck — стол внимания: таймер фокуса, трекер ссылок, архив находок, радар и аналитика. Десктоп (Electron) + веб с E2E-синхронизацией.',
      private: false,
      has_issues: true,
      has_projects: false,
      has_wiki: false,
      auto_init: false,
    });
  }
  console.log(`Repo: ${repo.html_url}`);

  // Git Data API refuses to work on a brand-new empty repository; seed it with one file first.
  const seedFile = await api('GET', `/repos/${owner}/${REPO}/contents/README.md`, undefined, { allow404: true });
  if (!seedFile) {
    console.log('Repository is empty — creating initial commit…');
    await api('PUT', `/repos/${owner}/${REPO}/contents/README.md`, {
      message: 'Initial commit',
      content: Buffer.from('# Focus Deck\n').toString('base64'),
    });
    await new Promise((r) => setTimeout(r, 1500));
  }

  // ------------------------------------------------------------- source -> main
  const sourceFiles = [];
  const rootFiles = [
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'vite.config.ts',
    'index.html',
    '.gitignore',
    'README.md',
    'LICENSE',
    'SECURITY.md',
    'CHANGELOG.md',
    'CONTRIBUTING.md',
  ];
  for (const entry of rootFiles) {
    try {
      await fs.access(path.join(ROOT, entry));
      sourceFiles.push({ full: path.join(ROOT, entry), rel: entry });
    } catch {
      // optional file
    }
  }
  for (const dir of ['src', 'electron', 'public', 'scripts', 'build-assets', '.github']) {
    for (const f of await walk(path.join(ROOT, dir))) {
      if (f.rel.includes('.tmp-')) continue;
      sourceFiles.push({ full: f.full, rel: `${dir}/${f.rel}` });
    }
  }
  console.log(`Pushing source (${sourceFiles.length} files) to main…`);
  await pushBranch(owner, REPO, 'main', sourceFiles, 'Focus Deck: source snapshot');

  // ------------------------------------------------------------- web build -> gh-pages
  const distIndex = path.join(ROOT, 'dist', 'index.html');
  await fs.access(distIndex).catch(() => {
    throw new Error('dist/index.html not found — run "npm run build" first');
  });
  const distFiles = (await walk(path.join(ROOT, 'dist'))).map((f) => ({ ...f, rel: f.rel }));
  distFiles.push({ full: path.join(ROOT, 'dist', 'index.html'), rel: 'index.html' });
  const unique = Array.from(new Map(distFiles.map((f) => [f.rel, f])).values());
  // .nojekyll keeps underscore-prefixed files and skips Jekyll processing.
  const nojekyll = path.join(ROOT, '.nojekyll.tmp');
  await fs.writeFile(nojekyll, '');
  unique.push({ full: nojekyll, rel: '.nojekyll' });
  console.log(`Pushing web build (${unique.length} files) to gh-pages…`);
  await pushBranch(owner, REPO, 'gh-pages', unique, 'Focus Deck: web build');
  await fs.rm(nojekyll, { force: true });

  // ------------------------------------------------------------- pages
  const pages = await api('GET', `/repos/${owner}/${REPO}/pages`, undefined, { allow404: true });
  if (!pages) {
    console.log('Enabling GitHub Pages (gh-pages branch)…');
    try {
      await api('POST', `/repos/${owner}/${REPO}/pages`, { source: { branch: 'gh-pages', path: '/' } });
    } catch (err) {
      // Pages may be enabled automatically right after the first push; re-check the configured source.
      const state = await api('GET', `/repos/${owner}/${REPO}/pages`, undefined, { allow404: true });
      if (state?.source?.branch !== 'gh-pages') throw err;
      console.log(`  Pages was already enabled (source: ${state.source.branch})`);
    }
  } else if (pages.source?.branch !== 'gh-pages') {
    console.log(`Switching GitHub Pages source from ${pages.source?.branch} to gh-pages…`);
    await api('PUT', `/repos/${owner}/${REPO}/pages`, { source: { branch: 'gh-pages', path: '/' } });
  } else {
    console.log('GitHub Pages already points to gh-pages');
  }

  await api('PATCH', `/repos/${owner}/${REPO}`, {
    homepage: `https://${owner}.github.io/${REPO}/`,
    description: repo.description,
  });

  // ------------------------------------------------------------- wait for build
  let build = null;
  for (let i = 0; i < 40; i++) {
    build = await api('GET', `/repos/${owner}/${REPO}/pages/builds/latest`, undefined, { allow404: true });
    if (build && build.status === 'built') break;
    if (build && build.status === 'errored') throw new Error(`Pages build error: ${build.error?.message || 'unknown'}`);
    await new Promise((r) => setTimeout(r, 4000));
  }
  const url = `https://${owner}.github.io/${REPO}/`;
  console.log(`Pages: ${build ? build.status : 'pending'} -> ${url}`);
}

main().catch((err) => {
  console.error('Deploy failed:', err.message);
  process.exit(1);
});

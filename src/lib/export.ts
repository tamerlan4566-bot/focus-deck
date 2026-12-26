import type { LinkItem, WorkspaceDoc } from '../types';
import { isAlive } from '../types';
import { isWorkspaceDoc } from './crypto';
import { LINK_STATUS_META } from './meta';
import { upgradeDoc } from './seed';

export interface BackupFile {
  app: 'focus-deck';
  version: 1;
  exportedAt: number;
  workspaceCode: string;
  doc: WorkspaceDoc;
}

export function buildBackup(doc: WorkspaceDoc, workspaceCode: string): string {
  const payload: BackupFile = {
    app: 'focus-deck',
    version: 1,
    exportedAt: Date.now(),
    workspaceCode,
    doc,
  };
  return JSON.stringify(payload, null, 2);
}

function fillSettingsDefaults(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const doc = raw as Record<string, unknown>;
  if (doc.settings && typeof doc.settings === 'object') {
    const s = doc.settings as Record<string, unknown>;
    if (!s._m || typeof s._m !== 'object') s._m = {};
    if (!s.externalApp || typeof s.externalApp !== 'object') s.externalApp = { name: 'Obsidian', url: 'https://obsidian.md' };
    if (typeof s.focusMin !== 'number') s.focusMin = 25;
    if (typeof s.breakMin !== 'number') s.breakMin = 5;
    if (typeof s.longBreakMin !== 'number') s.longBreakMin = 15;
    if (typeof s.sessionsBeforeLongBreak !== 'number') s.sessionsBeforeLongBreak = 4;
    if (typeof s.dailyGoal !== 'number') s.dailyGoal = 6;
    if (typeof s.sound !== 'string') s.sound = 'rain';
    if (typeof s.volume !== 'number') s.volume = 0.35;
    if (typeof s.quiet !== 'boolean') s.quiet = false;
    if (typeof s.autoStartBreaks !== 'boolean') s.autoStartBreaks = false;
    if (typeof s.autoStartFocus !== 'boolean') s.autoStartFocus = false;
    if (typeof s.radarAuto !== 'boolean') s.radarAuto = true;
  }
  return doc;
}

export interface ParsedImport {
  doc: WorkspaceDoc;
  workspaceCode: string | null;
}

export function parseBackup(text: string): ParsedImport {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Файл не является корректным JSON');
  }
  if (!data || typeof data !== 'object') throw new Error('Пустой или повреждённый файл резервной копии');
  const obj = data as Record<string, unknown>;
  const rawDoc = (obj.doc ?? obj) as unknown;
  fillSettingsDefaults(rawDoc);
  if (!isWorkspaceDoc(rawDoc)) throw new Error('Это не резервная копия Focus Deck');
  return {
    doc: upgradeDoc(rawDoc),
    workspaceCode: typeof obj.workspaceCode === 'string' ? obj.workspaceCode : null,
  };
}

function csvCell(value: string | number): string {
  const text = String(value).replace(/"/g, '""');
  return `"${text}"`;
}

export function linksToCsv(doc: WorkspaceDoc): string {
  const rows: string[] = [['Название', 'URL', 'Домен', 'Статус', 'Тема', 'Теги', 'Прогресс', 'Заметки', 'Открытий', 'Обновлено'].map(csvCell).join(';')];
  const links: LinkItem[] = Object.values(doc.links)
    .filter(isAlive)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  for (const link of links) {
    rows.push(
      [
        link.title,
        link.url,
        link.domain,
        LINK_STATUS_META[link.status]?.label || link.status,
        link.topic,
        link.tags.join(', '),
        `${link.progress}%`,
        link.notes.replace(/\r?\n/g, ' '),
        link.openCount || 0,
        new Date(link.updatedAt).toLocaleString('ru-RU'),
      ]
        .map(csvCell)
        .join(';'),
    );
  }
  return `\uFEFF${rows.join('\r\n')}`;
}

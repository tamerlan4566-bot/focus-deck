import { createContext, useContext } from 'react';

export type Route = 'overview' | 'links' | 'finds' | 'radar' | 'analytics' | 'settings';

export interface UiContextValue {
  openSync: () => void;
  openDownload: () => void;
  navigate: (route: Route) => void;
  route: Route;
}

export const UiContext = createContext<UiContextValue>({
  openSync: () => undefined,
  openDownload: () => undefined,
  navigate: () => undefined,
  route: 'overview',
});

export function useUi(): UiContextValue {
  return useContext(UiContext);
}

export const ROUTE_META: Record<Route, { title: string; subtitle: string; eyebrow: string }> = {
  overview: {
    title: 'Обзор',
    subtitle: 'Личный хаб ссылок и внимания',
    eyebrow: 'FOCUS DECK / ОБЗОР',
  },
  links: {
    title: 'Ссылки',
    subtitle: 'Трекер прогресса: от очереди до изученного',
    eyebrow: 'FOCUS DECK / ССЫЛКИ',
  },
  finds: {
    title: 'Архив находок',
    subtitle: 'Витрина ссылок с короткими комментариями и связями',
    eyebrow: 'FOCUS DECK / АРХИВ',
  },
  radar: {
    title: 'Радар изменений',
    subtitle: 'Наблюдение за страницами — пока в ручном и полуавтоматическом ритме',
    eyebrow: 'FOCUS DECK / РАДАР',
  },
  analytics: {
    title: 'Аналитика внимания',
    subtitle: 'Куда уходят минуты фокуса и открытия — без оценок и блокировок',
    eyebrow: 'FOCUS DECK / АНАЛИТИКА',
  },
  settings: {
    title: 'Настройки',
    subtitle: 'Пространство, резервные копии и ритм работы',
    eyebrow: 'FOCUS DECK / НАСТРОЙКИ',
  },
};

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

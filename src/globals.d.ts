import type * as React from 'react';

declare global {
  /** Injected by Vite `define` from package.json version. */
  const __APP_VERSION__: string;
}

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      // Electron's <webview> tag, enabled only in the desktop shell (webviewTag: true).
      webview: React.DetailedHTMLProps<
        React.HTMLAttributes<HTMLElement> & {
          src?: string;
          partition?: string;
          useragent?: string;
        },
        HTMLElement
      >;
    }
  }
}

export {};

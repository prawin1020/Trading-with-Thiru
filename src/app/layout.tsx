import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { Shell } from '../ui/shell.tsx';
import { THEME_SCRIPT } from '../ui/theme.tsx';
import './globals.css';

export const metadata: Metadata = { title: { default: 'IndiaScreener AI', template: '%s | IndiaScreener AI' }, description: 'Screens Indian stocks on end-of-day prices. Educational use only, not investment advice.' };
export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="flex min-h-dvh flex-col lg:h-dvh">
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}

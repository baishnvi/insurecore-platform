import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Providers } from '@/components/providers';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'InsureCore — Insurance operations, without the blind spots',
    template: '%s | InsureCore',
  },
  description:
    'Digital insurance policy, underwriting and claims management platform for policyholders, agents, underwriters and claims teams.',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}

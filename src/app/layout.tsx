import type { Metadata, Viewport } from "next";
import { Literata, Source_Sans_3 } from "next/font/google";

import { Providers } from "./providers";
import "./globals.css";

const body = Source_Sans_3({ variable: "--font-body", subsets: ["latin"] });
// Designed for reading e-books, which is what this desk produces.
const display = Literata({ variable: "--font-display", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { template: "%s | PM CRM", default: "PM CRM" },
  description: "Client and project record for project and account managers",
};

export const viewport: Viewport = { themeColor: "#f3f5f8" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${body.variable} ${display.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}

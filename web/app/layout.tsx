import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Quick Cut",
  description: "Paste your recipes and a dinner time, then cook every dish hands-free.",
  appleWebApp: { capable: true, title: "Quick Cut", statusBarStyle: "default" },
  icons: { icon: "/favicon.ico", apple: "/apple-touch-icon.png" },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: [
  { media: "(prefers-color-scheme: light)", color: "#e6eaeb" },
  { media: "(prefers-color-scheme: dark)", color: "#1c1c1e" },
] };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full bg-stone-50 text-stone-900">{children}</body>
    </html>
  );
}

import "@fontsource-variable/schibsted-grotesk";
import "@fontsource-variable/noto-sans-devanagari";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";
import "./globals.css";
import type { Metadata, Viewport } from "next";

export const metadata: Metadata = {
  title: { default: "Cutcheck", template: "%s · Cutcheck" },
  description: "First-pass review for brand video before it goes live.",
};
export const viewport: Viewport = { themeColor: "#f3f5f4" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

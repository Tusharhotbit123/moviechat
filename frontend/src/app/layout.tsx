import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Inter } from "next/font/google";
import "@/styles/globals.css";

// Inter stands in for SF Pro where the system font isn't Apple's.
const inter = Inter({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600"],
  variable: "--font-inter",
});

// Render the page per request so browsers never keep a stale copy pointing at old build files.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "MovieChat",
  description: "Your AI companion for movies.",
};

export const viewport: Viewport = {
  themeColor: "#050507",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <body>{children}</body>
    </html>
  );
}

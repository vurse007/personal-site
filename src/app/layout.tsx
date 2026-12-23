import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Inter, Newsreader } from "next/font/google";
import { profile, SITE_URL } from "@/lib/profile";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

/** Your voice: the name and the bio. */
const newsreader = Newsreader({
  variable: "--font-newsreader",
  style: ["normal", "italic"],
  subsets: ["latin"],
});

/** The interface: chips, ask bar, chat answers. */
const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: profile.name,
  description: profile.tagline,
  authors: [{ name: profile.name, url: SITE_URL }],
  // The picture for both is opengraph-image.jpg in this folder.
  openGraph: { type: "website", url: "/", siteName: profile.name, title: profile.name, description: profile.tagline, locale: "en_US" },
  twitter: { card: "summary_large_image", title: profile.name, description: profile.tagline },
};

export const viewport: Viewport = { themeColor: "#000000", colorScheme: "dark" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${newsreader.variable} ${inter.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}

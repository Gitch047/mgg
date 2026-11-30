import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "MGG Drive — Document Management for Modern Chambers",
  description:
    "MGG Drive is a law-firm document management system: a document browser, templates, a rich-text editor with autosave, access levels, and a full audit trail.",
  icons: {
    icon: "/logo.svg",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      {/* suppressHydrationWarning on <body> too: browser extensions (ColorZilla
          writes cz-shortcut-listen="true", Grammarly and friends do the same)
          inject attributes here before React hydrates, which used to raise a
          scary console error through no fault of the app. This silences only
          THIS element's attribute diff — real bugs deeper in the tree still
          warn, so the teaching value of hydration errors is not lost. */}
      <body
        suppressHydrationWarning
        className={`${geistSans.variable} ${geistMono.variable} antialiased bg-background text-foreground`}
      >
        {children}
        <Toaster position="bottom-right" richColors closeButton />
      </body>
    </html>
  );
}

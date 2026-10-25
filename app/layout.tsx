import type { Metadata, Viewport } from "next";
import "./globals.css";

const siteUrl = process.env.APP_URL ?? "https://www.keralaaiacademy.com";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "Kerala Academy for Artificial Intelligence (KAAI)",
    template: "%s | KAAI",
  },
  description:
    "KAAI — AI training in Kerala. Practical courses in Python, Data Science, Machine Learning and Generative AI.",
  icons: { icon: "/assets/kaai_logo.png", apple: "/assets/kaai_logo.png" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0d4573",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

import type { Metadata, Viewport } from "next";
import { absoluteUrl, site } from "@/lib/site";
import "./globals.css";

const description =
  "KAAI — AI training in Kerala. Self-paced video courses and programs in Python, Data Science, Machine Learning and Generative AI.";

export const metadata: Metadata = {
  metadataBase: new URL(absoluteUrl("/")),
  title: {
    default: `${site.name} (${site.shortName}) | AI Courses & Training`,
    template: `%s | ${site.shortName}`,
  },
  description,
  openGraph: {
    type: "website",
    siteName: `${site.name} (${site.shortName})`,
    locale: "en_IN",
    images: [{ url: "/assets/kaai_logo.png", alt: `${site.shortName} logo` }],
  },
  twitter: { card: "summary_large_image" },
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

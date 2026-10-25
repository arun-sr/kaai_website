/**
 * Verified academy details, carried over from the original site (legacy/index.html).
 * Only facts KAAI has published itself belong here (PRD §2.10).
 */
export const site = {
  name: "Kerala Academy for Artificial Intelligence",
  shortName: "KAAI",
  tagline: "Innovate. Learn. Lead with AI.",
  url: "https://www.keralaaiacademy.com",
  email: "info@keralaaiacademy.com",
  phones: ["+91 8943438494", "+91 9995140889"],
  address: {
    display: "KAAI, Trivandrum-08, Kerala, India",
    locality: "Trivandrum",
    region: "Kerala",
    postalCode: "695008",
    country: "IN",
  },
  whatsapp: {
    url: "https://wa.me/918943438494?text=Hi%2C%20I%20want%20to%20know%20more%20about%20KAAI%20programs",
    qr: "/assets/kaai_whatsapp_qr.png",
  },
  social: [
    { label: "Instagram", handle: "@kaai.tvm", url: "https://instagram.com/kaai.tvm" },
    { label: "YouTube", handle: "@KaaiAcademy", url: "https://youtube.com/@KaaiAcademy" },
    { label: "YouTube", handle: "@AiAcademyKerala", url: "https://youtube.com/@AiAcademyKerala" },
  ],
} as const;

/** Phone number in tel: link form. */
export const telHref = (phone: string) => `tel:${phone.replace(/\s+/g, "")}`;

/** Absolute URL for canonical links, Open Graph and structured data. */
export function absoluteUrl(path = "/"): string {
  const base = process.env.APP_URL ?? site.url;
  return new URL(path, base).toString();
}

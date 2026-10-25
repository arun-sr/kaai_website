import type { Metadata } from "next";
import { ContactBlock } from "@/components/ContactBlock";

export const metadata: Metadata = {
  title: "Contact & Support",
  description: "Contact KAAI in Trivandrum by phone, email or WhatsApp for course, program and enrollment questions.",
  alternates: { canonical: "/contact" },
  openGraph: { url: "/contact" },
};

export default function ContactPage() {
  return (
    <>
      <div className="container page-head">
        <h1 className="gradient-text">Contact &amp; support</h1>
        <p>
          Questions about a course, a program, a payment or your account? Reach us by phone, email or WhatsApp.
          Please include your order reference if your question is about a purchase.
        </p>
      </div>
      <section className="section" style={{ paddingTop: 16 }} aria-label="Contact details">
        <div className="container">
          <ContactBlock />
        </div>
      </section>
    </>
  );
}

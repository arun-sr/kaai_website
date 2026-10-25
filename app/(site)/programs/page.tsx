import type { Metadata } from "next";
import Link from "next/link";
import { programs } from "@/lib/content";
import { site } from "@/lib/site";

export const metadata: Metadata = {
  title: "Programs, Training & Workshops",
  description:
    "KAAI's in-person programs in Trivandrum: AI@School, training, internships, projects, workshops and certifications in Python, Data Science, ML and Generative AI.",
  alternates: { canonical: "/programs" },
  openGraph: { url: "/programs" },
};

export default function ProgramsPage() {
  return (
    <>
      <div className="container page-head">
        <h1 className="gradient-text">Programs &amp; workshops</h1>
        <p>
          Alongside self-paced online courses, KAAI runs in-person programs in Trivandrum. Schedules, fees and
          eligibility vary by program — contact us for current batches.
        </p>
      </div>

      <section className="section" style={{ paddingTop: 16 }} aria-label="Programs">
        <div className="container">
          <ul className="program-list">
            {programs.map((p) => (
              <li key={p.name}>
                <strong className="gradient-text">{p.name}</strong>
                <span>{p.summary}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="section alt" aria-labelledby="enquire-heading">
        <div className="container" style={{ textAlign: "center", maxWidth: 720 }}>
          <h2 id="enquire-heading" className="gradient-text" style={{ fontSize: 30, marginBottom: 12 }}>
            Ask about the next batch
          </h2>
          <p className="muted" style={{ marginBottom: 24 }}>
            Tell us which program you&apos;re interested in and we&apos;ll share dates and details.
          </p>
          <div className="cta-row" style={{ justifyContent: "center" }}>
            <a className="btn primary large" href={site.whatsapp.url} target="_blank" rel="noopener noreferrer">
              WhatsApp us
            </a>
            <a className="btn outline large" href={`mailto:${site.email}?subject=${encodeURIComponent("Program enquiry")}`}>
              Email us
            </a>
            <Link className="btn outline large" href="/courses">
              Or start online
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}

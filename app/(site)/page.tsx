import type { Metadata } from "next";
import Link from "next/link";
import { ContactBlock } from "@/components/ContactBlock";
import { CourseCard } from "@/components/CourseCard";
import { JsonLd } from "@/components/JsonLd";
import { getCatalogCategories, getFeaturedCourses } from "@/lib/catalog/queries";
import { generalFaqs, howItWorks, programs, topics, whyKaai } from "@/lib/content";
import { absoluteUrl, site } from "@/lib/site";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: `${site.name} (${site.shortName}) | AI Courses & Training in Kerala` },
  description:
    "Self-paced AI video courses and in-person training from KAAI, Trivandrum. Python, Data Science, Machine Learning and Generative AI. Pay once, learn at your own pace.",
  alternates: { canonical: "/" },
  openGraph: { url: "/" },
};

/** The homepage must render even if the database is briefly unavailable. */
async function loadCatalogTeasers() {
  try {
    const [featured, categories] = await Promise.all([getFeaturedCourses(3), getCatalogCategories()]);
    return { featured, categories };
  } catch (err) {
    console.error("homepage: catalog unavailable", err);
    return { featured: [], categories: [] };
  }
}

export default async function HomePage() {
  const { featured, categories } = await loadCatalogTeasers();

  return (
    <>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "EducationalOrganization",
          name: `${site.name} (${site.shortName})`,
          url: site.url,
          logo: absoluteUrl("/assets/kaai_logo.png"),
          email: site.email,
          telephone: site.phones[0].replace(/\s+/g, ""),
          address: {
            "@type": "PostalAddress",
            addressLocality: site.address.locality,
            addressRegion: site.address.region,
            postalCode: site.address.postalCode,
            addressCountry: site.address.country,
          },
          sameAs: site.social.map((s) => s.url),
        }}
      />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: generalFaqs.map((f) => ({
            "@type": "Question",
            name: f.question,
            acceptedAnswer: { "@type": "Answer", text: f.answer },
          })),
        }}
      />

      <section className="hero" aria-labelledby="hero-heading">
        <div className="container hero-inner">
          <div className="hero-text">
            <h1 id="hero-heading">Empowering the Next Generation of AI Innovators</h1>
            <p className="lead">
              Learn practical AI skills with KAAI — self-paced video courses you buy once and keep, plus in-person
              training, internships and workshops in Python, Data Science, Machine Learning and Generative AI.
            </p>
            <div className="cta-row">
              <Link className="btn primary large" href="/courses">
                Explore Courses
              </Link>
              <Link className="btn outline large" href="/programs">
                Programs &amp; workshops
              </Link>
            </div>
          </div>
          <div className="hero-card">
            <strong className="gradient-text">Transform Your Future</strong>
            <ul>
              <li>Self-paced video courses</li>
              <li>AI@School • Training • Internship</li>
              <li>Projects • Workshops</li>
            </ul>
          </div>
        </div>
      </section>

      {featured.length > 0 && (
        <section className="section alt" aria-labelledby="featured-heading">
          <div className="container">
            <div className="section-head">
              <h2 id="featured-heading" className="gradient-text">
                Latest courses
              </h2>
              <p>Recorded courses you can start today and come back to anytime.</p>
            </div>
            <div className="course-grid">
              {featured.map((c) => (
                <CourseCard key={c.id} course={c} />
              ))}
            </div>
            <div className="section-foot">
              <Link className="btn outline" href="/courses">
                See all courses
              </Link>
            </div>
          </div>
        </section>
      )}

      {categories.length > 0 && (
        <section className="section" aria-labelledby="categories-heading">
          <div className="container">
            <div className="section-head">
              <h2 id="categories-heading" className="gradient-text">
                Browse by category
              </h2>
            </div>
            <div className="category-chips" style={{ justifyContent: "center" }}>
              {categories.map((c) => (
                <Link key={c.slug} className="chip" href={`/courses?category=${c.slug}`}>
                  {c.name} ({c.courseCount})
                </Link>
              ))}
            </div>
          </div>
        </section>
      )}

      <section className="section" aria-labelledby="topics-heading">
        <div className="container">
          <div className="section-head">
            <h2 id="topics-heading" className="gradient-text">
              What you can learn
            </h2>
            <p>Practical skills, taught through projects.</p>
          </div>
          <div className="grid cols-4">
            {topics.map((t) => (
              <div key={t.title} className="card accent">
                <h3>{t.title}</h3>
                <p>{t.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="section alt" aria-labelledby="how-heading">
        <div className="container">
          <div className="section-head">
            <h2 id="how-heading" className="gradient-text">
              How it works
            </h2>
          </div>
          <ol className="steps">
            {howItWorks.map((s) => (
              <li key={s.title}>
                <strong>{s.title}</strong>
                <span>{s.body}</span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section id="programs" className="section" aria-labelledby="programs-heading">
        <div className="container">
          <div className="section-head">
            <h2 id="programs-heading" className="gradient-text">
              Our focus areas
            </h2>
            <p>Alongside online courses, KAAI runs in-person programs in Trivandrum.</p>
          </div>
          <ul className="program-list">
            {programs.map((p) => (
              <li key={p.name}>
                <strong className="gradient-text">{p.name}</strong>
                <span>{p.summary}</span>
              </li>
            ))}
          </ul>
          <div className="section-foot">
            <Link className="btn outline" href="/programs">
              About our programs
            </Link>
          </div>
        </div>
      </section>

      <section id="why" className="section alt" aria-labelledby="why-heading">
        <div className="container">
          <div className="section-head">
            <h2 id="why-heading" className="gradient-text">
              Why learn with KAAI?
            </h2>
          </div>
          <div className="grid cols-3">
            {whyKaai.map((w) => (
              <div key={w.title} className="card accent">
                <h3>{w.title}</h3>
                <p>{w.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="section faq" aria-labelledby="faq-heading">
        <div className="container" style={{ maxWidth: 860 }}>
          <div className="section-head">
            <h2 id="faq-heading" className="gradient-text">
              Frequently asked questions
            </h2>
          </div>
          {generalFaqs.map((f) => (
            <details key={f.question}>
              <summary>{f.question}</summary>
              <p>{f.answer}</p>
            </details>
          ))}
        </div>
      </section>

      <section id="contact" className="section alt" aria-label="Contact">
        <div className="container">
          <ContactBlock />
        </div>
      </section>
    </>
  );
}

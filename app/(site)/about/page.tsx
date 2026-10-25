import type { Metadata } from "next";
import Link from "next/link";
import { whyKaai } from "@/lib/content";
import { site } from "@/lib/site";

export const metadata: Metadata = {
  title: "About Us",
  description:
    "The Kerala Academy for Artificial Intelligence (KAAI) is an AI training academy in Trivandrum, Kerala, teaching Python, Data Science, Machine Learning and Generative AI.",
  alternates: { canonical: "/about" },
  openGraph: { url: "/about" },
};

export default function AboutPage() {
  return (
    <>
      <div className="container page-head">
        <h1 className="gradient-text">About KAAI</h1>
        <p>{site.tagline}</p>
      </div>

      <section className="section" style={{ paddingTop: 16 }} aria-label="Who we are">
        <div className="container prose" style={{ maxWidth: 820 }}>
          <p>
            The Kerala Academy for Artificial Intelligence (KAAI) is an AI training academy based in Trivandrum,
            Kerala. We teach practical skills in Python, Data Science, Machine Learning and Generative AI through
            training programs, internships, projects and workshops — and bring AI education into schools through
            AI@School.
          </p>
          <p>
            Our self-paced video courses make the same practical approach available to learners anywhere: pay once,
            learn at your own pace, and keep access to the course and its future updates.
          </p>
          <p>
            We also share free videos on our YouTube channels,{" "}
            {site.social
              .filter((s) => s.label === "YouTube")
              .map((s, i) => (
                <span key={s.url}>
                  {i > 0 && " and "}
                  <a href={s.url} target="_blank" rel="noopener noreferrer">
                    {s.handle}
                  </a>
                </span>
              ))}
            .
          </p>
        </div>
      </section>

      <section className="section alt" aria-labelledby="values-heading">
        <div className="container">
          <div className="section-head">
            <h2 id="values-heading" className="gradient-text">
              How we teach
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
          <div className="section-foot">
            <Link className="btn primary" href="/courses">
              Explore Courses
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}

/**
 * Development seed: one category and one DRAFT demo course with a small curriculum.
 * Safe to re-run (upserts by slug). Refuses to run against production.
 *
 * The demo course is clearly labelled and kept as DRAFT so it can never appear in the
 * public catalog. No instructor, testimonial or outcome data is invented (PRD §2.10).
 */
import "dotenv/config";
import { db } from "../lib/db";

async function main() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to seed a production database.");
  }

  const category = await db.category.upsert({
    where: { slug: "machine-learning" },
    update: {},
    create: { name: "Machine Learning", slug: "machine-learning", sortOrder: 1 },
  });

  const slug = "demo-python-for-ai";
  const existing = await db.course.findUnique({ where: { slug } });
  if (existing) {
    console.log(`Seed: demo course already exists (${existing.id}); nothing to do.`);
    return;
  }

  const course = await db.course.create({
    data: {
      slug,
      title: "[DEMO] Python for AI — Foundations",
      subtitle: "Development seed data. Not a real course.",
      description: "Placeholder course used to exercise the catalog, checkout and player during development.",
      categoryId: category.id,
      level: "BEGINNER",
      targetAudience: "Development and QA only.",
      prerequisites: ["None"],
      outcomes: ["Exercise the course player", "Exercise progress tracking"],
      skills: ["Python"],
      pricePaise: 149_900,
      status: "DRAFT",
      accessTerms: "One-time payment. Lifetime access to this course and its eligible future updates.",
      updatePolicy: "New and revised lessons added to this course are included at no extra cost.",
      faqs: [{ question: "Is this a real course?", answer: "No — it is development seed data." }],
      modules: {
        create: [
          {
            title: "Getting started",
            sortOrder: 1,
            lessons: {
              create: [
                { title: "Welcome", sortOrder: 1, isPreview: true, status: "PUBLISHED", durationSec: 120 },
                { title: "Setting up Python", sortOrder: 2, status: "PUBLISHED", durationSec: 600 },
              ],
            },
          },
          {
            title: "Core Python",
            sortOrder: 2,
            lessons: {
              create: [
                { title: "Variables and types", sortOrder: 1, status: "PUBLISHED", durationSec: 900 },
                { title: "Functions (draft)", sortOrder: 2, status: "DRAFT" },
              ],
            },
          },
        ],
      },
    },
  });

  console.log(`Seed: created demo course ${course.slug} (${course.id}) as DRAFT.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());

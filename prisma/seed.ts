/**
 * Development seed: a category and two clearly labelled demo courses.
 *   - one PUBLISHED, so the local catalog and course page have something to show
 *   - one DRAFT, to check that drafts stay out of the public catalog
 * Safe to re-run (skips courses that already exist). Refuses to run against production.
 * No instructor, testimonial or outcome data is invented (PRD §2.10).
 */
import "dotenv/config";
import type { Prisma } from "../generated/prisma/client";
import { db } from "../lib/db";

const ACCESS = "One-time payment. Lifetime access to this course and its eligible future updates.";
const UPDATES = "New and revised lessons added to this course are included at no extra cost.";

function demoCourses(categoryId: string): Prisma.CourseCreateInput[] {
  return [
    {
      slug: "demo-python-for-ai",
      title: "[DEMO] Python for AI — Foundations",
      subtitle: "Development seed data. Not a real course.",
      description: "Placeholder course used to exercise the catalog, checkout and player during development.",
      category: { connect: { id: categoryId } },
      level: "BEGINNER",
      targetAudience: "Development and QA only.",
      prerequisites: ["None"],
      outcomes: ["Exercise the course player", "Exercise progress tracking"],
      skills: ["Python"],
      pricePaise: 149_900,
      status: "DRAFT",
      accessTerms: ACCESS,
      updatePolicy: UPDATES,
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
    {
      slug: "demo-machine-learning-basics",
      title: "[DEMO] Machine Learning Basics",
      subtitle: "Published demo course for local development. Not a real course.",
      description:
        "This placeholder course exists so the catalog, course page and purchase panel can be checked locally.\n\nIt is created only by the development seed and never in production.",
      category: { connect: { id: categoryId } },
      level: "INTERMEDIATE",
      targetAudience: "Developers checking the platform locally.",
      prerequisites: ["Basic Python"],
      outcomes: ["See the curriculum layout", "See preview badges", "See the purchase panel", "See related courses"],
      skills: ["Python", "scikit-learn"],
      pricePaise: 249_900,
      compareAtPaise: 349_900,
      status: "PUBLISHED",
      publishedAt: new Date(),
      accessTerms: ACCESS,
      updatePolicy: UPDATES,
      faqs: [{ question: "Is this a real course?", answer: "No — it is development seed data." }],
      modules: {
        create: [
          {
            title: "What is machine learning?",
            description: "Demo module description.",
            sortOrder: 1,
            lessons: {
              create: [
                { title: "Course overview", sortOrder: 1, isPreview: true, status: "PUBLISHED", durationSec: 240 },
                { title: "Supervised vs unsupervised", sortOrder: 2, status: "PUBLISHED", durationSec: 780 },
              ],
            },
          },
          {
            title: "Your first model",
            sortOrder: 2,
            lessons: {
              create: [
                { title: "Loading a dataset", sortOrder: 1, status: "PUBLISHED", durationSec: 660 },
                { title: "Training and evaluating", sortOrder: 2, status: "PUBLISHED", durationSec: 1320 },
                { title: "Unpublished lesson", sortOrder: 3, status: "DRAFT", durationSec: 600 },
              ],
            },
          },
        ],
      },
    },
  ];
}

async function main() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to seed a production database.");
  }

  const category = await db.category.upsert({
    where: { slug: "machine-learning" },
    update: {},
    create: { name: "Machine Learning", slug: "machine-learning", sortOrder: 1 },
  });

  for (const data of demoCourses(category.id)) {
    const existing = await db.course.findUnique({ where: { slug: data.slug } });
    if (existing) {
      console.log(`Seed: ${data.slug} already exists; skipped.`);
      continue;
    }
    const course = await db.course.create({ data });
    console.log(`Seed: created ${course.slug} as ${course.status}.`);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());

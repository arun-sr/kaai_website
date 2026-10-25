import type { Metadata } from "next";
import Link from "next/link";
import { CourseCard } from "@/components/CourseCard";
import { catalogHref, LEVEL_LABELS, LEVELS, parseCatalogParams, type CatalogParams } from "@/lib/catalog/params";
import { getCatalogCategories, listCourses } from "@/lib/catalog/queries";

export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  const params = parseCatalogParams(await searchParams);
  const filtered = Boolean(params.q || params.category || params.level || params.maxPricePaise !== undefined);
  return {
    title: "AI Courses",
    description:
      "Browse KAAI's self-paced video courses in Python, Data Science, Machine Learning and Generative AI. One-time payment, lifetime access.",
    alternates: { canonical: "/courses" },
    openGraph: { url: "/courses" },
    // Filtered and paged views point search engines back to the main catalog.
    robots: filtered || params.page > 1 ? { index: false, follow: true } : undefined,
  };
}

export default async function CoursesPage({ searchParams }: { searchParams: SearchParams }) {
  const params = parseCatalogParams(await searchParams);
  const [result, categories] = await Promise.all([listCourses(params), getCatalogCategories()]);
  const filtered = Boolean(params.q || params.category || params.level || params.maxPricePaise !== undefined);

  return (
    <>
      <div className="container page-head">
        <h1 className="gradient-text">Courses</h1>
        <p>Self-paced video courses. Pay once, keep access, and get future updates to the courses you own.</p>
      </div>

      <div className="container" style={{ paddingBottom: 64 }}>
        {categories.length > 0 && (
          <nav className="category-chips" aria-label="Categories">
            <Link className="chip" href={catalogHref({ ...params, category: undefined, page: 1 })} aria-current={!params.category ? "true" : undefined}>
              All
            </Link>
            {categories.map((c) => (
              <Link
                key={c.slug}
                className="chip"
                href={catalogHref({ ...params, category: c.slug, page: 1 })}
                aria-current={params.category === c.slug ? "true" : undefined}
              >
                {c.name}
              </Link>
            ))}
          </nav>
        )}

        <CatalogFilters params={params} categories={categories} />

        <div className="catalog-toolbar">
          <span role="status">
            {result.total === 0
              ? "No courses found"
              : `${result.total} course${result.total === 1 ? "" : "s"}${params.q ? ` matching “${params.q}”` : ""}`}
          </span>
          {filtered && <Link href="/courses">Clear filters</Link>}
        </div>

        {result.items.length > 0 ? (
          <div className="course-grid">
            {result.items.map((c, i) => (
              <CourseCard key={c.id} course={c} priority={i < 3} headingLevel={2} />
            ))}
          </div>
        ) : (
          <div className="empty-state">
            {filtered ? (
              <>
                <h2>No courses match those filters</h2>
                <p>Try a different search term or remove a filter.</p>
                <Link className="btn outline" href="/courses">
                  Show all courses
                </Link>
              </>
            ) : (
              <>
                <h2>New courses are on the way</h2>
                <p>KAAI is preparing its first self-paced courses. Contact us to hear when they launch.</p>
                <Link className="btn primary" href="/contact">
                  Contact us
                </Link>
              </>
            )}
          </div>
        )}

        <Pagination params={params} page={result.page} pageCount={result.pageCount} />
      </div>
    </>
  );
}

function CatalogFilters({ params, categories }: { params: CatalogParams; categories: { name: string; slug: string }[] }) {
  return (
    <form className="catalog-filters" action="/courses" method="get" role="search" aria-label="Filter courses">
      <div className="field search">
        <label htmlFor="q">Search</label>
        <input id="q" name="q" type="search" defaultValue={params.q} placeholder="e.g. Python, machine learning" maxLength={100} />
      </div>
      <div className="field">
        <label htmlFor="category">Category</label>
        <select id="category" name="category" defaultValue={params.category ?? ""}>
          <option value="">All</option>
          {categories.map((c) => (
            <option key={c.slug} value={c.slug}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="level">Level</label>
        <select id="level" name="level" defaultValue={params.level ?? ""}>
          <option value="">Any level</option>
          {LEVELS.map((l) => (
            <option key={l} value={l}>
              {LEVEL_LABELS[l]}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="maxPrice">Max price (₹)</label>
        <input
          id="maxPrice"
          name="maxPrice"
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          defaultValue={params.maxPricePaise !== undefined ? params.maxPricePaise / 100 : undefined}
        />
      </div>
      <div className="field">
        <label htmlFor="sort">Sort by</label>
        <select id="sort" name="sort" defaultValue={params.sort}>
          {params.q && <option value="relevance">Relevance</option>}
          <option value="newest">Newest</option>
          <option value="price_asc">Price: low to high</option>
          <option value="price_desc">Price: high to low</option>
        </select>
      </div>
      <button className="btn primary" type="submit" style={{ minHeight: 44 }}>
        Apply
      </button>
    </form>
  );
}

function Pagination({ params, page, pageCount }: { params: CatalogParams; page: number; pageCount: number }) {
  if (pageCount <= 1) return null;
  const pages = Array.from({ length: pageCount }, (_, i) => i + 1);
  return (
    <nav className="pagination" aria-label="Pagination">
      {page > 1 ? (
        <Link href={catalogHref(params, { page: page - 1 })} rel="prev">
          ← Prev
        </Link>
      ) : (
        <span className="disabled" aria-hidden="true">
          ← Prev
        </span>
      )}
      {pages.map((p) =>
        p === page ? (
          <span key={p} aria-current="page">
            {p}
          </span>
        ) : (
          <Link key={p} href={catalogHref(params, { page: p })} aria-label={`Page ${p}`}>
            {p}
          </Link>
        ),
      )}
      {page < pageCount ? (
        <Link href={catalogHref(params, { page: page + 1 })} rel="next">
          Next →
        </Link>
      ) : (
        <span className="disabled" aria-hidden="true">
          Next →
        </span>
      )}
    </nav>
  );
}

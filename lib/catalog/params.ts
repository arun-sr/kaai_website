import { z } from "zod";

export const SORTS = ["relevance", "newest", "price_asc", "price_desc"] as const;
export type CatalogSort = (typeof SORTS)[number];

export const LEVELS = ["BEGINNER", "INTERMEDIATE", "ADVANCED", "ALL_LEVELS"] as const;
export type CatalogLevel = (typeof LEVELS)[number];

export const LEVEL_LABELS: Record<CatalogLevel, string> = {
  BEGINNER: "Beginner",
  INTERMEDIATE: "Intermediate",
  ADVANCED: "Advanced",
  ALL_LEVELS: "All levels",
};

export const PAGE_SIZE = 12;

export interface CatalogParams {
  q?: string;
  category?: string;
  level?: CatalogLevel;
  /** Upper price bound in paise. */
  maxPricePaise?: number;
  sort: CatalogSort;
  page: number;
}

const first = (v: unknown) => (Array.isArray(v) ? v[0] : v);
const blankToUndefined = (v: unknown) => {
  const s = first(v);
  return typeof s === "string" && s.trim() !== "" ? s.trim() : undefined;
};

const schema = z.object({
  q: z.preprocess(blankToUndefined, z.string().max(100).optional()),
  category: z.preprocess(blankToUndefined, z.string().regex(/^[a-z0-9-]{1,80}$/).optional()),
  level: z.preprocess(blankToUndefined, z.enum(LEVELS).optional()),
  // Visitors enter rupees; stored in paise.
  maxPrice: z.preprocess(blankToUndefined, z.coerce.number().int().min(0).max(10_000_000).optional()),
  sort: z.preprocess(blankToUndefined, z.enum(SORTS).optional()),
  page: z.preprocess(blankToUndefined, z.coerce.number().int().min(1).max(1000).optional()),
});

/**
 * Parse untrusted URL search params. Invalid values are dropped rather than
 * failing the page, so a hand-edited URL still shows a sensible catalog.
 */
export function parseCatalogParams(raw: Record<string, string | string[] | undefined>): CatalogParams {
  const out: CatalogParams = { sort: "relevance", page: 1 };
  for (const key of Object.keys(schema.shape) as (keyof typeof schema.shape)[]) {
    const r = schema.shape[key].safeParse(raw[key]);
    if (!r.success || r.data === undefined) continue;
    if (key === "maxPrice") out.maxPricePaise = (r.data as number) * 100;
    else (out as unknown as Record<string, unknown>)[key] = r.data;
  }
  // Relevance only means something with a search term.
  if (out.sort === "relevance" && !out.q) out.sort = "newest";
  return out;
}

/** Build a catalog URL from params, omitting defaults. */
export function catalogHref(params: Partial<CatalogParams>, overrides: Partial<CatalogParams> = {}): string {
  const p = { ...params, ...overrides };
  const qs = new URLSearchParams();
  if (p.q) qs.set("q", p.q);
  if (p.category) qs.set("category", p.category);
  if (p.level) qs.set("level", p.level);
  if (p.maxPricePaise !== undefined) qs.set("maxPrice", String(Math.floor(p.maxPricePaise / 100)));
  if (p.sort && p.sort !== "relevance" && p.sort !== "newest") qs.set("sort", p.sort);
  if (p.page && p.page > 1) qs.set("page", String(p.page));
  const s = qs.toString();
  return s ? `/courses?${s}` : "/courses";
}

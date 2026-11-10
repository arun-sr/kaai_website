import Image from "next/image";

/** Site paths and the one CDN host next/image is allowed to optimise (next.config.ts images). */
const CDN_HOST = process.env.IMAGE_CDN_HOST ?? "";
function optimisable(src: string): boolean {
  if (src.startsWith("/") && !src.startsWith("//")) return true;
  if (!CDN_HOST) return false;
  try {
    const u = new URL(src);
    return u.protocol === "https:" && u.hostname === CDN_HOST;
  } catch {
    return false;
  }
}

interface Props {
  src: string | null;
  title: string;
  /** Pass true for the first visible image on a page. */
  priority?: boolean;
  sizes?: string;
}

export function CourseThumb({ src, title, priority, sizes = "(max-width: 768px) 100vw, 380px" }: Props) {
  if (!src) {
    // Branded placeholder until an admin uploads a thumbnail. Decorative: the title is shown next to it.
    return (
      <div className="course-thumb placeholder" aria-hidden="true">
        {title}
      </div>
    );
  }
  if (optimisable(src)) {
    return (
      <Image
        src={src}
        alt={`${title} — course thumbnail`}
        width={640}
        height={360}
        sizes={sizes}
        className="course-thumb"
        priority={priority}
      />
    );
  }
  // Unknown host: render as-is rather than failing the page.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={`${title} — course thumbnail`} className="course-thumb" loading={priority ? "eager" : "lazy"} />;
}

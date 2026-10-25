import { discountPercent } from "@/lib/format";
import { formatInr } from "@/lib/money";

export function Price({ pricePaise, compareAtPaise }: { pricePaise: number; compareAtPaise: number | null }) {
  const off = discountPercent(pricePaise, compareAtPaise);
  return (
    <span className="price">
      <span className="price-now">{pricePaise === 0 ? "Free" : formatInr(pricePaise)}</span>
      {off !== null && compareAtPaise && (
        <>
          <span className="price-was">
            <span className="sr-only">Regular price </span>
            {formatInr(compareAtPaise)}
          </span>
          <span className="badge green">{off}% off</span>
        </>
      )}
    </span>
  );
}

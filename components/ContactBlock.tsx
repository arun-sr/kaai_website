import Image from "next/image";
import { site, telHref } from "@/lib/site";

/** Contact details and WhatsApp QR, ported from the legacy #contact section. */
export function ContactBlock({ headingLevel = 2 }: { headingLevel?: 2 | 3 }) {
  const Heading = `h${headingLevel}` as const;
  return (
    <div className="contact-inner">
      <div>
        <Heading className="gradient-text" style={{ fontSize: 30, marginBottom: 24 }}>
          Get in touch
        </Heading>
        <ul className="contact-list">
          <li>
            <strong>Address</strong>
            <span>{site.address.display}</span>
          </li>
          <li>
            <strong>Phone</strong>
            <span>
              {site.phones.map((p, i) => (
                <span key={p}>
                  {i > 0 && ", "}
                  <a href={telHref(p)}>{p}</a>
                </span>
              ))}
            </span>
          </li>
          <li>
            <strong>Email</strong>
            <a href={`mailto:${site.email}`}>{site.email}</a>
          </li>
          {site.social.map((s) => (
            <li key={s.url}>
              <strong>{s.label}</strong>
              <a href={s.url} target="_blank" rel="noopener noreferrer">
                {s.handle}
              </a>
            </li>
          ))}
        </ul>
      </div>
      <div className="contact-right">
        <div className="qr-block">
          <Image src={site.whatsapp.qr} alt="QR code to join the KAAI WhatsApp community" width={200} height={200} />
          <small>Scan to connect on WhatsApp</small>
        </div>
        <div className="stack">
          <a className="btn primary large" href={`mailto:${site.email}`}>
            Email us
          </a>
          <a className="btn outline large" href={site.whatsapp.url} target="_blank" rel="noopener noreferrer">
            WhatsApp chat
          </a>
        </div>
      </div>
    </div>
  );
}

import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/PrintButton";
import { getCurrentUser } from "@/lib/auth/session";
import { db } from "@/lib/db";
import { getCertificate } from "@/lib/learning/certificates";
import { absoluteUrl, site } from "@/lib/site";

/**
 * A certificate of completion and its public verification page. The URL holds the
 * certificate's random id, so certificates can't be listed by guessing numbers.
 * Outside the (site) group: no site header or footer, so it prints as a single page.
 */

type Params = Promise<{ id: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { id } = await params;
  const cert = await getCertificate(id);
  return {
    title: cert ? `Certificate: ${cert.courseTitle}` : "Certificate not found",
    // Shared by students on purpose, but not something search engines should list.
    robots: { index: false, follow: false },
  };
}

const formatDate = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });

export default async function CertificatePage({ params }: { params: Params }) {
  const { id } = await params;
  const cert = await getCertificate(id);
  if (!cert) notFound();

  const viewer = await getCurrentUser();
  const isRecipient = viewer ? Boolean(await db.certificate.count({ where: { id: cert.id, userId: viewer.id } })) : false;
  const verifyUrl = absoluteUrl(`/certificates/${cert.id}`);

  return (
    <main className="certificate-page">
      <div className="certificate-toolbar no-print">
        <Link href={isRecipient ? "/dashboard" : "/"}>← {isRecipient ? "My Learning" : site.shortName}</Link>
        {cert.revokedAt ? null : <PrintButton />}
      </div>

      {cert.revokedAt ? (
        <section className="certificate certificate-revoked" aria-labelledby="cert-h">
          <h1 id="cert-h">This certificate is no longer valid</h1>
          <p>
            Certificate {cert.serial} was revoked on {formatDate(cert.revokedAt)}. If you think this is a mistake, contact{" "}
            <a href={`mailto:${site.email}`}>{site.email}</a>.
          </p>
        </section>
      ) : (
        <section className="certificate" aria-labelledby="cert-h">
          <div className="certificate-border">
            <Image src="/assets/kaai_logo.png" alt={`${site.shortName} logo`} width={96} height={96} className="certificate-logo" priority />
            <p className="certificate-org">{site.name}</p>
            <h1 id="cert-h" className="certificate-title">
              Certificate of Completion
            </h1>
            <p className="certificate-lead">This is to certify that</p>
            <p className="certificate-name">{cert.recipientName}</p>
            <p className="certificate-lead">has successfully completed the online course</p>
            <p className="certificate-course">{cert.courseTitle}</p>
            <div className="certificate-meta">
              <div>
                <span className="certificate-meta-value">{formatDate(cert.issuedAt)}</span>
                <span className="certificate-meta-label">Date of completion</span>
              </div>
              <div>
                <span className="certificate-meta-value">{cert.serial}</span>
                <span className="certificate-meta-label">Certificate number</span>
              </div>
            </div>
            <p className="certificate-verify">
              Verify at <span>{verifyUrl}</span>
            </p>
          </div>
        </section>
      )}

      {!cert.revokedAt && (
        <p className="certificate-note no-print">
          {isRecipient
            ? "Share this page's link with employers or on LinkedIn: anyone with the link can check that the certificate is genuine. To keep a copy, choose “Print or save as PDF” and pick “Save as PDF”."
            : `This certificate was issued by ${site.name} and is valid.`}
          {cert.course.status === "PUBLISHED" && (
            <>
              {" "}
              <Link href={`/courses/${cert.course.slug}`}>About this course</Link>
            </>
          )}
        </p>
      )}
    </main>
  );
}

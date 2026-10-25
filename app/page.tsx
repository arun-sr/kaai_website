import Image from "next/image";

// Development shell only. The live homepage is still served from legacy/ until the Phase 3 port.
export const metadata = { robots: { index: false, follow: false } };

export default function Home() {
  return (
    <main className="container" style={{ paddingTop: 64, paddingBottom: 64 }}>
      <Image src="/assets/logo.svg" alt="KAAI logo" width={96} height={96} priority />
      <h1 style={{ marginTop: 24 }}>Kerala Academy for Artificial Intelligence</h1>
      <p style={{ color: "var(--text-muted)", marginTop: 8 }}>
        Course platform — development build. See <code>docs/Architecture_Audit_and_Build_Plan.md</code>.
      </p>
    </main>
  );
}

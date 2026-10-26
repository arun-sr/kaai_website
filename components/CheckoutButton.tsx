"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { startCheckoutAction, verifyPaymentAction } from "@/lib/orders/actions";

interface RazorpaySuccess {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

interface RazorpayInstance {
  open(): void;
  on(event: "payment.failed", cb: (r: { error?: { description?: string } }) => void): void;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
  }
}

const SCRIPT_SRC = "https://checkout.razorpay.com/v1/checkout.js";

function loadCheckoutScript(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${SCRIPT_SRC}"]`);
    const script = existing ?? document.createElement("script");
    script.addEventListener("load", () => resolve(), { once: true });
    script.addEventListener("error", () => reject(new Error("checkout script failed to load")), { once: true });
    if (!existing) {
      script.src = SCRIPT_SRC;
      script.async = true;
      document.body.appendChild(script);
    }
  });
}

type State =
  | { step: "idle" }
  | { step: "starting" }
  | { step: "open" }
  | { step: "verifying" }
  | { step: "cancelled" }
  | { step: "error"; message: string };

export function CheckoutButton({ courseSlug, label }: { courseSlug: string; label: string }) {
  const router = useRouter();
  const [state, setState] = useState<State>({ step: "idle" });
  const busy = state.step === "starting" || state.step === "open" || state.step === "verifying";

  async function pay() {
    setState({ step: "starting" });
    const res = await startCheckoutAction(courseSlug).catch(() => null);
    if (!res) return setState({ step: "error", message: "We couldn't start the payment. Please try again." });
    if (res.kind === "error") return setState({ step: "error", message: res.message });
    if (res.kind === "enrolled") return router.push(`/orders/${res.publicRef}`);

    try {
      await loadCheckoutScript();
    } catch {
      return setState({ step: "error", message: "The payment window couldn't load. Check your connection and try again." });
    }
    const Razorpay = window.Razorpay!;
    const rzp = new Razorpay({
      key: res.keyId,
      order_id: res.gatewayOrderId,
      amount: res.amountPaise,
      currency: res.currency,
      name: "Kerala Academy for AI",
      description: res.courseTitle,
      prefill: res.prefill,
      notes: { order_ref: res.publicRef },
      theme: { color: "#0d4573" },
      retry: { enabled: true },
      modal: { confirm_close: true, ondismiss: () => setState({ step: "cancelled" }) },
      handler: async (response: RazorpaySuccess) => {
        setState({ step: "verifying" });
        const verified = await verifyPaymentAction(response).catch(() => null);
        if (verified && !verified.ok) return setState({ step: "error", message: verified.message });
        // Paid or still confirming: the order page shows the live status either way.
        router.push(`/orders/${verified?.publicRef ?? res.publicRef}`);
      },
    });
    rzp.on("payment.failed", (r) => {
      // Checkout lets the student retry inside the window; we only show the reason.
      setState({ step: "error", message: r.error?.description ?? "The payment didn't go through. You can try again." });
    });
    setState({ step: "open" });
    rzp.open();
  }

  return (
    <div className="stack">
      <button className="btn primary large block" type="button" onClick={pay} disabled={busy} aria-disabled={busy}>
        {state.step === "starting" ? "Preparing secure payment…" : state.step === "verifying" ? "Confirming payment…" : label}
      </button>
      <div aria-live="polite">
        {state.step === "cancelled" && <p className="form-message">Payment window closed. You haven&apos;t been charged. You can try again whenever you&apos;re ready.</p>}
        {state.step === "error" && (
          <p className="form-message error" role="alert">
            {state.message}
          </p>
        )}
      </div>
    </div>
  );
}

"use client";

import { useActionState } from "react";
import { requestRefundAction, type RefundRequestState } from "@/lib/orders/actions";

const idle: RefundRequestState = { status: "idle" };

export function RefundRequestForm({ orderRef }: { orderRef: string }) {
  const [state, action, pending] = useActionState(requestRefundAction, idle);
  if (state.status === "done" && state.ok) {
    return (
      <p className="form-message success" role="status">
        {state.message}
      </p>
    );
  }
  return (
    <form action={action} className="auth-form" noValidate>
      <input type="hidden" name="orderRef" value={orderRef} />
      <div className="field">
        <label htmlFor="refund-reason">Reason (optional)</label>
        <textarea id="refund-reason" name="reason" rows={3} maxLength={1000} placeholder="Tell us what went wrong, so we can help or improve the course." />
      </div>
      {state.status === "done" && !state.ok && (
        <p className="form-message error" role="alert">
          {state.message}
        </p>
      )}
      <button className="btn outline" type="submit" disabled={pending}>
        {pending ? "Sending…" : "Request a refund"}
      </button>
    </form>
  );
}

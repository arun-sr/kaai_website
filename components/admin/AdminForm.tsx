"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import type { AdminFormState } from "@/lib/admin/result";

type Action = (state: AdminFormState, form: FormData) => Promise<AdminFormState>;

const idle: AdminFormState = { status: "idle" };

function Submit({ label, variant, confirm }: { label: string; variant: "primary" | "outline" | "danger"; confirm?: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      className={`btn ${variant === "danger" ? "danger" : variant} small`}
      disabled={pending}
      onClick={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
    >
      {pending ? "Saving…" : label}
    </button>
  );
}

interface Props {
  action: Action;
  submitLabel: string;
  children?: React.ReactNode;
  /** Hidden identifiers sent with the form. */
  hidden?: Record<string, string>;
  variant?: "primary" | "outline" | "danger";
  /** Ask before submitting (for irreversible or access-changing actions). */
  confirm?: string;
  /** Warn before leaving the page with unsaved edits. */
  guardUnsaved?: boolean;
  inline?: boolean;
  encType?: "multipart/form-data";
}

/**
 * Admin form: posts to a server action, shows the result and any field errors,
 * and warns before navigating away from unsaved changes (PRD §9).
 */
export function AdminForm({ action, submitLabel, children, hidden, variant = "primary", confirm, guardUnsaved = false, inline = false, encType }: Props) {
  const [state, formAction] = useActionState(action, idle);
  // The result that was showing when the user last edited. A successful save
  // produces a new result, which clears "unsaved"; a failed save keeps it.
  const [editedAt, setEditedAt] = useState<AdminFormState | null>(null);
  const dirty = editedAt !== null && (editedAt === state || !(state.status === "done" && state.ok));
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!guardUnsaved || !dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, guardUnsaved]);

  const errors = state.status === "done" && !state.ok ? state.fieldErrors : undefined;

  return (
    <form
      ref={formRef}
      action={formAction}
      className={inline ? "admin-form inline" : "admin-form"}
      onChange={() => guardUnsaved && setEditedAt(state)}
      encType={encType}
      noValidate
    >
      {hidden && Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {children}
      {errors && Object.keys(errors).length > 0 && (
        <ul className="form-message error admin-errors" role="alert">
          {Object.entries(errors).map(([field, msg]) => (
            <li key={field}>
              <strong>{field}:</strong> {msg}
            </li>
          ))}
        </ul>
      )}
      <div className="admin-form-actions">
        <Submit label={submitLabel} variant={variant} confirm={confirm} />
        {guardUnsaved && dirty && <span className="unsaved">Unsaved changes</span>}
        {state.status === "done" && state.message && (
          <span className={state.ok ? "admin-ok" : "admin-fail"} role={state.ok ? "status" : "alert"}>
            {state.message}
          </span>
        )}
      </div>
    </form>
  );
}

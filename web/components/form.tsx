"use client";
import { useRouter } from "next/navigation";
import { type ReactNode, useActionState, useEffect, useId, useRef } from "react";
import type { FormState } from "@/lib/form";
import { CopyButton } from "./copy";

type Action = (state: FormState, form: FormData) => Promise<FormState>;

export function Notice({ state }: { state: FormState }) {
  if (!state?.error && !state?.ok) return null;
  if (state.ok?.startsWith("http")) {
    return (
      <span role="status" className="flex min-w-0 basis-full items-center gap-2">
        <input readOnly aria-label="The link" className="input font-mono text-sm" value={state.ok} onFocus={(e) => e.currentTarget.select()} />
        <CopyButton text={state.ok} />
      </span>
    );
  }
  return (
    <p role={state.error ? "alert" : "status"} className={`text-sm break-words ${state.error ? "text-stop" : "text-clear"}`}>
      {state.error ?? state.ok}
    </p>
  );
}

/** A form that shows what its action answered, and clears itself after a success when asked to. */
export function ActionForm({ action, children, submit, reset, className = "space-y-4", quiet }: {
  action: Action;
  children?: ReactNode;
  submit: string;
  reset?: boolean;
  className?: string;
  quiet?: boolean;
}) {
  const [state, run, busy] = useActionState(action, null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (reset && state?.ok) form.current?.reset();
  }, [state, reset]);
  return (
    <form
      ref={form}
      className={className}
      action={run}
      // React clears a form after its action runs. Keep what was typed unless it worked.
      onReset={(e) => {
        if (!(reset && state?.ok)) e.preventDefault();
      }}
    >
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <button className={`btn ${quiet ? "" : "btn-main"}`} disabled={busy}>{busy ? "One moment" : submit}</button>
        <Notice state={state} />
      </div>
    </form>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      {children(id)}
      {hint && <p className="hint mt-1">{hint}</p>}
    </div>
  );
}

export function TextField({ label, hint, name, ...rest }: { label: string; hint?: string; name: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return <Field label={label} hint={hint}>{(id) => <input id={id} name={name} className="input" {...rest} />}</Field>;
}

export function SelectField({ label, hint, name, options, ...rest }: {
  label: string; hint?: string; name: string; options: Record<string, string>;
} & React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <Field label={label} hint={hint}>
      {(id) => (
        <select id={id} name={name} className="input" {...rest}>
          {Object.entries(options).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
        </select>
      )}
    </Field>
  );
}

/** Asks the server again every few seconds while something is still running. */
export function Refresh({ seconds = 2 }: { seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => document.visibilityState === "visible" && router.refresh(), seconds * 1000);
    return () => clearInterval(timer);
  }, [router, seconds]);
  return null;
}

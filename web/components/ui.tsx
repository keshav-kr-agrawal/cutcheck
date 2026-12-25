import type { ReactNode } from "react";

export function Logo() {
  return (
    <span className="flex items-center gap-2 text-[1.0625rem] font-bold tracking-tight">
      <svg viewBox="0 0 32 32" className="size-6" aria-hidden="true">
        <rect width="32" height="32" rx="7" fill="#101614" />
        <path d="M6 11h20M6 21h20" stroke="#34413d" strokeWidth="4" strokeLinecap="round" />
        <path d="M6 11h7" stroke="#e5533a" strokeWidth="4" strokeLinecap="round" />
        <path d="M6 21h13" stroke="#57c78d" strokeWidth="4" strokeLinecap="round" />
      </svg>
      Cutcheck
    </span>
  );
}

const DOT = { blocker: "border-stop", fix: "border-look-bright", note: "border-[#7f908a]" } as const;
const FILL = { blocker: "bg-stop", fix: "bg-look-bright", note: "bg-[#7f908a]" } as const;

/** Filled when it was measured, hollow when it is a judgment. The same mark is used on the timeline. */
export function Mark({ severity, measured, className = "" }: { severity: string; measured: boolean; className?: string }) {
  const s = severity as keyof typeof DOT;
  return (
    <span
      aria-hidden="true"
      className={`inline-block size-3 shrink-0 rounded-full border-[2.5px] ${DOT[s]} ${measured ? FILL[s] : "bg-transparent"} ${className}`}
    />
  );
}

const TONES = {
  stop: "bg-stop-wash text-stop",
  look: "bg-look-wash text-look",
  clear: "bg-clear-wash text-clear",
  plain: "bg-[#e9eeec] text-soft",
} as const;
export type Tone = keyof typeof TONES;

export function Tag({ tone = "plain", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-block rounded px-1.5 py-0.5 text-[0.8125rem] leading-5 font-medium whitespace-nowrap ${TONES[tone]}`}>{children}</span>;
}

export function Page({ title, lead, actions, children }: { title: ReactNode; lead?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <main className="mx-auto w-full max-w-6xl px-5 pt-8 pb-20">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1>{title}</h1>
          {lead && <div className="mt-1.5 max-w-2xl text-soft">{lead}</div>}
        </div>
        {actions && <div className="flex gap-2">{actions}</div>}
      </header>
      {children}
    </main>
  );
}

export function Section({ title, lead, children }: { title: ReactNode; lead?: ReactNode; children: ReactNode }) {
  return (
    <section className="mb-10">
      <h2>{title}</h2>
      {lead && <p className="hint mt-0.5 max-w-2xl">{lead}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="panel px-5 py-8 text-soft">{children}</div>;
}

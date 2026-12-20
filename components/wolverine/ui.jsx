// Shared, server-safe presentation primitives for Wolverine AI.
export function PageHeader({ title, subtitle, children, eyebrow = "FINANCIAL WORKSPACE" }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-5">
      <div>
        <p className="mb-2 text-[10px] font-semibold tracking-[0.2em] text-amber-400">{eyebrow}</p>
        <h1 className="text-3xl font-semibold tracking-[-0.04em] text-white sm:text-[34px]">{title}</h1>
        {subtitle && <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">{subtitle}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

export function Section({ title, aside, children, className = "" }) {
  return (
    <section className={`rounded-2xl border border-white/[0.075] bg-[#111925] p-5 shadow-[0_12px_40px_rgba(0,0,0,0.12)] sm:p-6 ${className}`}>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-semibold tracking-tight text-slate-100">{title}</h2>
        {aside && <div className="text-xs text-slate-500">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

export function Figure({ label, value, tone = "", note }) {
  return (
    <div className="min-w-0 rounded-2xl border border-white/[0.075] bg-[#111925] p-4 sm:p-5">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className={`mt-2 truncate text-xl font-semibold tracking-tight tabular-nums sm:text-2xl ${tone || "text-white"}`}>{value}</div>
      {note && <div className="mt-1 text-[11px] leading-4 text-slate-500">{note}</div>}
    </div>
  );
}

const PILL = {
  OK: "border-emerald-400/20 bg-emerald-400/10 text-emerald-300", SUCCEEDED: "border-emerald-400/20 bg-emerald-400/10 text-emerald-300", RESOLVED: "border-emerald-400/20 bg-emerald-400/10 text-emerald-300", EXECUTED: "border-emerald-400/20 bg-emerald-400/10 text-emerald-300", APPROVED: "border-emerald-400/20 bg-emerald-400/10 text-emerald-300",
  WARNING: "border-amber-400/20 bg-amber-400/10 text-amber-300", SETUP: "border-amber-400/20 bg-amber-400/10 text-amber-300", AWAITING_APPROVAL: "border-amber-400/20 bg-amber-400/10 text-amber-300", PENDING: "border-amber-400/20 bg-amber-400/10 text-amber-300", ACKNOWLEDGED: "border-amber-400/20 bg-amber-400/10 text-amber-300", RUNNING: "border-amber-400/20 bg-amber-400/10 text-amber-300",
  OVER: "border-rose-400/20 bg-rose-400/10 text-rose-300", CRITICAL: "border-rose-400/20 bg-rose-400/10 text-rose-300", FAILED: "border-rose-400/20 bg-rose-400/10 text-rose-300", REJECTED: "border-rose-400/20 bg-rose-400/10 text-rose-300", OPEN: "border-rose-400/20 bg-rose-400/10 text-rose-300",
};
export function Pill({ children }) {
  return <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide ${PILL[children] ?? "border-white/10 bg-white/[0.04] text-slate-400"}`}>{String(children).replace(/_/g, " ")}</span>;
}

export function Empty({ children, action }) {
  return (
    <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.015] px-4 py-7 text-sm leading-6 text-slate-400">
      {children}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export const tableCls = "w-full text-sm tabular-nums";
export const thCls = "border-b border-white/[0.07] py-3 pr-4 text-left text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500";
export const tdCls = "border-b border-white/[0.045] py-3 pr-4 align-middle text-slate-300";
export const btnGold = "inline-flex items-center justify-center rounded-xl bg-amber-400 px-4 py-2.5 text-xs font-semibold text-[#17130B] transition hover:bg-amber-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 disabled:cursor-not-allowed disabled:opacity-50";
export const btnGhost = "inline-flex items-center justify-center rounded-xl border border-white/10 bg-white/[0.025] px-4 py-2.5 text-xs font-medium text-slate-300 transition hover:border-amber-400/40 hover:bg-amber-400/[0.06] hover:text-amber-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 disabled:opacity-50";

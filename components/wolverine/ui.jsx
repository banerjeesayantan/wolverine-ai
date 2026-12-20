// Small presentational helpers for the Wolverine pages (server-safe: no hooks).
export function PageHeader({ title, subtitle, children }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-ink-600 pb-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#EDEFF3]">{title}</h1>
        {subtitle && <p className="mt-1 max-w-2xl text-sm text-[#8A96A8]">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

export function Section({ title, aside, children, className = "" }) {
  return (
    <section className={`border-t border-ink-600 pt-5 ${className}`}>
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h2 className="text-[15px] font-semibold text-[#EDEFF3]">{title}</h2>
        {aside && <div className="text-xs text-[#8A96A8]">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

export function Figure({ label, value, tone = "", note }) {
  return (
    <div className="min-w-[8rem]">
      <div className="text-xs text-[#8A96A8]">{label}</div>
      <div className={`mt-1 text-xl font-semibold tabular-nums ${tone || "text-[#EDEFF3]"}`}>{value}</div>
      {note && <div className="mt-0.5 text-xs text-[#8A96A8]">{note}</div>}
    </div>
  );
}

const PILL = {
  OK: "border-gain/40 text-gain", SUCCEEDED: "border-gain/40 text-gain", RESOLVED: "border-gain/40 text-gain", EXECUTED: "border-gain/40 text-gain", APPROVED: "border-gain/40 text-gain",
  WARNING: "border-gold/50 text-gold", SETUP: "border-gold/50 text-gold", AWAITING_APPROVAL: "border-gold/50 text-gold", PENDING: "border-gold/50 text-gold", ACKNOWLEDGED: "border-gold/50 text-gold", RUNNING: "border-gold/50 text-gold",
  OVER: "border-loss/50 text-loss", CRITICAL: "border-loss/50 text-loss", FAILED: "border-loss/50 text-loss", REJECTED: "border-loss/50 text-loss", OPEN: "border-loss/50 text-loss",
};
export function Pill({ children }) {
  return <span className={`inline-block rounded-sm border px-1.5 py-0.5 text-xs ${PILL[children] ?? "border-ink-500 text-[#8A96A8]"}`}>{String(children).replace(/_/g, " ").toLowerCase()}</span>;
}

export function Empty({ children, action }) {
  return (
    <div className="rounded border border-dashed border-ink-500 px-4 py-6 text-sm text-[#8A96A8]">
      {children}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export const tableCls = "w-full text-sm tabular-nums";
export const thCls = "py-2 pr-4 text-left text-xs font-medium text-[#8A96A8]";
export const tdCls = "border-t border-ink-700 py-2 pr-4 align-top text-[#D5DAE3]";
export const btnGold = "inline-flex items-center justify-center rounded bg-gold px-3.5 py-2 text-sm font-medium text-ink-950 hover:bg-gold-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:opacity-50";
export const btnGhost = "inline-flex items-center justify-center rounded border border-ink-500 px-3 py-1.5 text-sm text-[#D5DAE3] hover:border-gold hover:text-gold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:opacity-50";

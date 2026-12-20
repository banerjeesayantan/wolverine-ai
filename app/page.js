import Link from "next/link";

const capabilities = [
  {
    title: "A ledger you control",
    description: "Track accounts, balances, transactions, recurring activity and budgets in one private workspace.",
  },
  {
    title: "Reporting across currencies",
    description: "Keep each account in its native currency while viewing portfolio and activity summaries in your reporting currency.",
  },
  {
    title: "Evidence-first intelligence",
    description: "Deterministic calculations power cash-flow summaries, category analysis, forecasts and unusual-spending detection.",
  },
  {
    title: "AI that explains, not decides",
    description: "Gemini or Claude can explain verified financial evidence. Unsupported figures are rejected in favour of a deterministic fallback.",
  },
  {
    title: "Approval-gated agents",
    description: "Agents can prepare budget changes and reports, but consequential actions wait for your explicit approval.",
  },
  {
    title: "Risk and audit history",
    description: "Review alerts and an append-only record of transaction changes, with account ownership enforced server-side.",
  },
];

const steps = [
  { number: "01", title: "Record", description: "Add accounts and transactions. Your ledger remains the source of truth." },
  { number: "02", title: "Understand", description: "Review deterministic summaries, forecasts and reference-rate currency analysis." },
  { number: "03", title: "Decide", description: "Use AI explanations and agent recommendations, then approve any consequential action yourself." },
];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-ink-950 text-[#EDEFF3]">
      <section className="relative overflow-hidden border-b border-ink-700">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(217,164,65,0.12),transparent_55%)]" />
        <div className="relative mx-auto max-w-6xl px-6 pb-24 pt-36 md:pb-32 md:pt-44">
          <p className="text-xs font-semibold uppercase tracking-[0.24em] text-gold">
            Financial intelligence · Human control
          </p>
          <h1 className="mt-6 max-w-4xl text-4xl font-semibold leading-[1.08] tracking-tight md:text-6xl lg:text-7xl">
            Understand your money.
            <span className="block text-gold">Keep every decision yours.</span>
          </h1>
          <p className="mt-7 max-w-2xl text-base leading-7 text-[#A9B3C2] md:text-lg">
            Wolverine AI brings your personal-finance ledger, evidence-first analytics,
            multi-currency reporting and approval-gated AI agents into one controlled workspace.
          </p>
          <div className="mt-9 flex flex-wrap gap-3">
            <Link
              href="/sign-in"
              className="inline-flex items-center justify-center rounded bg-gold px-5 py-3 text-sm font-semibold text-ink-950 transition hover:bg-gold-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
            >
              Sign in to your workspace
            </Link>
            <Link
              href="/command-center"
              className="inline-flex items-center justify-center rounded border border-ink-500 px-5 py-3 text-sm font-medium text-[#EDEFF3] transition hover:border-gold hover:text-gold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
            >
              Explore the Command Center
            </Link>
          </div>
          <p className="mt-6 max-w-xl text-xs leading-5 text-[#7F8A9B]">
            No bank connection or money movement. Reference FX rates are informational;
            ledger amounts stay in their account currencies.
          </p>
        </div>
      </section>

      <section id="capabilities" className="mx-auto max-w-6xl px-6 py-20 md:py-24">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold">The platform</p>
          <h2 className="mt-4 text-2xl font-semibold tracking-tight md:text-3xl">
            Financial clarity, with guardrails built in.
          </h2>
          <p className="mt-3 text-sm leading-6 text-[#8A96A8]">
            Calculations stay in deterministic services. AI adds explanations around verified
            evidence; it does not get authority over your financial records.
          </p>
        </div>
        <div className="mt-10 grid gap-px overflow-hidden rounded-lg border border-ink-700 bg-ink-700 md:grid-cols-2 lg:grid-cols-3">
          {capabilities.map((item, index) => (
            <article key={item.title} className="min-h-44 bg-ink-900 p-6 md:p-7">
              <p className="text-xs font-semibold tabular-nums text-gold">0{index + 1}</p>
              <h3 className="mt-5 text-base font-semibold text-[#EDEFF3]">{item.title}</h3>
              <p className="mt-2 text-sm leading-6 text-[#8A96A8]">{item.description}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="border-y border-ink-700 bg-ink-900/60">
        <div className="mx-auto max-w-6xl px-6 py-20 md:py-24">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold">How it works</p>
          <div className="mt-8 grid gap-10 md:grid-cols-3 md:gap-8">
            {steps.map((step) => (
              <article key={step.number}>
                <p className="text-sm font-semibold tabular-nums text-gold">{step.number}</p>
                <h3 className="mt-3 text-xl font-semibold">{step.title}</h3>
                <p className="mt-2 max-w-sm text-sm leading-6 text-[#8A96A8]">{step.description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-6 py-20 md:py-24">
        <div className="flex flex-col items-start justify-between gap-8 rounded-lg border border-ink-600 bg-ink-900 p-7 md:flex-row md:items-center md:p-10">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold">Wolverine AI</p>
            <h2 className="mt-3 text-2xl font-semibold tracking-tight md:text-3xl">
              Your finances. Your evidence. Your call.
            </h2>
            <p className="mt-3 text-sm leading-6 text-[#8A96A8]">
              Start with your ledger, then bring in intelligence and automation when you need it.
            </p>
          </div>
          <Link
            href="/sign-in"
            className="inline-flex shrink-0 items-center justify-center rounded bg-gold px-5 py-3 text-sm font-semibold text-ink-950 transition hover:bg-gold-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
          >
            Enter Wolverine AI
          </Link>
        </div>
      </section>
    </div>
  );
}

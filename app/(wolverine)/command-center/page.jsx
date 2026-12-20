import Link from "next/link";
import { getCommandCenterData } from "@/actions/intelligence";
import CashFlowChart from "@/components/wolverine/cash-flow-chart";
import { RunAgentButton } from "@/components/wolverine/actions";
import { PageHeader, Section, Figure, Pill, Empty, tableCls, thCls, tdCls } from "@/components/wolverine/ui";
import { money, signClass, pct, day } from "@/components/wolverine/format";

export const metadata = { title: "Command Center · Wolverine AI" };

export default async function CommandCenterPage() {
  const d = await getCommandCenterData();
  const cur = d.baseCurrency;
  const hasData = d.fxMissingCount > 0 || d.series.some((s) => s.income !== "0.00" || s.expense !== "0.00");
  const n = d.insight?.narrative;

  return (
    <>
      <PageHeader title="Company overview" subtitle={`Budget performance and financial activity for ${d.month}. A live view of your recorded ledger data.`} eyebrow="CORPORATE FINANCE">
        <RunAgentButton agent="financial_analyst" label="Generate AI briefing" />
      </PageHeader>

      <p className="mb-4 text-xs text-[#8A96A8]">
        Cross-currency analytics use the latest stored reference rates, not historical transaction-date rates. Ledger amounts remain in each account’s native currency.
      </p>

      {d.fxMissingCount > 0 && (
        <div role="alert" className="mb-6 rounded border border-gold/50 px-4 py-3 text-sm text-gold">
          {d.fxMissingCount} transaction(s) were excluded from cross-currency analytics because no fresh reference rate is stored. Refresh reference rates on the FX page; the ledger amounts remain unchanged.
        </div>
      )}

      {!hasData ? (
        <Empty action={<Link href="/transaction/create" className="text-gold hover:underline">Add your first transaction</Link>}>
          No transactions recorded in the last six months, so there is nothing to analyse yet.
        </Empty>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <div className="rounded-2xl border border-amber-400/20 bg-gradient-to-br from-amber-400/[0.12] to-[#111925] p-4 sm:p-5">
              <div className="text-xs font-medium text-amber-200/70">Net position · this month</div>
              <div className={`mt-2 truncate text-2xl font-semibold tracking-tight tabular-nums ${signClass(d.summary.net)}`}>{money(d.summary.net, cur)}</div>
              <div className="mt-1 text-[11px] text-slate-500">Income less recorded expenses</div>
            </div>
            <Figure label="Income received" value={money(d.summary.income, cur)} />
            <Figure label="Spend to date" value={money(d.summary.expense, cur)} />
            <Figure label="Savings rate" value={pct(d.summary.savingsRate)} />
            <Figure label={`Cash across accounts (${cur})`} value={money(d.portfolio.total, cur)} note={d.portfolio.missing.length ? `${d.portfolio.missing.length} currency without a rate is excluded` : undefined} />
          </div>

          <Section title="Cash flow trend" className="mt-8">
            <CashFlowChart series={d.series} currency={cur} />
          </Section>

          <div className="mt-8 grid gap-8 lg:grid-cols-2">
            <Section title="Spend by category" aside={d.month}>
              {d.summary.byCategory.length === 0 ? <Empty>No expenses recorded this month.</Empty> : (
                <ul className="space-y-3">
                  {d.summary.byCategory.slice(0, 7).map((c) => (
                    <li key={c.category}>
                      <div className="flex justify-between text-sm"><span className="capitalize">{c.category.replace(/-/g, " ")}</span><span className="tabular-nums">{money(c.total, cur)} · {c.percent}%</span></div>
                      <div className="mt-1 h-1.5 rounded-sm bg-ink-700" role="presentation"><div className="h-1.5 rounded-sm bg-gold" style={{ width: `${Math.min(c.percent, 100)}%` }} /></div>
                    </li>
                  ))}
                </ul>
              )}
            </Section>

            <Section title="Monthly budget control">
              {!d.budget ? (
                <Empty action={<Link href="/dashboard" className="text-gold hover:underline">Set a budget in Financial Operations</Link>}>No budget set.</Empty>
              ) : (
                <div>
                  <div className="flex items-center gap-3"><Pill>{d.budget.status}</Pill><span className="text-sm tabular-nums">{money(d.budget.spent, cur)} of {money(d.budget.budget, cur)} ({d.budget.percentUsed}%)</span></div>
                  <div className="mt-3 h-2 rounded-sm bg-ink-700" role="progressbar" aria-valuenow={Math.min(d.budget.percentUsed, 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Budget used">
                    <div className={`h-2 rounded-sm ${d.budget.status === "OVER" ? "bg-loss" : d.budget.status === "WARNING" ? "bg-gold" : "bg-gain"}`} style={{ width: `${Math.min(d.budget.percentUsed, 100)}%` }} />
                  </div>
                  <p className="mt-2 text-sm text-[#8A96A8]">Remaining: <span className={`tabular-nums ${signClass(d.budget.remaining)}`}>{money(d.budget.remaining, cur)}</span></p>
                </div>
              )}
            </Section>
          </div>

          <div className="mt-8 grid gap-8 lg:grid-cols-2">
            <Section title="Exceptions & controls" aside={<Link href="/risk" className="text-gold hover:underline">All alerts</Link>}>
              {d.openAlerts.length === 0 && d.anomalies.length === 0 ? <Empty>Nothing needs attention.</Empty> : (
                <ul className="space-y-3 text-sm">
                  {d.openAlerts.map((a) => (
                    <li key={a.id}><div className="flex items-center gap-2"><Pill>{a.severity}</Pill><span className="font-medium text-[#EDEFF3]">{a.title}</span></div><p className="mt-1 text-[#8A96A8]">{a.detail}</p></li>
                  ))}
                  {d.anomalies.map((a) => (
                    <li key={a.transactionId}><div className="flex items-center gap-2"><Pill>WARNING</Pill><span className="font-medium text-[#EDEFF3]">Unusual {a.category.replace(/-/g, " ")} expense</span></div><p className="mt-1 text-[#8A96A8]">{money(a.amount, cur)} on {day(a.date)}; typical is {money(a.typicalAmount, cur)}.</p></li>
                  ))}
                </ul>
              )}
            </Section>

            <Section title="Cash-flow outlook">
              {!d.forecast.sufficientData ? <Empty>{d.forecast.reason}. Keep recording transactions and a forecast will appear.</Empty> : (
                <>
                  <table className={tableCls}>
                    <thead><tr><th className={thCls}>Month</th><th className={thCls}>Income</th><th className={thCls}>Expenses</th><th className={thCls}>Net (range)</th></tr></thead>
                    <tbody>{d.forecast.months.map((m) => (
                      <tr key={m.month}><td className={tdCls}>{m.month}</td><td className={tdCls}>{money(m.income, cur)}</td><td className={tdCls}>{money(m.expense, cur)}</td><td className={tdCls}><span className={signClass(m.net)}>{money(m.net, cur)}</span> <span className="text-xs text-[#8A96A8]">({money(m.netLow, cur)} to {money(m.netHigh, cur)})</span></td></tr>
                    ))}</tbody>
                  </table>
                  <p className="mt-2 text-xs text-[#8A96A8]">Method: {d.forecast.method}. A projection from past activity, not a prediction.</p>
                </>
              )}
            </Section>
          </div>
        </>
      )}

      <Section title="AI finance briefing" className="mt-8" aside={d.insight ? `${d.insight.period} · ${d.insight.model ? "written by AI from verified figures" : "built from verified figures without AI"}` : undefined}>
        {!n ? <Empty>No briefing yet. Generate one and it will explain your verified figures in plain language.</Empty> : (
          <div className="max-w-3xl">
            <h3 className="text-base font-semibold text-[#EDEFF3]">{n.headline}</h3>
            <p className="mt-2 text-sm leading-relaxed">{n.summary}</p>
            {n.highlights?.length > 0 && <ul className="mt-3 list-disc space-y-1 pl-5 text-sm">{n.highlights.map((h, i) => <li key={i}>{h.text}</li>)}</ul>}
            {n.recommendations?.length > 0 && (
              <div className="mt-4"><div className="text-xs text-[#8A96A8]">Suggestions (nothing is changed without your approval)</div>
                <ul className="mt-1 space-y-2 text-sm">{n.recommendations.map((r, i) => <li key={i}><span className="font-medium text-[#EDEFF3]">{r.action}</span> <span className="text-[#8A96A8]">{r.rationale}</span></li>)}</ul></div>
            )}
          </div>
        )}
      </Section>

      <Section title="Recent ledger activity" className="mt-8" aside={<Link href="/dashboard" className="text-gold hover:underline">Open Financial Operations</Link>}>
        {d.recent.length === 0 ? <Empty>No transactions yet.</Empty> : (
          <div className="overflow-x-auto">
            <table className={tableCls}>
              <thead><tr><th className={thCls}>Date</th><th className={thCls}>Description</th><th className={thCls}>Account</th><th className={`${thCls} text-right`}>Amount</th></tr></thead>
              <tbody>{d.recent.map((t) => (
                <tr key={t.id}><td className={tdCls}>{day(t.date)}</td><td className={tdCls}>{t.description || <span className="capitalize">{t.category.replace(/-/g, " ")}</span>}</td><td className={tdCls}>{t.account}</td>
                  <td className={`${tdCls} text-right ${t.type === "INCOME" ? "text-gain" : "text-loss"}`}>{t.type === "INCOME" ? "+" : "−"}{money(t.amount, t.currency)}</td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Section>
    </>
  );
}

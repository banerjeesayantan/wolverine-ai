import { getCommandCenterData, listInsights } from "@/actions/intelligence";
import { RunAgentButton } from "@/components/wolverine/actions";
import { PageHeader, Section, Pill, Empty, tableCls, thCls, tdCls } from "@/components/wolverine/ui";
import { money, day, when } from "@/components/wolverine/format";

export const metadata = { title: "AI Intelligence · Wolverine AI" };

export default async function IntelligencePage() {
  const [d, insights] = await Promise.all([getCommandCenterData(), listInsights(10)]);
  const cur = d.baseCurrency;
  return (
    <>
      <PageHeader title="AI Intelligence" subtitle="The numbers are calculated by the platform. The AI only explains them, and its wording is rejected if it mentions a figure that is not in your data.">
        <div className="flex gap-2">
          <RunAgentButton agent="financial_analyst" label="Run analyst" />
          <RunAgentButton agent="financial_reporter" label="Prepare monthly report" variant="ghost" />
        </div>
      </PageHeader>

      <Section title="Unusual transactions" aside={`${d.month} · compared with your history in each category`}>
        {d.anomalies.length === 0 ? <Empty>No unusual spending this month. Categories need at least five past expenses before anything can be flagged.</Empty> : (
          <div className="overflow-x-auto"><table className={tableCls}>
            <thead><tr><th className={thCls}>Date</th><th className={thCls}>Category</th><th className={thCls}>Amount</th><th className={thCls}>Typical</th><th className={thCls}>Why it was flagged</th></tr></thead>
            <tbody>{d.anomalies.map((a) => (
              <tr key={a.transactionId}><td className={tdCls}>{day(a.date)}</td><td className={`${tdCls} capitalize`}>{a.category.replace(/-/g, " ")}</td><td className={tdCls}>{money(a.amount, cur)}</td><td className={tdCls}>{money(a.typicalAmount, cur)}</td><td className={tdCls}>{a.reason}</td></tr>
            ))}</tbody></table></div>
        )}
      </Section>

      <Section title="Forecast" className="mt-8">
        {!d.forecast.sufficientData ? <Empty>{d.forecast.reason}.</Empty> : (
          <>
            <table className={tableCls}>
              <thead><tr><th className={thCls}>Month</th><th className={thCls}>Expected income</th><th className={thCls}>Expected expenses</th><th className={thCls}>Expected net</th></tr></thead>
              <tbody>{d.forecast.months.map((m) => <tr key={m.month}><td className={tdCls}>{m.month}</td><td className={tdCls}>{money(m.income, cur)}</td><td className={tdCls}>{money(m.expense, cur)}</td><td className={tdCls}>{money(m.net, cur)}</td></tr>)}</tbody>
            </table>
            <p className="mt-2 text-xs text-[#8A96A8]">Based on {d.forecast.basedOnMonths.join(", ")} ({d.forecast.method}).</p>
          </>
        )}
      </Section>

      <Section title="Briefings" className="mt-8" aside="Saved each time the analyst or reporter runs">
        {insights.length === 0 ? <Empty>No briefings saved yet. Run the analyst to create one.</Empty> : (
          <ul className="space-y-6">
            {insights.map((i) => (
              <li key={i.id} className="max-w-3xl">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#8A96A8]"><Pill>{i.model ? "AI-written" : "Template"}</Pill><span>{i.period}</span><span>generated {when(i.createdAt)}</span></div>
                <h3 className="mt-1 font-semibold text-[#EDEFF3]">{i.narrative.headline}</h3>
                <p className="mt-1 text-sm leading-relaxed">{i.narrative.summary}</p>
                {i.narrative.recommendations?.length > 0 && <ul className="mt-2 list-disc pl-5 text-sm">{i.narrative.recommendations.map((r, k) => <li key={k}>{r.action} <span className="text-[#8A96A8]">{r.rationale}</span></li>)}</ul>}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}

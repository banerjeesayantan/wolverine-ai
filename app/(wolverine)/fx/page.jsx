import { getFxOverview } from "@/actions/fx";
import { RefreshRatesButton } from "@/components/wolverine/actions";
import { PageHeader, Section, Empty, tableCls, thCls, tdCls } from "@/components/wolverine/ui";
import { money, when } from "@/components/wolverine/format";

export const metadata = { title: "Cross-Border & FX · Wolverine AI" };

export default async function FxPage() {
  const d = await getFxOverview();
  const cur = d.baseCurrency;
  return (
    <>
      <PageHeader title="Cross-Border & FX" subtitle={`Your accounts valued in ${cur}, using stored reference rates. This is analysis only: Wolverine AI does not move money between currencies.`}>
        <RefreshRatesButton />
      </PageHeader>

      <Section title={`Portfolio in ${cur}`} aside={<span className="text-lg font-semibold tabular-nums text-[#EDEFF3]">{money(d.portfolio.total, cur)}</span>}>
        {d.portfolio.lines.length === 0 ? <Empty>No accounts can be valued yet.</Empty> : (
          <div className="overflow-x-auto"><table className={tableCls}>
            <thead><tr><th className={thCls}>Currency</th><th className={thCls}>Balance</th><th className={thCls}>Rate to {cur}</th><th className={thCls}>Rate date</th><th className={`${thCls} text-right`}>Value in {cur}</th></tr></thead>
            <tbody>{d.portfolio.lines.map((l) => (
              <tr key={l.currency}><td className={tdCls}>{l.currency}</td><td className={tdCls}>{money(l.native, l.currency)}</td><td className={tdCls}>{l.currency === cur ? "1 (same currency)" : l.rate}</td><td className={tdCls}>{l.currency === cur ? "—" : when(l.rateAt)}</td><td className={`${tdCls} text-right`}>{money(l.value, cur)}</td></tr>
            ))}</tbody></table></div>
        )}
        {d.portfolio.missing.length > 0 && (
          <div role="alert" className="mt-4 rounded border border-gold/50 px-4 py-3 text-sm text-gold">
            {d.portfolio.missing.map((m) => <p key={m.currency}>{m.currency} ({money(m.native, m.currency)}) is not included in the total: {m.reason}. Use “Refresh reference rates”.</p>)}
          </div>
        )}
      </Section>

      <Section title="Currency exposure" className="mt-8">
        {d.portfolio.exposure.length === 0 ? <Empty>No exposure to show.</Empty> : (
          <ul className="max-w-xl space-y-3">{d.portfolio.exposure.map((e) => (
            <li key={e.currency}><div className="flex justify-between text-sm"><span>{e.currency}</span><span className="tabular-nums">{e.share}%</span></div>
              <div className="mt-1 h-1.5 rounded-sm bg-ink-700" role="presentation"><div className="h-1.5 rounded-sm bg-gold" style={{ width: `${Math.max(e.share, 0)}%` }} /></div></li>
          ))}</ul>
        )}
      </Section>

      <Section title="Stored reference rates" className="mt-8" aside="From the European Central Bank via Frankfurter, published once per working day">
        {d.rates.length === 0 ? <Empty>No rates stored yet. Add an account in another currency, then refresh the rates.</Empty> : (
          <div className="overflow-x-auto"><table className={tableCls}>
            <thead><tr><th className={thCls}>Pair</th><th className={thCls}>Rate</th><th className={thCls}>Published</th><th className={thCls}>Source</th></tr></thead>
            <tbody>{d.rates.map((r) => <tr key={r.pair + r.asOf}><td className={tdCls}>{r.pair}</td><td className={tdCls}>{r.rate}</td><td className={tdCls}>{when(r.asOf)}</td><td className={tdCls}>{r.source}</td></tr>)}</tbody></table></div>
        )}
        <p className="mt-3 max-w-2xl text-xs text-[#8A96A8]">Reference rates are mid-market figures for analysis. They are not quotes you can trade or transfer at, and a rate older than seven days is never applied.</p>
      </Section>
    </>
  );
}

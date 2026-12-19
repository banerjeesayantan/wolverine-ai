import { getIntegrationHealth } from "@/actions/risk";
import { PageHeader, Section, Pill, tableCls, thCls, tdCls } from "@/components/wolverine/ui";

export const metadata = { title: "Integrations · Wolverine AI" };

export default async function IntegrationsPage() {
  const h = await getIntegrationHealth();
  return (
    <>
      <PageHeader title="Integrations" subtitle="Which connected services are configured. Only whether a setting is present is shown; keys and secrets never leave the server." />
      <Section title="Services">
        <div className="overflow-x-auto"><table className={tableCls}>
          <thead><tr><th className={thCls}>Service</th><th className={thCls}>Status</th><th className={thCls}>Needs</th></tr></thead>
          <tbody>{h.services.map((s) => (
            <tr key={s.name}><td className={tdCls}>{s.name}</td><td className={tdCls}><Pill>{s.ok ? "OK" : "OVER"}</Pill> <span className="ml-1 text-xs text-[#8A96A8]">{s.ok ? "configured" : "not configured"}</span></td><td className={`${tdCls} text-[#8A96A8]`}>{s.detail}</td></tr>
          ))}</tbody></table></div>
      </Section>
      <Section title="Background work" className="mt-8">
        <p className="text-sm">Agent runs that failed in the last 7 days: <span className="font-semibold tabular-nums text-[#EDEFF3]">{h.failedAgentRunsLast7Days ?? "unavailable"}</span></p>
        <p className="mt-2 max-w-2xl text-xs text-[#8A96A8]">Scheduled jobs (recurring transactions, budget monitor, exchange-rate refresh, monthly reports) run through Inngest. Their run history is in your Inngest dashboard.</p>
      </Section>
    </>
  );
}

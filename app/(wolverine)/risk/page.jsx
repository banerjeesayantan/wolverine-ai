import { listRiskAlerts, listAuditTrail } from "@/actions/risk";
import { AlertButtons } from "@/components/wolverine/actions";
import { PageHeader, Section, Pill, Empty, tableCls, thCls, tdCls } from "@/components/wolverine/ui";
import { money, when } from "@/components/wolverine/format";

export const metadata = { title: "Risk & Audit · Wolverine AI" };

const summarize = (r) => {
  const a = r.after, b = r.before;
  if (r.action === "CREATE") return `${a.type?.toLowerCase()} ${money(a.amount)} · ${a.category}`;
  if (r.action === "DELETE") return `${b.type?.toLowerCase()} ${money(b.amount)} · ${b.category}`;
  const changes = ["amount", "category", "type", "accountId", "date"].filter((k) => b?.[k] !== a?.[k]).map((k) => `${k}: ${String(b?.[k])} → ${String(a?.[k])}`);
  return changes.join("; ") || "no field changes";
};

export default async function RiskPage() {
  const [alerts, audit] = await Promise.all([listRiskAlerts(), listAuditTrail(50)]);
  return (
    <>
      <PageHeader title="Risk & Audit" subtitle="Alerts raised on your data, and a permanent record of every change to your transactions." />

      <Section title="Risk alerts">
        {alerts.length === 0 ? <Empty>No alerts. The budget monitor raises one when spending nears or passes your budget.</Empty> : (
          <ul className="divide-y divide-ink-700">
            {alerts.map((a) => (
              <li key={a.id} className="flex flex-wrap items-start justify-between gap-4 py-3">
                <div className="max-w-2xl"><div className="flex items-center gap-2"><Pill>{a.severity}</Pill><Pill>{a.status}</Pill><span className="font-medium text-[#EDEFF3]">{a.title}</span></div>
                  <p className="mt-1 text-sm text-[#8A96A8]">{a.detail}</p><p className="mt-1 text-xs text-[#8A96A8]">Raised {when(a.createdAt)}</p></div>
                <AlertButtons alertId={a.id} status={a.status} />
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Transaction audit trail" className="mt-8" aside="Latest 50 changes. Entries cannot be edited or deleted from the app.">
        {audit.length === 0 ? <Empty>No changes recorded yet. Create, edit or delete a transaction and it will appear here.</Empty> : (
          <div className="overflow-x-auto"><table className={tableCls}>
            <thead><tr><th className={thCls}>When</th><th className={thCls}>Action</th><th className={thCls}>By</th><th className={thCls}>Detail</th></tr></thead>
            <tbody>{audit.map((r) => (
              <tr key={r.id}><td className={tdCls}>{when(r.createdAt)}</td><td className={tdCls}><Pill>{r.action === "CREATE" ? "OK" : r.action === "DELETE" ? "OVER" : "WARNING"}</Pill> <span className="ml-1 text-xs text-[#8A96A8]">{r.action.toLowerCase()}</span></td><td className={tdCls}>{r.actor}</td><td className={tdCls}>{summarize(r)}</td></tr>
            ))}</tbody></table></div>
        )}
      </Section>
    </>
  );
}

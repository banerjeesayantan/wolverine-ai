import { getAgentActivity } from "@/actions/agents";
import { RunAgentButton, ApprovalButtons } from "@/components/wolverine/actions";
import { PageHeader, Section, Pill, Empty, tableCls, thCls, tdCls } from "@/components/wolverine/ui";
import { money, when } from "@/components/wolverine/format";

export const metadata = { title: "Agent Operations · Wolverine AI" };

const describe = (a) =>
  a.action === "update_budget" ? `Set your monthly budget to ${money(a.payload.amount)}.`
  : a.action === "send_report_email" ? `Email the ${a.payload.month} report to your account address.`
  : a.action;

export default async function AgentsPage() {
  const { agents, executions, approvals } = await getAgentActivity();
  return (
    <>
      <PageHeader title="Agent Operations" subtitle="Agents analyse your verified data and recommend actions. Anything that changes your settings or sends email waits here for your approval." />

      <Section title="Waiting for your approval">
        {approvals.length === 0 ? <Empty>Nothing is waiting for approval.</Empty> : (
          <ul className="divide-y divide-ink-700">
            {approvals.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-4 py-3">
                <div><div className="font-medium text-[#EDEFF3]">{describe(a)}</div><div className="text-xs text-[#8A96A8]">Requested {when(a.createdAt)} · expires {when(a.expiresAt)}</div></div>
                <ApprovalButtons approvalId={a.id} />
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Agents" className="mt-8">
        <ul className="grid gap-6 md:grid-cols-3">
          {agents.map((a) => (
            <li key={a.key} className="border-l-2 border-gold pl-4">
              <h3 className="font-semibold text-[#EDEFF3]">{a.label}</h3>
              <p className="mt-1 text-sm text-[#8A96A8]">{a.description}</p>
              <p className="mt-2 text-xs text-[#8A96A8]">Allowed tools: {a.tools.join(", ")}</p>
              <div className="mt-3"><RunAgentButton agent={a.key} label="Run now" variant="ghost" /></div>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Execution history" className="mt-8" aside="Latest 20 runs">
        {executions.length === 0 ? <Empty>No agent runs yet.</Empty> : (
          <div className="overflow-x-auto">
            <table className={tableCls}>
              <thead><tr><th className={thCls}>Started</th><th className={thCls}>Agent</th><th className={thCls}>Status</th><th className={thCls}>Attempts</th><th className={thCls}>Tokens in/out</th><th className={thCls}>Steps</th></tr></thead>
              <tbody>{executions.map((e) => (
                <tr key={e.id}>
                  <td className={tdCls}>{when(e.startedAt)}</td>
                  <td className={tdCls}>{agents.find((a) => a.key === e.agent)?.label ?? e.agent}</td>
                  <td className={tdCls}><Pill>{e.status}</Pill>{e.error && <div className="mt-1 text-xs text-loss">{e.error}</div>}</td>
                  <td className={tdCls}>{e.attempts}</td>
                  <td className={tdCls}>{e.tokensIn ?? "—"} / {e.tokensOut ?? "—"}</td>
                  <td className={tdCls}>
                    <details><summary className="cursor-pointer text-gold">{(e.steps ?? []).length} steps</summary>
                      <ol className="mt-2 space-y-1 text-xs text-[#8A96A8]">{(e.steps ?? []).map((s, i) => <li key={i}>{s.tool ?? "run"}: {s.status.replace(/_/g, " ")}{s.message ? ` (${s.message})` : ""}</li>)}</ol>
                    </details>
                  </td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </Section>
    </>
  );
}

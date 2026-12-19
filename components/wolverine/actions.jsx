"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { runAgentAction, decideApprovalAction } from "@/actions/agents";
import { setAlertStatus } from "@/actions/risk";
import { refreshRatesAction, updateBaseCurrency } from "@/actions/fx";
import { SUPPORTED_CURRENCIES } from "@/lib/currencies";
import { btnGold, btnGhost } from "@/components/wolverine/ui";

// Every action returns { success, data | error }; failures are shown as toasts because Next.js
// hides the message of errors thrown from server actions in production.
function useServerAction(run, { success }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const trigger = (...args) =>
    start(async () => {
      const res = await run(...args);
      if (res?.success) {
        toast.success(typeof success === "function" ? success(res.data) : success);
        router.refresh();
      } else {
        toast.error(res?.error || "Something went wrong");
      }
    });
  return [trigger, pending];
}

export function RunAgentButton({ agent, label, variant = "gold", input = {} }) {
  const [run, pending] = useServerAction(() => runAgentAction(agent, input), {
    success: (d) => (d.status === "AWAITING_APPROVAL" ? "Run finished. Your approval is needed." : d.status === "FAILED" ? "Run failed" : "Run completed"),
  });
  return (
    <button type="button" className={variant === "gold" ? btnGold : btnGhost} disabled={pending} onClick={() => run()}>
      {pending ? "Running…" : label}
    </button>
  );
}

export function ApprovalButtons({ approvalId }) {
  const [decide, pending] = useServerAction((d) => decideApprovalAction(approvalId, d), {
    success: (d) => (d.status === "EXECUTED" ? "Approved and applied" : "Request rejected"),
  });
  return (
    <div className="flex gap-2">
      <button type="button" className={btnGold} disabled={pending} onClick={() => decide("APPROVE")}>Approve</button>
      <button type="button" className={btnGhost} disabled={pending} onClick={() => decide("REJECT")}>Reject</button>
    </div>
  );
}

export function AlertButtons({ alertId, status }) {
  const [set, pending] = useServerAction((s) => setAlertStatus(alertId, s), { success: "Alert updated" });
  return (
    <div className="flex gap-2">
      {status === "OPEN" && <button type="button" className={btnGhost} disabled={pending} onClick={() => set("ACKNOWLEDGED")}>Acknowledge</button>}
      {status !== "RESOLVED" && <button type="button" className={btnGhost} disabled={pending} onClick={() => set("RESOLVED")}>Resolve</button>}
    </div>
  );
}

export function RefreshRatesButton() {
  const [run, pending] = useServerAction(() => refreshRatesAction(), { success: (d) => (d.stored ? `Stored ${d.stored} new rates` : "Rates are already up to date") });
  return (
    <button type="button" className={btnGhost} disabled={pending} onClick={() => run()}>
      {pending ? "Fetching rates…" : "Refresh reference rates"}
    </button>
  );
}

export function BaseCurrencyForm({ current }) {
  const [value, setValue] = useState(current);
  const [save, pending] = useServerAction((c) => updateBaseCurrency(c), { success: "Reporting currency updated" });
  return (
    <form className="flex items-end gap-3" onSubmit={(e) => { e.preventDefault(); save(value); }}>
      <label className="text-sm text-[#D5DAE3]">
        <span className="mb-1 block text-xs text-[#8A96A8]">Reporting currency</span>
        <select value={value} onChange={(e) => setValue(e.target.value)} className="rounded border border-ink-500 bg-ink-800 px-3 py-2 text-sm text-[#EDEFF3] focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold">
          {SUPPORTED_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </label>
      <button type="submit" className={btnGold} disabled={pending || value === current}>{pending ? "Saving…" : "Save"}</button>
    </form>
  );
}

import { z } from "zod";
import { D, toDecimal } from "@/lib/money";
import { currentMonth, previousMonth } from "./tools";

const monthInput = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() });

export const agents = {
  financial_analyst: {
    label: "Financial Analyst",
    description: "Analyses verified transactions and stores a grounded insight.",
    inputSchema: monthInput,
    allowedTools: ["get_month_summary", "get_cash_flow", "detect_anomalies", "forecast_cash_flow", "generate_insight"],
    async run({ input, callTool, now }) {
      const month = input.month ?? currentMonth(now);
      const summary = await callTool("get_month_summary", { month });
      const anomalies = await callTool("detect_anomalies", { month });
      const insight = await callTool("generate_insight", { month });
      return { month, income: summary.income, expense: summary.expense, anomalies: anomalies.length, insightId: insight.insightId, source: insight.source };
    },
  },

  budget_monitor: {
    label: "Budget Monitor",
    description: "Detects budget overruns, raises alerts, and proposes (never applies) a budget change.",
    inputSchema: monthInput,
    allowedTools: ["get_budget_status", "get_month_summary", "create_risk_alert", "update_budget"],
    async run({ input, callTool, now }) {
      const month = input.month ?? currentMonth(now);
      // 1. Detect
      const status = await callTool("get_budget_status", { month });
      if (!status.hasBudget) return { month, result: "no_budget" };
      if (status.status === "OK") return { month, result: "within_budget", percentUsed: status.percentUsed };
      // 2. Investigate + 3. Analyse (engine computes; nothing is estimated)
      const summary = await callTool("get_month_summary", { month });
      const top = summary.byCategory[0];
      // 4. Record the alert (idempotent per month+status)
      const over = status.status === "OVER";
      await callTool("create_risk_alert", {
        type: over ? "BUDGET_OVERRUN" : "BUDGET_WARNING", severity: over ? "CRITICAL" : "WARNING",
        title: over ? `Budget exceeded for ${month}` : `Budget nearly used for ${month}`,
        detail: `Spent ${status.spent} of ${status.budget} (${status.percentUsed}%).${top ? ` Largest category: ${top.category} (${top.total}).` : ""}`,
        evidence: { ...status, topCategory: top ?? null }, dedupeKey: `budget:${month}:${status.status}`,
      });
      // 5. Recommend: only when over budget, propose raising to cover spend + 10%, rounded up. Needs approval.
      let proposal = null;
      if (over) {
        const proposed = toDecimal(status.spent).times(1.1).toDecimalPlaces(0, D.ROUND_UP).toFixed(2);
        proposal = await callTool("update_budget", { amount: proposed });
      }
      return { month, result: over ? "over_budget" : "warning", percentUsed: status.percentUsed, proposal };
    },
  },

  financial_reporter: {
    label: "Financial Reporter",
    description: "Prepares the monthly report and asks for approval before emailing it to you.",
    inputSchema: monthInput,
    allowedTools: ["get_month_summary", "get_cash_flow", "generate_insight", "send_report_email"],
    async run({ input, callTool, now }) {
      const month = input.month ?? previousMonth(now);
      const insight = await callTool("generate_insight", { month });
      const email = await callTool("send_report_email", { month });
      return { month, insightId: insight.insightId, source: insight.source, email };
    },
  },
};

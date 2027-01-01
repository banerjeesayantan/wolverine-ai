import { serve } from "inngest/next";

import { inngest } from "@/lib/inngest/client";
import {
  processRecurringTransaction,
  triggerRecurringTransactions,
} from "@/lib/inngest/function";
import { refreshExchangeRates, dailyBudgetMonitor, monthlyReportApprovals, retryCorporateNotificationDeliveries, dispatchCorporateNotificationOutbox, dispatchCorporateReceiptObjectCleanups, enqueueCorporateReportSchedules, processCorporateReportJobs } from "@/lib/inngest/wolverine";

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [
    processRecurringTransaction,
    triggerRecurringTransactions,
    refreshExchangeRates,
    dailyBudgetMonitor,
    monthlyReportApprovals,
    retryCorporateNotificationDeliveries,
    dispatchCorporateNotificationOutbox,
    dispatchCorporateReceiptObjectCleanups,
    enqueueCorporateReportSchedules,
    processCorporateReportJobs,
  ],
});

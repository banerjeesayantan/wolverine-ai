import { describe, expect, it } from "vitest";
import { createCorporateReportScheduleInput } from "@/lib/corporate/report-schedules";

const base = {
  organizationId: "org-1",
  reportKey: "overview",
  frequency: "DAILY",
  timezone: "Asia/Kolkata",
  hour: 9,
  minute: 30,
  nextRunAt: "2027-01-02T03:30:00.000Z",
  idempotencyKey: "schedule-create-1",
  createdById: "user-1",
  updatedById: "user-1",
};

describe("corporate report schedule validation", () => {
  it("normalizes a valid daily schedule without losing its IANA timezone", () => {
    const result = createCorporateReportScheduleInput(base);
    expect(result).toMatchObject({
      organizationId: "org-1",
      reportKey: "overview",
      frequency: "DAILY",
      timezone: "Asia/Kolkata",
      hour: 9,
      minute: 30,
      weekday: null,
      dayOfMonth: null,
      nextRunAt: new Date("2027-01-02T03:30:00.000Z"),
    });
  });

  it("accepts a weekly schedule with Sunday-based weekday numbering", () => {
    expect(createCorporateReportScheduleInput({
      ...base, frequency: "WEEKLY", weekday: 1,
    }).weekday).toBe(1);
  });

  it("accepts monthly schedules on the 31st for month-end clamping by the scheduler", () => {
    expect(createCorporateReportScheduleInput({
      ...base, frequency: "MONTHLY", dayOfMonth: 31,
    }).dayOfMonth).toBe(31);
  });

  it.each([
    [{ ...base, reportKey: "personal-transactions" }],
    [{ ...base, timezone: "Mars/Olympus" }],
    [{ ...base, hour: 24 }],
    [{ ...base, minute: 60 }],
    [{ ...base, frequency: "WEEKLY" }],
    [{ ...base, frequency: "DAILY", weekday: 2 }],
    [{ ...base, frequency: "MONTHLY", dayOfMonth: 0 }],
    [{ ...base, frequency: "MONTHLY", dayOfMonth: 32 }],
    [{ ...base, idempotencyKey: "" }],
    [{ ...base, nextRunAt: "not-a-date" }],
  ])("rejects invalid schedule configuration", (input) => {
    expect(() => createCorporateReportScheduleInput(input)).toThrow(TypeError);
  });
});

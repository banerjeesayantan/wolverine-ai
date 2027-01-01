import { describe, expect, it } from "vitest";
import { createCorporateReportScheduleInput } from "@/lib/corporate/report-schedules";
import { nextCorporateReportRun } from "@/lib/corporate/report-job-processor";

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


describe("corporate report schedule run calculation", () => {
  const daily = { timezone: "Asia/Kolkata", frequency: "DAILY", hour: 9, minute: 30 };
  it("keeps the configured local wall-clock time", () => {
    expect(nextCorporateReportRun(daily, new Date("2027-01-01T02:00:00.000Z")).toISOString())
      .toBe("2027-01-01T04:00:00.000Z");
  });
  it("moves to the next local day when today's scheduled time has passed", () => {
    expect(nextCorporateReportRun(daily, new Date("2027-01-01T05:00:00.000Z")).toISOString())
      .toBe("2027-01-02T04:00:00.000Z");
  });
  it("calculates weekly runs using Sunday-based weekday numbering", () => {
    const weekly = { ...daily, frequency: "WEEKLY", weekday: 1 };
    expect(nextCorporateReportRun(weekly, new Date("2027-01-05T05:00:00.000Z")).toISOString())
      .toBe("2027-01-11T04:00:00.000Z");
  });
  it("does not fire a weekly schedule on a non-matching weekday", () => {
    const weekly = { ...daily, frequency: "WEEKLY", weekday: 1 };
    expect(nextCorporateReportRun(weekly, new Date("2027-01-05T01:00:00.000Z")).toISOString())
      .toBe("2027-01-11T04:00:00.000Z");
  });
  it("targets the configured day later in the current month", () => {
    const monthly = { ...daily, frequency: "MONTHLY", dayOfMonth: 31 };
    expect(nextCorporateReportRun(monthly, new Date("2027-01-01T00:00:00.000Z")).toISOString())
      .toBe("2027-01-31T04:00:00.000Z");
  });
  it("clamps monthly day 31 to February month end", () => {
    const monthly = { ...daily, frequency: "MONTHLY", dayOfMonth: 31 };
    expect(nextCorporateReportRun(monthly, new Date("2027-02-01T00:00:00.000Z")).toISOString())
      .toBe("2027-02-28T04:00:00.000Z");
  });
  it("preserves local execution time across a daylight-saving transition", () => {
    const newYork = { timezone: "America/New_York", frequency: "DAILY", hour: 9, minute: 0 };
    expect(nextCorporateReportRun(newYork, new Date("2027-03-13T16:00:00.000Z")).toISOString())
      .toBe("2027-03-14T13:00:00.000Z");
  });
});

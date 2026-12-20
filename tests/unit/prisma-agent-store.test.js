import { describe, it, expect, vi } from "vitest";
import { createPrismaStore } from "@/services/agents/prisma-store";

describe("Prisma agent approval deduplication", () => {
  it("looks up a pending approval by the persisted payload key", async () => {
    const approval = { id: "approval-1", payloadKey: "stable-payload", status: "PENDING" };
    const db = { agentApproval: { findFirst: vi.fn().mockResolvedValue(approval) } };
    const store = createPrismaStore(db);
    await expect(store.findPendingApproval("user-1", "update_budget", "stable-payload", new Date()))
      .resolves.toBe(approval);
    expect(db.agentApproval.findFirst).toHaveBeenCalledWith({
      where: {
        userId: "user-1",
        action: "update_budget",
        payloadKey: "stable-payload",
        status: "PENDING",
        expiresAt: { gt: expect.any(Date) },
      },
      orderBy: { createdAt: "asc" },
    });
  });

  it("reuses the winning approval when concurrent inserts hit the unique index", async () => {
    const now = new Date("2026-12-20T12:00:00.000Z");
    const existing = {
      id: "approval-winner",
      userId: "user-1",
      action: "update_budget",
      payloadKey: "same-payload",
      status: "PENDING",
      expiresAt: new Date("2026-12-21T12:00:00.000Z"),
    };
    const db = {
      agentApproval: {
        create: vi.fn().mockRejectedValue({ code: "P2002" }),
        findFirst: vi.fn().mockResolvedValue(existing),
        updateMany: vi.fn(),
      },
    };
    const store = createPrismaStore(db);
    const result = await store.createApproval({
      userId: "user-1",
      executionId: "execution-2",
      action: "update_budget",
      payload: { amount: "500" },
      payloadKey: "same-payload",
      expiresAt: new Date("2026-12-23T12:00:00.000Z"),
      now,
    });

    expect(result).toMatchObject({ id: "approval-winner", reused: true });
    expect(db.agentApproval.create).toHaveBeenCalledTimes(1);
    expect(db.agentApproval.updateMany).not.toHaveBeenCalled();
  });

  it("expires an old pending row before inserting a replacement", async () => {
    const now = new Date("2026-12-20T12:00:00.000Z");
    const expired = {
      id: "approval-expired",
      expiresAt: new Date("2026-12-19T12:00:00.000Z"),
    };
    const replacement = { id: "approval-new", status: "PENDING" };
    const db = {
      agentApproval: {
        create: vi.fn()
          .mockRejectedValueOnce({ code: "P2002" })
          .mockResolvedValueOnce(replacement),
        findFirst: vi.fn().mockResolvedValue(expired),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const store = createPrismaStore(db);
    const result = await store.createApproval({
      userId: "user-1",
      executionId: "execution-2",
      action: "update_budget",
      payload: { amount: "500" },
      payloadKey: "same-payload",
      expiresAt: new Date("2026-12-23T12:00:00.000Z"),
      now,
    });

    expect(result).toBe(replacement);
    expect(db.agentApproval.updateMany).toHaveBeenCalledWith({
      where: { id: "approval-expired", userId: "user-1", status: "PENDING", expiresAt: { lte: now } },
      data: { status: "EXPIRED", decidedAt: now },
    });
    expect(db.agentApproval.create).toHaveBeenCalledTimes(2);
  });
});

 
describe("Prisma agent approval expiry compare-and-set", () => {
  it("allows approval decisions only while the request is unexpired", async () => {
    const at = new Date("2026-12-20T12:00:00.000Z");
    const db = { agentApproval: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) } };
    const store = createPrismaStore(db);
    await expect(store.decideApproval("user-1", "approval-1", "APPROVED", at)).resolves.toBe(true);
    expect(db.agentApproval.updateMany).toHaveBeenCalledWith({
      where: { id: "approval-1", userId: "user-1", status: "PENDING", expiresAt: { gt: at } },
      data: { status: "APPROVED", decidedAt: at },
    });
  });

  it("marks an approval expired only after its deadline", async () => {
    const at = new Date("2026-12-20T12:00:00.000Z");
    const db = { agentApproval: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) } };
    const store = createPrismaStore(db);
    await expect(store.decideApproval("user-1", "approval-1", "EXPIRED", at)).resolves.toBe(true);
    expect(db.agentApproval.updateMany).toHaveBeenCalledWith({
      where: { id: "approval-1", userId: "user-1", status: "PENDING", expiresAt: { lte: at } },
      data: { status: "EXPIRED", decidedAt: at },
    });
  });
});

 
describe("Prisma agent execution step appends", () => {
  it("uses one atomic JSONB append so concurrent decisions cannot overwrite steps", async () => {
    const db = { $executeRaw: vi.fn().mockResolvedValue(1) };
    const store = createPrismaStore(db);
    const step = { tool: "update_budget", status: "executed", at: "2026-12-20T12:00:00.000Z" };
    await store.appendStep("execution-1", step);
    expect(db.$executeRaw).toHaveBeenCalledTimes(1);
    const [strings, serializedStep, executionId] = db.$executeRaw.mock.calls[0];
    expect(strings.join("?")).toContain('UPDATE "agent_executions"');
    expect(strings.join("?")).toContain('COALESCE("steps", \'[]\'::jsonb) || ?::jsonb');
    expect(serializedStep).toBe(JSON.stringify(step));
    expect(executionId).toBe("execution-1");
  });
});

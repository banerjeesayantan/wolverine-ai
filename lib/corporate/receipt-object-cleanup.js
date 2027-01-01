import { randomUUID } from "node:crypto";
import { db } from "@/lib/prisma";
import { deleteReceiptObject } from "@/lib/corporate/receipt-storage";

const MAX_ATTEMPTS = 8;
const LEASE_MS = 2 * 60 * 1000;
const BASE_RETRY_MS = 60 * 1000;
const MAX_RETRY_MS = 6 * 60 * 60 * 1000;

function isOrganizationReceiptKey(organizationId, objectKey) {
  if (typeof organizationId !== "string" || typeof objectKey !== "string") return false;
  return objectKey.startsWith(`corporate/${organizationId}/expenses/`)
    && /^corporate\/[A-Za-z0-9_-]+\/expenses\/[A-Za-z0-9_-]+\/[0-9a-f-]{36}$/.test(objectKey);
}

export async function enqueueCorporateReceiptObjectCleanup(tx, { organizationId, objectKey }) {
  if (!isOrganizationReceiptKey(organizationId, objectKey)) {
    throw new Error("Receipt cleanup key does not match its organization.");
  }
  return tx.corporateReceiptObjectCleanup.createMany({
    data: [{ organizationId, objectKey }],
    skipDuplicates: true,
  });
}

export async function dispatchPendingCorporateReceiptObjectCleanups({ limit = 25 } = {}) {
  const now = new Date();
  // A worker can crash after its final claim. Expired final-attempt leases
  // must become terminal rather than being reclaimed and incremented past
  // the database retry ceiling.
  const exhausted = await db.corporateReceiptObjectCleanup.updateMany({
    where: { status: "PROCESSING", lockedUntil: { lte: now }, attempts: { gte: MAX_ATTEMPTS } },
    data: {
      status: "DEAD",
      lockedUntil: null,
      lockToken: null,
      lastError: "Receipt object cleanup exhausted its retry limit.",
    },
  });
  const items = await db.corporateReceiptObjectCleanup.findMany({
    where: {
      OR: [
        { status: "PENDING", availableAt: { lte: now } },
        { status: "PROCESSING", lockedUntil: { lte: now }, attempts: { lt: MAX_ATTEMPTS } },
      ],
    },
    orderBy: [{ availableAt: "asc" }, { createdAt: "asc" }],
    take: Math.min(Math.max(Number.isInteger(limit) ? limit : 25, 1), 100),
    select: { id: true, organizationId: true, objectKey: true, attempts: true },
  });

  const totals = { scanned: items.length + exhausted.count, completed: 0, retried: 0, dead: exhausted.count, skipped: 0 };
  for (const item of items) {
    const claimedAt = new Date();
    const lockToken = randomUUID();
    const claim = await db.corporateReceiptObjectCleanup.updateMany({
      where: {
        id: item.id,
        OR: [
          { status: "PENDING", availableAt: { lte: claimedAt } },
          { status: "PROCESSING", lockedUntil: { lte: claimedAt }, attempts: { lt: MAX_ATTEMPTS } },
        ],
      },
      data: {
        status: "PROCESSING",
        attempts: { increment: 1 },
        lockedUntil: new Date(claimedAt.getTime() + LEASE_MS),
        lockToken,
        lastError: null,
      },
    });
    if (claim.count !== 1) {
      totals.skipped += 1;
      continue;
    }

    try {
      if (!isOrganizationReceiptKey(item.organizationId, item.objectKey)) {
        throw new Error("Receipt cleanup key failed organization validation.");
      }
      await deleteReceiptObject(item.objectKey);
      const completed = await db.corporateReceiptObjectCleanup.updateMany({
        where: { id: item.id, status: "PROCESSING", lockToken },
        data: {
          status: "COMPLETED",
          completedAt: new Date(),
          lockedUntil: null,
          lockToken: null,
          lastError: null,
        },
      });
      if (completed.count === 1) totals.completed += 1;
      else totals.skipped += 1;
    } catch {
      const attempts = item.attempts + 1;
      const dead = attempts >= MAX_ATTEMPTS;
      const delay = Math.min(BASE_RETRY_MS * (2 ** Math.max(0, attempts - 1)), MAX_RETRY_MS);
      await db.corporateReceiptObjectCleanup.updateMany({
        where: { id: item.id, status: "PROCESSING", lockToken },
        data: {
          status: dead ? "DEAD" : "PENDING",
          availableAt: new Date(Date.now() + delay),
          lockedUntil: null,
          lockToken: null,
          lastError: dead
            ? "Receipt object cleanup exhausted its retry limit."
            : "Receipt object cleanup failed; a retry is scheduled.",
        },
      });
      if (dead) totals.dead += 1;
      else totals.retried += 1;
    }
  }
  return totals;
}

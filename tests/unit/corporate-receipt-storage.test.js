import { afterEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import {
  getReceiptStorageConfig,
  putReceiptObject,
  getReceiptObject,
  deleteReceiptObject,
} from "@/lib/corporate/receipt-storage";

const r2Env = {
  CORPORATE_RECEIPT_STORAGE_PROVIDER: "r2",
  CLOUDFLARE_R2_ACCOUNT_ID: "account-test",
  CLOUDFLARE_R2_BUCKET: "private-receipts",
  CLOUDFLARE_R2_ACCESS_KEY_ID: "test-access-key",
  CLOUDFLARE_R2_SECRET_ACCESS_KEY: "test-secret-key",
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("corporate receipt object storage", () => {
  it("keeps database storage as the safe default", async () => {
    vi.stubEnv("CORPORATE_RECEIPT_STORAGE_PROVIDER", "database");
    const buffer = Buffer.from("legacy receipt bytes");
    const stored = await putReceiptObject({
      organizationId: "org-1", expenseId: "expense-1", buffer, mimeType: "image/png",
    });

    expect(getReceiptStorageConfig()).toEqual({ provider: "database" });
    expect(stored).toEqual({ storageProvider: "database", objectKey: null, data: buffer });
  });

  it("fails closed when R2 is selected but credentials are incomplete", () => {
    vi.stubEnv("CORPORATE_RECEIPT_STORAGE_PROVIDER", "r2");
    vi.stubEnv("CLOUDFLARE_R2_ACCOUNT_ID", "account-test");
    expect(() => getReceiptStorageConfig()).toThrow(/not fully configured/);
  });

  it("uploads to a private tenant-scoped R2 key with a SigV4 authorization header", async () => {
    for (const [key, value] of Object.entries(r2Env)) vi.stubEnv(key, value);
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const buffer = Buffer.from("validated image bytes");

    const stored = await putReceiptObject({
      organizationId: "org-1", expenseId: "expense-1", buffer, mimeType: "image/png",
    });

    expect(stored).toMatchObject({ storageProvider: "r2", data: null });
    expect(stored.objectKey).toMatch(/^corporate\/org-1\/expenses\/expense-1\//);
    const [url, options] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/private-receipts/corporate/org-1/expenses/expense-1/");
    expect(options.method).toBe("PUT");
    expect(options.headers.Authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=test-access-key\//);
    expect(options.headers["content-type"]).toBe("image/png");
    expect(options.headers["x-amz-content-sha256"]).toBe(createHash("sha256").update(buffer).digest("hex"));
  });

  it("downloads R2 bytes through the authenticated server adapter and verifies integrity", async () => {
    for (const [key, value] of Object.entries(r2Env)) vi.stubEnv(key, value);
    const buffer = Buffer.from("private receipt image bytes");
    const fetchMock = vi.fn().mockResolvedValue(new Response(buffer, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await getReceiptObject({
      storageProvider: "r2",
      objectKey: "corporate/org-1/expenses/expense-1/123e4567-e89b-12d3-a456-426614174000",
      sizeBytes: buffer.length,
      sha256: createHash("sha256").update(buffer).digest("hex"),
    });

    expect(result).toEqual(buffer);
    expect(fetchMock.mock.calls[0][1].method).toBe("GET");
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toMatch(/^AWS4-HMAC-SHA256/);
  });

  it("rejects corrupted or truncated object data", async () => {
    for (const [key, value] of Object.entries(r2Env)) vi.stubEnv(key, value);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(Buffer.from("corrupt"), { status: 200 })));

    await expect(getReceiptObject({
      storageProvider: "r2",
      objectKey: "corporate/org-1/expenses/expense-1/123e4567-e89b-12d3-a456-426614174000",
      sizeBytes: 99,
      sha256: "0".repeat(64),
    })).rejects.toThrow(/integrity verification failed/);
  });

  it("fails closed instead of claiming cleanup when R2 is not configured", async () => {
    vi.stubEnv("CORPORATE_RECEIPT_STORAGE_PROVIDER", "database");

    await expect(deleteReceiptObject(
      "corporate/org-1/expenses/expense-1/123e4567-e89b-12d3-a456-426614174000",
    )).rejects.toMatchObject({ code: "RECEIPT_STORAGE_UNAVAILABLE", status: 503 });
  });

  it("deletes an R2 object with a signed request", async () => {
    for (const [key, value] of Object.entries(r2Env)) vi.stubEnv(key, value);
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    await deleteReceiptObject("corporate/org-1/expenses/expense-1/123e4567-e89b-12d3-a456-426614174000");

    expect(fetchMock.mock.calls[0][1].method).toBe("DELETE");
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toMatch(/^AWS4-HMAC-SHA256/);
  });
});

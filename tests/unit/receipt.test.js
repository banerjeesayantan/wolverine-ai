import { describe, it, expect } from "vitest";
import { parseReceiptResponse } from "@/lib/ai/receipt-parser";
import { detectImageMime, validateReceiptUpload, MAX_RECEIPT_BYTES } from "@/lib/security/file-validation";

const now = new Date("2026-12-18T10:00:00Z");

describe("parseReceiptResponse (AI output is untrusted)", () => {
  it("parses clean and fenced JSON", () => {
    const json = '{"amount": 42.5, "date": "2026-12-10", "description": "Lunch", "merchantName": "Cafe", "category": "food"}';
    expect(parseReceiptResponse(json, now).amount).toBe(42.5);
    const fenced = parseReceiptResponse("```json\n" + json + "\n```", now);
    expect(fenced.category).toBe("food");
    expect(fenced.date.toISOString().slice(0, 10)).toBe("2026-12-10");
  });
  it("rounds to 2dp and strips currency symbols", () => {
    expect(parseReceiptResponse('{"amount":"$1,234.567"}', now).amount).toBe(1234.57);
  });
  it("falls back to other-expense for unknown categories", () => {
    expect(parseReceiptResponse('{"amount":5,"category":"crypto-yolo"}', now).category).toBe("other-expense");
  });
  it("replaces future or invalid dates with today", () => {
    expect(parseReceiptResponse('{"amount":5,"date":"2031-01-01"}', now).date).toEqual(now);
    expect(parseReceiptResponse('{"amount":5,"date":"garbage"}', now).date).toEqual(now);
  });
  it.each([
    ["empty object", "{}"], ["prose", "Sorry, I can't"], ["bad json", "{amount: }"],
    ["zero", '{"amount":0}'], ["negative", '{"amount":-3}'], ["nan", '{"amount":"abc"}'], ["huge", "{\"amount\":1e15}"], ["exponent string", "{\"amount\":\"1e3\"}"],
  ])("rejects %s", (_n, text) => expect(() => parseReceiptResponse(text, now)).toThrow());
});

describe("receipt upload validation", () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  const mk = (buf, size) => ({ size: size ?? buf.length, arrayBuffer: async () => buf });
  it("detects image types by magic bytes, not by claimed MIME", () => {
    expect(detectImageMime(png)).toBe("image/png");
    expect(detectImageMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(detectImageMime(Buffer.from("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(detectImageMime(Buffer.from("<script>alert(1)</script>"))).toBeNull();
  });
  it("accepts a valid image", async () => expect((await validateReceiptUpload(mk(png))).mimeType).toBe("image/png"));
  it("rejects non-images, oversize, empty and missing files", async () => {
    await expect(validateReceiptUpload(mk(Buffer.from("%PDF-1.4")))).rejects.toThrow(/JPEG, PNG or WebP/);
    await expect(validateReceiptUpload(mk(png, MAX_RECEIPT_BYTES + 1))).rejects.toThrow(/5MB/);
    await expect(validateReceiptUpload(mk(Buffer.alloc(0)))).rejects.toThrow();
    await expect(validateReceiptUpload(null)).rejects.toThrow();
  });
});

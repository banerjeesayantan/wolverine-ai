import { ValidationError } from "@/lib/errors";

export const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;

/** Detect image type from magic bytes; never trust the client-supplied MIME type. */
export function detectImageMime(buf) {
  const b = Buffer.from(buf);
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.length >= 12 && b.subarray(0, 4).toString("ascii") === "RIFF" && b.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  return null;
}

export async function validateReceiptUpload(file) {
  if (!file || typeof file.arrayBuffer !== "function") throw new ValidationError("A receipt image is required");
  if (typeof file.size === "number" && file.size > MAX_RECEIPT_BYTES) {
    throw new ValidationError("Receipt image must be 5MB or smaller");
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.length === 0) throw new ValidationError("Receipt image is empty");
  if (buffer.length > MAX_RECEIPT_BYTES) throw new ValidationError("Receipt image must be 5MB or smaller");
  const mimeType = detectImageMime(buffer);
  if (!mimeType) throw new ValidationError("Only JPEG, PNG or WebP images are supported");
  return { buffer, mimeType };
}

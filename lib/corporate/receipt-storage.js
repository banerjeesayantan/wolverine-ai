import { createHash, createHmac, randomUUID } from "node:crypto";
import { AppError } from "@/lib/errors";
import { MAX_RECEIPT_BYTES } from "@/lib/security/file-validation";

const R2_REGION = "auto";

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function hmac(key, value, encoding) {
  return createHmac("sha256", key).update(value).digest(encoding);
}

function awsEncode(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, (character) =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

export function getReceiptStorageConfig() {
  const provider = (process.env.CORPORATE_RECEIPT_STORAGE_PROVIDER || "database").toLowerCase();
  if (provider === "database") return { provider };
  if (provider !== "r2") {
    throw new AppError("Corporate receipt storage provider is invalid.", "RECEIPT_STORAGE_UNAVAILABLE", 503);
  }

  const { CLOUDFLARE_R2_ACCOUNT_ID: accountId, CLOUDFLARE_R2_BUCKET: bucket,
    CLOUDFLARE_R2_ACCESS_KEY_ID: accessKeyId, CLOUDFLARE_R2_SECRET_ACCESS_KEY: secretAccessKey } = process.env;
  if (![accountId, bucket, accessKeyId, secretAccessKey].every((value) => typeof value === "string" && value.trim())) {
    throw new AppError("Private receipt object storage is not fully configured.", "RECEIPT_STORAGE_UNAVAILABLE", 503);
  }
  return {
    provider,
    bucket,
    accessKeyId,
    secretAccessKey,
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
  };
}

function signedHeaders({ method, url, body, contentType, config, now = new Date() }) {
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const shortDate = amzDate.slice(0, 8);
  const host = url.host;
  const payloadHash = sha256(body || Buffer.alloc(0));
  const headers = {
    host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    ...(contentType ? { "content-type": contentType } : {}),
  };
  const names = Object.keys(headers).sort();
  const canonicalHeaders = names.map((name) => `${name}:${headers[name].trim()}\n`).join("");
  const signedNames = names.join(";");
  const canonicalRequest = [
    method,
    url.pathname,
    url.searchParams.toString(),
    canonicalHeaders,
    signedNames,
    payloadHash,
  ].join("\n");
  const scope = `${shortDate}/${R2_REGION}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    sha256(canonicalRequest),
  ].join("\n");
  const dateKey = hmac(`AWS4${config.secretAccessKey}`, shortDate);
  const regionKey = hmac(dateKey, R2_REGION);
  const serviceKey = hmac(regionKey, "s3");
  const signingKey = hmac(serviceKey, "aws4_request");
  const signature = hmac(signingKey, stringToSign, "hex");
  return {
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    ...(contentType ? { "content-type": contentType } : {}),
    Authorization: `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, SignedHeaders=${signedNames}, Signature=${signature}`,
  };
}

async function r2Request(method, objectKey, body, contentType, config) {
  if (!/^corporate\/[A-Za-z0-9_-]+\/expenses\/[A-Za-z0-9_-]+\/[0-9a-f-]{36}$/.test(objectKey)) {
    throw new AppError("Receipt object key is invalid.", "RECEIPT_STORAGE_UNAVAILABLE", 503);
  }
  const path = `/${awsEncode(config.bucket)}/${objectKey.split("/").map(awsEncode).join("/")}`;
  const url = new URL(path, config.endpoint);
  const headers = signedHeaders({ method, url, body, contentType, config });
  let response;
  try {
    response = await fetch(url, {
      method,
      headers,
      signal: AbortSignal.timeout(15_000),
      ...(body ? { body } : {}),
    });
  } catch {
    throw new AppError("Private receipt object storage is unavailable.", "RECEIPT_STORAGE_UNAVAILABLE", 503);
  }
  if (!response.ok) {
    // Do not expose provider response bodies, credentials, or bucket details.
    throw new AppError("Private receipt object storage request failed.", "RECEIPT_STORAGE_UNAVAILABLE", 503);
  }
  return response;
}

export async function putReceiptObject({ organizationId, expenseId, buffer, mimeType }) {
  const config = getReceiptStorageConfig();
  if (config.provider === "database") {
    return { storageProvider: "database", objectKey: null, data: buffer };
  }
  if (!Buffer.isBuffer(buffer) || buffer.length < 1 || buffer.length > MAX_RECEIPT_BYTES) {
    throw new AppError("Receipt payload is outside the allowed size.", "INVALID_RECEIPT", 400);
  }
  const objectKey = `corporate/${organizationId}/expenses/${expenseId}/${randomUUID()}`;
  await r2Request("PUT", objectKey, buffer, mimeType, config);
  return { storageProvider: "r2", objectKey, data: null };
}

export async function getReceiptObject(receipt) {
  if (receipt.storageProvider === "database") {
    if (!receipt.data) throw new AppError("Receipt content is unavailable.", "RECEIPT_STORAGE_UNAVAILABLE", 503);
    const data = Buffer.from(receipt.data);
    if (sha256(data) !== receipt.sha256) throw new AppError("Receipt integrity verification failed.", "RECEIPT_INTEGRITY_FAILED", 500);
    return data;
  }
  if (receipt.storageProvider !== "r2" || !receipt.objectKey) {
    throw new AppError("Receipt storage metadata is invalid.", "RECEIPT_STORAGE_UNAVAILABLE", 503);
  }
  const config = getReceiptStorageConfig();
  if (config.provider !== "r2") {
    throw new AppError("Receipt object storage is not configured.", "RECEIPT_STORAGE_UNAVAILABLE", 503);
  }
  const response = await r2Request("GET", receipt.objectKey, null, null, config);
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_RECEIPT_BYTES) {
    throw new AppError("Receipt object exceeds the permitted size.", "RECEIPT_INTEGRITY_FAILED", 500);
  }
  const chunks = [];
  let totalBytes = 0;
  if (response.body) {
    for await (const chunk of response.body) {
      const bytes = Buffer.from(chunk);
      totalBytes += bytes.length;
      if (totalBytes > MAX_RECEIPT_BYTES) {
        throw new AppError("Receipt object exceeds the permitted size.", "RECEIPT_INTEGRITY_FAILED", 500);
      }
      chunks.push(bytes);
    }
  }
  const data = Buffer.concat(chunks, totalBytes);
  if (data.length !== receipt.sizeBytes || sha256(data) !== receipt.sha256) {
    throw new AppError("Receipt integrity verification failed.", "RECEIPT_INTEGRITY_FAILED", 500);
  }
  return data;
}

export async function deleteReceiptObject(objectKey) {
  if (!objectKey) return;
  const config = getReceiptStorageConfig();
  if (config.provider !== "r2") {
    throw new AppError("Receipt object storage is not configured for cleanup.", "RECEIPT_STORAGE_UNAVAILABLE", 503);
  }
  await r2Request("DELETE", objectKey, null, null, config);
}

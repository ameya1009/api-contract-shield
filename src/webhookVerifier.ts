import crypto from "node:crypto";
import type {
  SignedWebhook,
  WebhookFixture,
  WebhookSignOptions,
  WebhookVerifyOptions,
  WebhookVerifyResult,
} from "./types.ts";

export const DEFAULT_MAX_SKEW_SEC = 300;

export function timingSafeEqualHex(expectedHex: string, actualHex: string): boolean {
  const expectedBuf = Buffer.from(expectedHex.toLowerCase(), "utf8");
  const actualBuf = Buffer.from(actualHex.toLowerCase(), "utf8");
  if (Buffer.byteLength(expectedBuf) !== Buffer.byteLength(actualBuf)) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export function signWebhookPayload(options: WebhookSignOptions): SignedWebhook {
  if (!options.secret) {
    throw new Error("Webhook secret must be a non-empty string");
  }
  const timestampSec =
    options.timestampSec !== undefined
      ? Math.trunc(options.timestampSec)
      : Math.floor(Date.now() / 1000);
  const rawPayload =
    typeof options.payload === "string"
      ? options.payload
      : options.payload.toString("utf8");
  const signedMessage = `${timestampSec}.${rawPayload}`;
  const signatureHex = crypto
    .createHmac("sha256", options.secret)
    .update(signedMessage, "utf8")
    .digest("hex");

  return {
    payload: rawPayload,
    timestampSec,
    signatureHex,
    signatureHeader: `t=${timestampSec},v1=${signatureHex}`,
  };
}

interface ParsedSignatureHeader {
  timestampSec?: number;
  signatures: string[];
}

export function parseSignatureHeader(header: string): ParsedSignatureHeader {
  const trimmed = header.trim();
  if (!trimmed) {
    return { signatures: [] };
  }

  // Raw hex signature without key=value pairs
  if (!trimmed.includes("=")) {
    return { signatures: [trimmed] };
  }

  let timestampSec: number | undefined;
  const signatures: string[] = [];

  for (const part of trimmed.split(",")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const key = part.slice(0, eqIndex).trim();
    const val = part.slice(eqIndex + 1).trim();
    if (key === "t") {
      if (/^-?\d+$/.test(val)) {
        timestampSec = Number.parseInt(val, 10);
      }
    } else if (key === "v1" && val.length > 0) {
      signatures.push(val);
    }
  }

  return { timestampSec, signatures };
}

export function verifyWebhookSignature(
  options: WebhookVerifyOptions,
): WebhookVerifyResult {
  if (!options.secret) {
    return { valid: false, reason: "Missing webhook secret" };
  }

  const parsed = parseSignatureHeader(options.signatureHeader);
  const timestampSec = parsed.timestampSec ?? options.timestampSec;
  if (timestampSec === undefined || !Number.isFinite(timestampSec)) {
    return { valid: false, reason: "Missing or invalid signature timestamp" };
  }

  if (parsed.signatures.length === 0) {
    return {
      valid: false,
      reason: "Missing v1 signature in signature header",
      timestampSec,
    };
  }

  const maxSkewSec = options.maxSkewSec ?? DEFAULT_MAX_SKEW_SEC;
  const nowSec =
    options.nowSec !== undefined
      ? Math.trunc(options.nowSec)
      : Math.floor(Date.now() / 1000);
  const skewSec = Math.abs(nowSec - timestampSec);

  if (Number.isFinite(maxSkewSec) && skewSec > maxSkewSec) {
    return {
      valid: false,
      reason: `Webhook timestamp skew (${skewSec}s) exceeds maxSkewSec (${maxSkewSec}s)`,
      timestampSec,
      skewSec,
    };
  }

  const rawPayload =
    typeof options.payload === "string"
      ? options.payload
      : options.payload.toString("utf8");
  const expectedHex = crypto
    .createHmac("sha256", options.secret)
    .update(`${timestampSec}.${rawPayload}`, "utf8")
    .digest("hex");

  const matched = parsed.signatures.some((candidate) =>
    timingSafeEqualHex(expectedHex, candidate),
  );

  if (!matched) {
    return {
      valid: false,
      reason: "HMAC-SHA256 signature mismatch",
      timestampSec,
      skewSec,
    };
  }

  return {
    valid: true,
    timestampSec,
    skewSec,
  };
}

export function createSignedWebhookFixture(
  eventType: string,
  data: Record<string, unknown>,
  secret: string,
  timestampSec?: number,
): WebhookFixture {
  const ts =
    timestampSec !== undefined
      ? Math.trunc(timestampSec)
      : Math.floor(Date.now() / 1000);
  const payload = JSON.stringify({
    id: `evt_${ts}_${eventType.replace(/[^a-zA-Z0-9_-]/g, "_")}`,
    type: eventType,
    createdAt: ts,
    data,
  });
  const signed = signWebhookPayload({ payload, secret, timestampSec: ts });
  return {
    payload: signed.payload,
    timestampSec: signed.timestampSec,
    signatureHex: signed.signatureHex,
    signatureHeader: signed.signatureHeader,
    headers: {
      "content-type": "application/json",
      "x-webhook-signature": signed.signatureHeader,
    },
  };
}

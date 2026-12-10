// Signature scheme shared by both directions (Convex -> n8n and n8n -> Convex):
//   X-LendLoop-Timestamp: unix seconds
//   X-LendLoop-Signature: v1=<hex HMAC-SHA256(secret, `${timestamp}.${rawBody}`)>
// Each direction uses its own secret, so a leaked n8n-side key cannot forge
// events that n8n would trust and vice versa.

export const SIGNATURE_HEADER = "X-LendLoop-Signature";
export const TIMESTAMP_HEADER = "X-LendLoop-Timestamp";
export const EVENT_ID_HEADER = "X-LendLoop-Event-Id";
export const MAX_CLOCK_SKEW_SECONDS = 300;

const encoder = new TextEncoder();

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function signPayload(
  secret: string,
  timestamp: string,
  rawBody: string,
): Promise<string> {
  return `v1=${await hmacHex(secret, `${timestamp}.${rawBody}`)}`;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export type VerifyResult = { ok: true } | { ok: false; reason: string };

export async function verifySignature(params: {
  secret: string;
  timestamp: string | null;
  signature: string | null;
  rawBody: string;
  nowSeconds?: number;
}): Promise<VerifyResult> {
  const { secret, timestamp, signature, rawBody } = params;
  if (!timestamp || !signature) return { ok: false, reason: "missing signature headers" };
  if (!/^\d{1,12}$/.test(timestamp)) return { ok: false, reason: "malformed timestamp" };

  const now = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > MAX_CLOCK_SKEW_SECONDS) {
    return { ok: false, reason: "timestamp outside allowed window" };
  }

  const expected = await signPayload(secret, timestamp, rawBody);
  return constantTimeEqual(expected, signature)
    ? { ok: true }
    : { ok: false, reason: "signature mismatch" };
}

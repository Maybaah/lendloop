import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction, type ActionCtx } from "./_generated/server";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verifySignature } from "./lib/hmac";

const MAX_BODY_BYTES = 16 * 1024;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

type Verified = { ok: true; body: Record<string, unknown> } | { ok: false; response: Response };

// Every n8n -> Convex call is a POST whose JSON body names the action it is for,
// so a captured signature for one endpoint cannot be replayed against another.
async function verifyN8nRequest(request: Request, action: string): Promise<Verified> {
  const secret = process.env.N8N_TO_CONVEX_HMAC_SECRET;
  if (!secret) {
    console.error("N8N_TO_CONVEX_HMAC_SECRET is not set; rejecting n8n request");
    return { ok: false, response: json(503, { error: "integration not configured" }) };
  }

  const rawBody = await request.text();
  if (rawBody.length > MAX_BODY_BYTES) {
    return { ok: false, response: json(413, { error: "payload too large" }) };
  }

  const result = await verifySignature({
    secret,
    timestamp: request.headers.get(TIMESTAMP_HEADER),
    signature: request.headers.get(SIGNATURE_HEADER),
    rawBody,
  });
  if (!result.ok) {
    console.warn(`Rejected n8n request for ${action}: ${result.reason}`);
    return { ok: false, response: json(401, { error: "invalid signature" }) };
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return { ok: false, response: json(400, { error: "invalid JSON" }) };
  }
  if (typeof body !== "object" || body === null || (body as { action?: unknown }).action !== action) {
    return { ok: false, response: json(400, { error: "action mismatch" }) };
  }
  return { ok: true, body: body as Record<string, unknown> };
}

function str(value: unknown, max = 500): string | undefined {
  return typeof value === "string" && value.length > 0 ? value.slice(0, max) : undefined;
}

const overdueLoans = httpAction(async (ctx: ActionCtx, request) => {
  const verified = await verifyN8nRequest(request, "overdue.list");
  if (!verified.ok) return verified.response;
  return json(200, await ctx.runQuery(internal.automation.overdueLoans, {}));
});

const reminderStatus = httpAction(async (ctx, request) => {
  const verified = await verifyN8nRequest(request, "reminder.status");
  if (!verified.ok) return verified.response;
  const { body } = verified;

  const loanId = str(body.loanId, 64);
  const reminderKey = str(body.reminderKey, 128);
  const status = body.status;
  if (!loanId || !reminderKey || (status !== "sent" && status !== "failed")) {
    return json(400, { error: "loanId, reminderKey and status (sent|failed) are required" });
  }

  const result = await ctx.runMutation(internal.automation.recordReminderStatus, {
    loanId,
    reminderKey,
    status,
    detail: str(body.detail, 300),
  });
  return result.ok ? json(200, result) : json(422, result);
});

const workflowError = httpAction(async (ctx, request) => {
  const verified = await verifyN8nRequest(request, "workflow.error");
  if (!verified.ok) return verified.response;
  const { body } = verified;

  const executionId = str(body.executionId, 100);
  const workflowName = str(body.workflowName, 100);
  if (!executionId || !workflowName) {
    return json(400, { error: "executionId and workflowName are required" });
  }
  const result = await ctx.runMutation(internal.automation.recordWorkflowError, {
    executionId,
    workflowName,
    message: str(body.message, 300) ?? "unknown error",
    loanId: str(body.loanId, 64),
  });
  return json(200, result);
});

const http = httpRouter();
http.route({ path: "/n8n/overdue-loans", method: "POST", handler: overdueLoans });
http.route({ path: "/n8n/reminder-status", method: "POST", handler: reminderStatus });
http.route({ path: "/n8n/workflow-error", method: "POST", handler: workflowError });

export default http;

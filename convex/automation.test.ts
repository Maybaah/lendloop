import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { MAX_DELIVERY_ATTEMPTS } from "./automation";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, signPayload, verifySignature } from "./lib/hmac";
import { drill, isoDay, setup, signIn, type TestConvex } from "./test.utils";

const N8N_SECRET = "n8n-to-convex-test-secret";
const CONVEX_SECRET = "convex-to-n8n-test-secret";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("N8N_TO_CONVEX_HMAC_SECRET", N8N_SECRET);
  vi.stubEnv("CONVEX_TO_N8N_HMAC_SECRET", CONVEX_SECRET);
  vi.stubEnv("N8N_REQUEST_WEBHOOK_URL", "https://n8n.test/webhook/lendloop-loan-events");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function signedPost(t: TestConvex, path: string, payload: unknown, secret = N8N_SECRET) {
  const body = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  return await t.fetch(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      [TIMESTAMP_HEADER]: timestamp,
      [SIGNATURE_HEADER]: await signPayload(secret, timestamp, body),
    },
    body,
  });
}

async function overdueLoan(t: TestConvex) {
  const { userId: ownerId } = await signIn(t, "Alice");
  const { userId: borrowerId } = await signIn(t, "Bob");
  return await t.run(async (ctx) => {
    const toolId = await ctx.db.insert("tools", { ownerId, ...drill });
    return await ctx.db.insert("loans", {
      toolId,
      ownerId,
      borrowerId,
      startDate: isoDay(-5),
      endDate: isoDay(-2),
      status: "approved",
    });
  });
}

describe("hmac", () => {
  test("accepts a valid signature and rejects tampering or stale timestamps", async () => {
    const now = 1_800_000_000;
    const signature = await signPayload("s3cret", String(now), '{"a":1}');
    const base = { secret: "s3cret", timestamp: String(now), signature, nowSeconds: now };

    expect(await verifySignature({ ...base, rawBody: '{"a":1}' })).toEqual({ ok: true });
    expect((await verifySignature({ ...base, rawBody: '{"a":2}' })).ok).toBe(false);
    expect((await verifySignature({ ...base, rawBody: '{"a":1}', secret: "other" })).ok).toBe(false);
    expect((await verifySignature({ ...base, rawBody: '{"a":1}', nowSeconds: now + 301 })).ok).toBe(false);
    expect((await verifySignature({ ...base, rawBody: '{"a":1}', signature: null })).ok).toBe(false);
  });
});

describe("n8n -> Convex endpoints", () => {
  test("rejects unsigned, wrongly signed and wrong-action requests", async () => {
    const t = setup();
    const unsigned = await t.fetch("/n8n/overdue-loans", {
      method: "POST",
      body: JSON.stringify({ action: "overdue.list" }),
    });
    expect(unsigned.status).toBe(401);

    const forged = await signedPost(t, "/n8n/overdue-loans", { action: "overdue.list" }, "wrong");
    expect(forged.status).toBe(401);

    const replayedElsewhere = await signedPost(t, "/n8n/reminder-status", { action: "overdue.list" });
    expect(replayedElsewhere.status).toBe(400);
  });

  test("lists overdue loans with only the fields a reminder needs", async () => {
    const t = setup();
    const loanId = await overdueLoan(t);

    const res = await signedPost(t, "/n8n/overdue-loans", { action: "overdue.list" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.loans).toHaveLength(1);
    expect(body.loans[0]).toEqual({
      loanId,
      reminderKey: `overdue:${loanId}:${isoDay(0)}`,
      toolName: drill.name,
      endDate: isoDay(-2),
      daysOverdue: 2,
      borrower: { id: expect.any(String), name: "Bob", email: "bob@example.com" },
    });
  });

  test("reminder write-back is idempotent and hides reminded loans for the day", async () => {
    const t = setup();
    const loanId = await overdueLoan(t);
    const reminderKey = `overdue:${loanId}:${isoDay(0)}`;
    const writeBack = { action: "reminder.status", loanId, reminderKey, status: "sent" };

    expect((await signedPost(t, "/n8n/reminder-status", writeBack)).status).toBe(200);
    const retry = await signedPost(t, "/n8n/reminder-status", writeBack);
    expect(await retry.json()).toMatchObject({ ok: true, duplicate: true });

    const events = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(events.filter((e) => e.kind === "overdue_reminder")).toHaveLength(1);

    const list = await (await signedPost(t, "/n8n/overdue-loans", { action: "overdue.list" })).json();
    expect(list.loans).toHaveLength(0);
  });

  test("rejects a reminder key that belongs to a different loan", async () => {
    const t = setup();
    const loanId = await overdueLoan(t);
    const res = await signedPost(t, "/n8n/reminder-status", {
      action: "reminder.status",
      loanId,
      reminderKey: `overdue:someotherid:${isoDay(0)}`,
      status: "sent",
    });
    expect(res.status).toBe(422);
  });

  test("records workflow errors once per execution", async () => {
    const t = setup();
    const payload = { action: "workflow.error", executionId: "42", workflowName: "Overdue reminders", message: "boom" };
    await signedPost(t, "/n8n/workflow-error", payload);
    await signedPost(t, "/n8n/workflow-error", payload);
    const failures = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ kind: "workflow_error", status: "failed" });
  });
});

describe("Convex -> n8n notifications", () => {
  async function requestLoan(t: TestConvex) {
    const { as: alice } = await signIn(t, "Alice");
    const { as: bob } = await signIn(t, "Bob");
    const toolId = await alice.mutation(api.tools.create, drill);
    return await bob.mutation(api.loans.request, { toolId, startDate: isoDay(1), endDate: isoDay(2) });
  }

  test("sends a signed, minimal payload to the owner on a new request", async () => {
    const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
      async () => new Response("ok", { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const t = setup();
    const loanId = await requestLoan(t);
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0];
    const headers = init.headers as Record<string, string>;
    const body = init.body as string;
    const verified = await verifySignature({
      secret: CONVEX_SECRET,
      timestamp: headers[TIMESTAMP_HEADER],
      signature: headers[SIGNATURE_HEADER],
      rawBody: body,
    });
    expect(verified.ok).toBe(true);

    const payload = JSON.parse(body);
    expect(payload.eventType).toBe("loan.requested");
    expect(payload.recipient.name).toBe("Alice");
    expect(Object.keys(payload.loan).sort()).toEqual(["endDate", "id", "startDate", "toolName"]);

    const [event] = await t.run((ctx) =>
      ctx.db.query("automationEvents").withIndex("by_loan", (q) => q.eq("loanId", loanId)).collect(),
    );
    expect(event).toMatchObject({ status: "sent", attempts: 1 });
  });

  test("retries with backoff, then marks the delivery failed", async () => {
    const fetchMock = vi.fn(async () => new Response("down", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    const t = setup();
    await requestLoan(t);
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(fetchMock).toHaveBeenCalledTimes(MAX_DELIVERY_ATTEMPTS);
    const [event] = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(event).toMatchObject({ status: "failed", attempts: MAX_DELIVERY_ATTEMPTS });
    expect(event.detail).toContain("503");
  });

  test("is skipped, not failed, when n8n is not configured", async () => {
    vi.stubEnv("N8N_REQUEST_WEBHOOK_URL", "");
    const t = setup();
    await requestLoan(t);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const [event] = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(event.status).toBe("skipped");
  });
});

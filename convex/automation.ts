import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  query,
  type MutationCtx,
} from "./_generated/server";
import { requireAdmin } from "./lib/auth";
import { daysBetween, todayUtc } from "./lib/dates";
import { EVENT_ID_HEADER, SIGNATURE_HEADER, TIMESTAMP_HEADER, signPayload } from "./lib/hmac";

export type LoanEventType =
  | "loan.requested"
  | "loan.approved"
  | "loan.declined"
  | "loan.cancelled"
  | "loan.returned";

export const MAX_DELIVERY_ATTEMPTS = 5;
const BASE_RETRY_DELAY_MS = 30_000;
const DELIVERY_TIMEOUT_MS = 10_000;

export function retryDelayMs(attempt: number): number {
  return BASE_RETRY_DELAY_MS * 4 ** (attempt - 1);
}

function recipientFor(loan: Doc<"loans">, eventType: LoanEventType): Id<"users"> {
  return eventType === "loan.requested" || eventType === "loan.cancelled"
    ? loan.ownerId
    : loan.borrowerId;
}

// Called inside the same mutation that changes the loan, so the outbox row is
// committed atomically with the state change and is never lost.
export async function enqueueNotification(
  ctx: MutationCtx,
  loan: Doc<"loans">,
  eventType: LoanEventType,
): Promise<void> {
  const idempotencyKey = `notify:${loan._id}:${eventType}`;
  const existing = await ctx.db
    .query("automationEvents")
    .withIndex("by_key", (q) => q.eq("idempotencyKey", idempotencyKey))
    .unique();
  if (existing) return;

  const eventId = await ctx.db.insert("automationEvents", {
    kind: "request_notification",
    loanId: loan._id,
    eventType,
    recipientId: recipientFor(loan, eventType),
    idempotencyKey,
    status: "pending",
    attempts: 0,
    updatedAt: Date.now(),
  });
  await ctx.scheduler.runAfter(0, internal.automation.deliverNotification, { eventId });
}

// Payload is built at send time from IDs, so no personal data sits in the outbox.
// It carries only what the notification needs: who to notify, about which tool, which dates.
export const notificationJob = internalQuery({
  args: { eventId: v.id("automationEvents") },
  handler: async (ctx, { eventId }) => {
    const event = await ctx.db.get(eventId);
    if (!event || event.kind !== "request_notification" || !event.loanId || !event.recipientId) {
      return null;
    }
    const loan = await ctx.db.get(event.loanId);
    const recipient = await ctx.db.get(event.recipientId);
    if (!loan || !recipient) return null;
    const tool = await ctx.db.get(loan.toolId);
    return {
      status: event.status,
      payload: {
        eventId: event._id,
        eventType: event.eventType,
        occurredAt: new Date(event._creationTime).toISOString(),
        loan: {
          id: loan._id,
          toolName: tool?.name ?? "a tool",
          startDate: loan.startDate,
          endDate: loan.endDate,
        },
        recipient: { id: recipient._id, name: recipient.name, email: recipient.email ?? null },
      },
    };
  },
});

export const recordDeliveryResult = internalMutation({
  args: {
    eventId: v.id("automationEvents"),
    outcome: v.union(v.literal("sent"), v.literal("failed"), v.literal("skipped")),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, { eventId, outcome, detail }) => {
    const event = await ctx.db.get(eventId);
    if (!event || event.status === "sent") return;
    const attempts = event.attempts + 1;

    if (outcome !== "failed") {
      await ctx.db.patch(eventId, { status: outcome, attempts, detail, updatedAt: Date.now() });
      return;
    }

    if (attempts < MAX_DELIVERY_ATTEMPTS) {
      await ctx.db.patch(eventId, { status: "retrying", attempts, detail, updatedAt: Date.now() });
      await ctx.scheduler.runAfter(retryDelayMs(attempts), internal.automation.deliverNotification, {
        eventId,
      });
    } else {
      console.error(`Notification ${eventId} failed after ${attempts} attempts: ${detail}`);
      await ctx.db.patch(eventId, { status: "failed", attempts, detail, updatedAt: Date.now() });
    }
  },
});

export const deliverNotification = internalAction({
  args: { eventId: v.id("automationEvents") },
  handler: async (ctx, { eventId }) => {
    const job = await ctx.runQuery(internal.automation.notificationJob, { eventId });
    if (!job || job.status === "sent" || job.status === "skipped") return;

    const url = process.env.N8N_REQUEST_WEBHOOK_URL;
    const secret = process.env.CONVEX_TO_N8N_HMAC_SECRET;
    if (!url || !secret) {
      await ctx.runMutation(internal.automation.recordDeliveryResult, {
        eventId,
        outcome: "skipped",
        detail: "n8n webhook not configured",
      });
      return;
    }

    const body = JSON.stringify(job.payload);
    const timestamp = Math.floor(Date.now() / 1000).toString();
    let detail: string;
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          [TIMESTAMP_HEADER]: timestamp,
          [SIGNATURE_HEADER]: await signPayload(secret, timestamp, body),
          [EVENT_ID_HEADER]: eventId,
        },
        body,
        signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
      });
      if (response.ok) {
        await ctx.runMutation(internal.automation.recordDeliveryResult, { eventId, outcome: "sent" });
        return;
      }
      detail = `n8n responded HTTP ${response.status}`;
    } catch (error) {
      detail = `request failed: ${error instanceof Error ? error.message : String(error)}`;
    }
    await ctx.runMutation(internal.automation.recordDeliveryResult, {
      eventId,
      outcome: "failed",
      detail: detail.slice(0, 300),
    });
  },
});

export const overdueLoans = internalQuery({
  args: {},
  handler: async (ctx) => {
    const today = todayUtc();
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_and_end", (q) => q.eq("status", "approved").lt("endDate", today))
      .take(500);

    const result = [];
    for (const loan of loans) {
      const reminderKey = `overdue:${loan._id}:${today}`;
      const already = await ctx.db
        .query("automationEvents")
        .withIndex("by_key", (q) => q.eq("idempotencyKey", reminderKey))
        .unique();
      if (already?.status === "sent") continue;

      const [borrower, tool] = await Promise.all([ctx.db.get(loan.borrowerId), ctx.db.get(loan.toolId)]);
      if (!borrower) continue;
      result.push({
        loanId: loan._id,
        reminderKey,
        toolName: tool?.name ?? "a tool",
        endDate: loan.endDate,
        daysOverdue: daysBetween(loan.endDate, today),
        borrower: { id: borrower._id, name: borrower.name, email: borrower.email ?? null },
      });
    }
    return { asOf: today, loans: result };
  },
});

export const recordReminderStatus = internalMutation({
  args: {
    loanId: v.string(),
    reminderKey: v.string(),
    status: v.union(v.literal("sent"), v.literal("failed")),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const loanId = ctx.db.normalizeId("loans", args.loanId);
    if (!loanId || !(await ctx.db.get(loanId))) return { ok: false as const, error: "unknown loan" };
    if (!/^overdue:[^:]+:\d{4}-\d{2}-\d{2}$/.test(args.reminderKey) ||
        !args.reminderKey.startsWith(`overdue:${loanId}:`)) {
      return { ok: false as const, error: "reminderKey does not match loan" };
    }

    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("idempotencyKey", args.reminderKey))
      .unique();
    const detail = args.detail?.slice(0, 300);

    if (existing) {
      if (existing.status === "sent") return { ok: true as const, duplicate: true };
      await ctx.db.patch(existing._id, {
        status: args.status,
        attempts: existing.attempts + 1,
        detail,
        updatedAt: Date.now(),
      });
      return { ok: true as const, duplicate: false };
    }

    await ctx.db.insert("automationEvents", {
      kind: "overdue_reminder",
      loanId,
      eventType: "loan.overdue_reminder",
      idempotencyKey: args.reminderKey,
      status: args.status,
      attempts: 1,
      detail,
      updatedAt: Date.now(),
    });
    return { ok: true as const, duplicate: false };
  },
});

export const recordWorkflowError = internalMutation({
  args: {
    executionId: v.string(),
    workflowName: v.string(),
    message: v.string(),
    loanId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const idempotencyKey = `wferr:${args.executionId}`;
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("idempotencyKey", idempotencyKey))
      .unique();
    if (existing) return { ok: true, duplicate: true };

    const loanId = args.loanId ? ctx.db.normalizeId("loans", args.loanId) ?? undefined : undefined;
    await ctx.db.insert("automationEvents", {
      kind: "workflow_error",
      loanId,
      eventType: args.workflowName.slice(0, 100),
      idempotencyKey,
      status: "failed",
      attempts: 1,
      detail: args.message.slice(0, 300),
      updatedAt: Date.now(),
    });
    return { ok: true, duplicate: false };
  },
});

export const recentFailures = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const failed = await ctx.db
      .query("automationEvents")
      .withIndex("by_status", (q) => q.eq("status", "failed"))
      .order("desc")
      .take(25);
    return failed.map((e) => ({
      _id: e._id,
      kind: e.kind,
      eventType: e.eventType ?? null,
      loanId: e.loanId ?? null,
      attempts: e.attempts,
      detail: e.detail ?? null,
      at: e.updatedAt,
    }));
  },
});

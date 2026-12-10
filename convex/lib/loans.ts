import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { todayUtc } from "./dates";

export async function approvedLoansForTool(
  ctx: QueryCtx,
  toolId: Id<"tools">,
): Promise<Doc<"loans">[]> {
  const loans = await ctx.db
    .query("loans")
    .withIndex("by_tool", (q) => q.eq("toolId", toolId))
    .collect();
  return loans.filter((l) => l.status === "approved");
}

export function isOverdue(loan: Doc<"loans">, today: string = todayUtc()): boolean {
  return loan.status === "approved" && loan.endDate < today;
}

export function availabilityFrom(
  approved: Doc<"loans">[],
  today: string = todayUtc(),
): {
  status: "available" | "on_loan";
  bookedRanges: { startDate: string; endDate: string }[];
} {
  const onLoan = approved.some((l) => l.startDate <= today);
  const bookedRanges = approved
    .filter((l) => l.endDate >= today)
    .map(({ startDate, endDate }) => ({ startDate, endDate }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
  return { status: onLoan ? "on_loan" : "available", bookedRanges };
}

export async function recentActivity(ctx: QueryCtx, loanId: Id<"loans">, includeDetail: boolean) {
  const events = await ctx.db
    .query("automationEvents")
    .withIndex("by_loan", (q) => q.eq("loanId", loanId))
    .order("desc")
    .take(5);
  return events.map((e) => ({
    _id: e._id,
    kind: e.kind,
    eventType: e.eventType ?? null,
    status: e.status,
    attempts: e.attempts,
    detail: includeDetail ? e.detail ?? null : null,
    at: e.updatedAt,
  }));
}

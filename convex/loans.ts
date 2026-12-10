import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { enqueueNotification } from "./automation";
import { appError, requireAdmin, requireViewer } from "./lib/auth";
import { daysBetween, isIsoDate, rangesOverlap, todayUtc } from "./lib/dates";
import { approvedLoansForTool, isOverdue, recentActivity } from "./lib/loans";
import { LIMITS } from "./lib/validators";

async function getLoan(ctx: MutationCtx, loanId: Id<"loans">): Promise<Doc<"loans">> {
  const loan = await ctx.db.get(loanId);
  if (!loan) throw appError("NOT_FOUND", "Request not found.");
  return loan;
}

function validateRange(startDate: string, endDate: string) {
  if (!isIsoDate(startDate) || !isIsoDate(endDate)) {
    throw appError("INVALID_INPUT", "Dates must be valid YYYY-MM-DD values.");
  }
  const today = todayUtc();
  if (startDate < today) throw appError("INVALID_INPUT", "Start date cannot be in the past.");
  if (endDate < startDate) throw appError("INVALID_INPUT", "End date must be on or after the start date.");
  if (daysBetween(startDate, endDate) + 1 > LIMITS.maxLoanDays) {
    throw appError("INVALID_INPUT", `Loans can last at most ${LIMITS.maxLoanDays} days.`);
  }
  if (daysBetween(today, startDate) > LIMITS.maxAdvanceDays) {
    throw appError("INVALID_INPUT", `You can book at most ${LIMITS.maxAdvanceDays} days ahead.`);
  }
}

async function present(ctx: QueryCtx, loan: Doc<"loans">, today: string, includeDetail = false) {
  const [tool, owner, borrower, activity] = await Promise.all([
    ctx.db.get(loan.toolId),
    ctx.db.get(loan.ownerId),
    ctx.db.get(loan.borrowerId),
    recentActivity(ctx, loan._id, includeDetail),
  ]);
  return {
    _id: loan._id,
    _creationTime: loan._creationTime,
    startDate: loan.startDate,
    endDate: loan.endDate,
    status: loan.status,
    overdue: isOverdue(loan, today),
    returnedAt: loan.returnedAt ?? null,
    tool: {
      _id: loan.toolId,
      name: tool?.name ?? "Removed tool",
      category: tool?.category ?? "other",
      removed: !tool || tool.removedAt !== undefined,
    },
    owner: { name: owner?.name ?? "Neighbor", trustedLender: owner?.trustedLender ?? false },
    borrower: { name: borrower?.name ?? "Neighbor" },
    activity,
  };
}

export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const viewer = await requireViewer(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool || tool.removedAt !== undefined) throw appError("NOT_FOUND", "Tool not found.");
    if (tool.ownerId === viewer._id) throw appError("INVALID_INPUT", "You cannot borrow your own tool.");
    validateRange(startDate, endDate);

    const range = { startDate, endDate };
    const approved = await approvedLoansForTool(ctx, toolId);
    if (approved.some((l) => rangesOverlap(l, range))) {
      throw appError("CONFLICT", "The tool is already booked for some of those dates.");
    }
    const mine = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", viewer._id))
      .collect();
    if (mine.some((l) => l.toolId === toolId && l.status === "pending" && rangesOverlap(l, range))) {
      throw appError("CONFLICT", "You already have a pending request for these dates.");
    }

    const loanId = await ctx.db.insert("loans", {
      toolId,
      ownerId: tool.ownerId,
      borrowerId: viewer._id,
      startDate,
      endDate,
      status: "pending",
    });
    await enqueueNotification(ctx, (await ctx.db.get(loanId))!, "loan.requested");
    return loanId;
  },
});

export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const viewer = await requireViewer(ctx);
    const loan = await getLoan(ctx, loanId);
    if (loan.borrowerId !== viewer._id) throw appError("FORBIDDEN", "Only the borrower can cancel this request.");
    if (loan.status !== "pending") throw appError("CONFLICT", "Only pending requests can be cancelled.");
    await ctx.db.patch(loanId, { status: "cancelled", decidedAt: Date.now() });
    await enqueueNotification(ctx, loan, "loan.cancelled");
  },
});

export const decide = mutation({
  args: { loanId: v.id("loans"), decision: v.union(v.literal("approve"), v.literal("decline")) },
  handler: async (ctx, { loanId, decision }) => {
    const viewer = await requireViewer(ctx);
    const loan = await getLoan(ctx, loanId);
    if (loan.ownerId !== viewer._id) throw appError("FORBIDDEN", "Only the tool owner can decide on this request.");
    if (loan.status !== "pending") throw appError("CONFLICT", "This request has already been decided.");

    if (decision === "decline") {
      await ctx.db.patch(loanId, { status: "declined", decidedAt: Date.now() });
      await enqueueNotification(ctx, loan, "loan.declined");
      return;
    }

    const tool = await ctx.db.get(loan.toolId);
    if (!tool || tool.removedAt !== undefined) throw appError("CONFLICT", "This listing was removed.");
    if (loan.endDate < todayUtc()) throw appError("CONFLICT", "This request's dates have already passed.");
    const approved = await approvedLoansForTool(ctx, loan.toolId);
    if (approved.some((l) => rangesOverlap(l, loan))) {
      throw appError("CONFLICT", "Another approved loan overlaps these dates.");
    }

    await ctx.db.patch(loanId, { status: "approved", decidedAt: Date.now() });
    await enqueueNotification(ctx, loan, "loan.approved");

    const others = await ctx.db
      .query("loans")
      .withIndex("by_tool", (q) => q.eq("toolId", loan.toolId))
      .collect();
    for (const other of others) {
      if (other._id !== loanId && other.status === "pending" && rangesOverlap(other, loan)) {
        await ctx.db.patch(other._id, { status: "declined", decidedAt: Date.now() });
        await enqueueNotification(ctx, other, "loan.declined");
      }
    }
  },
});

export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const viewer = await requireViewer(ctx);
    const loan = await getLoan(ctx, loanId);
    if (loan.ownerId !== viewer._id) throw appError("FORBIDDEN", "Only the tool owner can confirm a return.");
    if (loan.status !== "approved") throw appError("CONFLICT", "Only approved loans can be marked returned.");
    await ctx.db.patch(loanId, { status: "returned", returnedAt: Date.now() });
    await enqueueNotification(ctx, loan, "loan.returned");
  },
});

export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const viewer = await requireViewer(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", viewer._id))
      .order("desc")
      .take(100);
    const today = todayUtc();
    return await Promise.all(loans.map((l) => present(ctx, l, today)));
  },
});

export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const viewer = await requireViewer(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_owner", (q) => q.eq("ownerId", viewer._id))
      .order("desc")
      .take(100);
    const today = todayUtc();
    return await Promise.all(loans.map((l) => present(ctx, l, today)));
  },
});

export const listAllForAdmin = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const loans = await ctx.db.query("loans").order("desc").take(200);
    const today = todayUtc();
    return await Promise.all(loans.map((l) => present(ctx, l, today, true)));
  },
});

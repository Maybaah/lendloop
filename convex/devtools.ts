import { v } from "convex/values";
import { internalMutation } from "./_generated/server";

// Local testing helper for the overdue-reminder flow. Internal, so only the CLI or
// dashboard can call it:  npx convex run devtools:backdateLoan '{"loanId":"...","daysOverdue":2}'
export const backdateLoan = internalMutation({
  args: { loanId: v.id("loans"), daysOverdue: v.number() },
  handler: async (ctx, { loanId, daysOverdue }) => {
    const loan = await ctx.db.get(loanId);
    if (!loan) throw new Error("Loan not found");
    if (loan.status !== "approved") throw new Error("Only approved loans can become overdue");
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    await ctx.db.patch(loanId, { startDate: day(-daysOverdue - 3), endDate: day(-daysOverdue) });
  },
});

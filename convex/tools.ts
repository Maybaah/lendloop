import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx } from "./_generated/server";
import { enqueueNotification } from "./automation";
import { appError, isAdmin, requireViewer } from "./lib/auth";
import { approvedLoansForTool, availabilityFrom } from "./lib/loans";
import { LIMITS, category, condition } from "./lib/validators";

function cleanToolInput(input: { name: string; description: string }) {
  const name = input.name.trim();
  const description = input.description.trim();
  if (name.length < LIMITS.toolName.min || name.length > LIMITS.toolName.max) {
    throw appError(
      "INVALID_INPUT",
      `Name must be ${LIMITS.toolName.min}-${LIMITS.toolName.max} characters.`,
    );
  }
  if (description.length > LIMITS.description.max) {
    throw appError(
      "INVALID_INPUT",
      `Description must be at most ${LIMITS.description.max} characters.`,
    );
  }
  return { name, description };
}

async function getActiveTool(ctx: MutationCtx, toolId: Id<"tools">): Promise<Doc<"tools">> {
  const tool = await ctx.db.get(toolId);
  if (!tool || tool.removedAt !== undefined) throw appError("NOT_FOUND", "Tool not found.");
  return tool;
}

export const listPublic = query({
  args: {},
  handler: async (ctx) => {
    const tools = await ctx.db.query("tools").order("desc").take(200);
    return tools
      .filter((t) => t.removedAt === undefined)
      .map((t) => ({ name: t.name, category: t.category }));
  },
});

export const browse = query({
  args: { category: v.optional(category) },
  handler: async (ctx, args) => {
    const viewer = await requireViewer(ctx);
    const tools = args.category
      ? await ctx.db
          .query("tools")
          .withIndex("by_category", (q) => q.eq("category", args.category!))
          .order("desc")
          .take(200)
      : await ctx.db.query("tools").order("desc").take(200);

    const ownerCache = new Map<Id<"users">, Doc<"users"> | null>();
    const result = [];
    for (const tool of tools) {
      if (tool.removedAt !== undefined) continue;
      if (!ownerCache.has(tool.ownerId)) ownerCache.set(tool.ownerId, await ctx.db.get(tool.ownerId));
      const owner = ownerCache.get(tool.ownerId);
      const availability = availabilityFrom(await approvedLoansForTool(ctx, tool._id));
      result.push({
        _id: tool._id,
        name: tool.name,
        category: tool.category,
        condition: tool.condition,
        description: tool.description,
        isMine: tool.ownerId === viewer._id,
        owner: { name: owner?.name ?? "Neighbor", trustedLender: owner?.trustedLender ?? false },
        availability: availability.status,
        bookedRanges: availability.bookedRanges,
      });
    }
    return result;
  },
});

export const mine = query({
  args: {},
  handler: async (ctx) => {
    const viewer = await requireViewer(ctx);
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", viewer._id))
      .order("desc")
      .collect();
    return await Promise.all(
      tools
        .filter((t) => t.removedAt === undefined)
        .map(async (tool) => {
          const loans = await ctx.db
            .query("loans")
            .withIndex("by_tool", (q) => q.eq("toolId", tool._id))
            .collect();
          const availability = availabilityFrom(loans.filter((l) => l.status === "approved"));
          return {
            _id: tool._id,
            name: tool.name,
            category: tool.category,
            condition: tool.condition,
            description: tool.description,
            availability: availability.status,
            pendingRequests: loans.filter((l) => l.status === "pending").length,
          };
        }),
    );
  },
});

export const create = mutation({
  args: { name: v.string(), category, condition, description: v.string() },
  handler: async (ctx, args) => {
    const viewer = await requireViewer(ctx);
    const { name, description } = cleanToolInput(args);
    return await ctx.db.insert("tools", {
      ownerId: viewer._id,
      name,
      category: args.category,
      condition: args.condition,
      description,
    });
  },
});

export const update = mutation({
  args: {
    toolId: v.id("tools"),
    name: v.string(),
    category,
    condition,
    description: v.string(),
  },
  handler: async (ctx, args) => {
    const viewer = await requireViewer(ctx);
    const tool = await getActiveTool(ctx, args.toolId);
    if (tool.ownerId !== viewer._id) {
      throw appError("FORBIDDEN", "You can only edit your own listings.");
    }
    const { name, description } = cleanToolInput(args);
    await ctx.db.patch(tool._id, {
      name,
      description,
      category: args.category,
      condition: args.condition,
    });
  },
});

// Owners can delete their own listing; admins can remove any listing (moderation).
// Listings are soft-deleted so loan history stays readable.
export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const viewer = await requireViewer(ctx);
    const tool = await getActiveTool(ctx, toolId);
    const isOwner = tool.ownerId === viewer._id;
    if (!isOwner && !isAdmin(viewer)) {
      throw appError("FORBIDDEN", "You can only remove your own listings.");
    }

    const loans = await ctx.db
      .query("loans")
      .withIndex("by_tool", (q) => q.eq("toolId", toolId))
      .collect();
    if (isOwner && !isAdmin(viewer) && loans.some((l) => l.status === "approved")) {
      throw appError(
        "CONFLICT",
        "This tool has an approved loan. Mark it returned before deleting the listing.",
      );
    }

    await ctx.db.patch(toolId, { removedAt: Date.now(), removedBy: viewer._id });
    for (const loan of loans.filter((l) => l.status === "pending")) {
      await ctx.db.patch(loan._id, { status: "declined", decidedAt: Date.now() });
      await enqueueNotification(ctx, loan, "loan.declined");
    }
  },
});

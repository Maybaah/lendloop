import { v, type Infer } from "convex/values";

export const CATEGORIES = [
  "power_tools",
  "hand_tools",
  "garden",
  "kitchen",
  "camping",
  "cleaning",
  "other",
] as const;

export const CONDITIONS = ["like_new", "good", "fair", "worn"] as const;

export const category = v.union(...CATEGORIES.map((c) => v.literal(c)));
export const condition = v.union(...CONDITIONS.map((c) => v.literal(c)));

export const role = v.union(v.literal("admin"), v.literal("user"));

export const loanStatus = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("cancelled"),
  v.literal("returned"),
);

export const automationKind = v.union(
  v.literal("request_notification"),
  v.literal("overdue_reminder"),
  v.literal("workflow_error"),
);

export const automationStatus = v.union(
  v.literal("pending"),
  v.literal("retrying"),
  v.literal("sent"),
  v.literal("failed"),
  v.literal("skipped"),
);

export type Category = Infer<typeof category>;
export type Condition = Infer<typeof condition>;
export type Role = Infer<typeof role>;
export type LoanStatus = Infer<typeof loanStatus>;
export type AutomationStatus = Infer<typeof automationStatus>;

export const LIMITS = {
  toolName: { min: 2, max: 80 },
  description: { max: 500 },
  maxLoanDays: 30,
  maxAdvanceDays: 180,
} as const;

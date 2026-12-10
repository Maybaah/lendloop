import type { FunctionReturnType } from "convex/server";
import type { api } from "@/convex/_generated/api";
import { timeAgo } from "@/lib/format";

type ActivityItem = FunctionReturnType<typeof api.loans.myRequests>[number]["activity"][number];

const EVENT_LABELS: Record<string, string> = {
  "loan.requested": "Owner notified of request",
  "loan.approved": "Borrower notified of approval",
  "loan.declined": "Borrower notified of decline",
  "loan.cancelled": "Owner notified of cancellation",
  "loan.returned": "Borrower notified of return",
  "loan.overdue_reminder": "Overdue reminder",
};

function describe(item: ActivityItem): { text: string; tone: string } {
  const label =
    item.kind === "workflow_error"
      ? `Workflow error (${item.eventType ?? "n8n"})`
      : EVENT_LABELS[item.eventType ?? ""] ?? "Automation";
  switch (item.status) {
    case "sent":
      return { text: item.kind === "overdue_reminder" ? "Reminder sent" : label, tone: "text-stone-600" };
    case "pending":
      return { text: `${label} – queued`, tone: "text-stone-500" };
    case "retrying":
      return { text: `${label} – retrying (attempt ${item.attempts})`, tone: "text-amber-700" };
    case "skipped":
      return { text: `${label} – skipped (automation not configured)`, tone: "text-stone-400" };
    case "failed":
      return { text: `${label} – failed`, tone: "text-red-700" };
  }
}

export function Activity({ items }: { items: ActivityItem[] }) {
  if (items.length === 0) return null;
  return (
    <div className="mt-3 border-t border-stone-100 pt-2">
      <p className="mb-1 text-xs font-medium text-stone-500">Automation activity</p>
      <ul className="space-y-0.5">
        {items.map((item) => {
          const { text, tone } = describe(item);
          return (
            <li key={item._id} className={`text-xs ${tone}`} title={item.detail ?? undefined}>
              {text} · {timeAgo(item.at)}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

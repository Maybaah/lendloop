import type { FunctionReturnType } from "convex/server";
import type { ReactNode } from "react";
import type { api } from "@/convex/_generated/api";
import { CATEGORY_LABELS, STATUS_LABELS, formatRange } from "@/lib/format";
import { Activity } from "./Activity";
import { Badge, Card } from "./ui";

export type LoanView = FunctionReturnType<typeof api.loans.myRequests>[number];

const STATUS_TONES = {
  pending: "amber",
  approved: "green",
  declined: "neutral",
  cancelled: "neutral",
  returned: "blue",
} as const;

export function LoanCard({
  loan,
  counterpart,
  actions,
}: {
  loan: LoanView;
  counterpart: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-medium text-stone-900">{loan.tool.name}</h3>
            <Badge tone={STATUS_TONES[loan.status]}>{STATUS_LABELS[loan.status]}</Badge>
            {loan.overdue && <Badge tone="red">Overdue</Badge>}
            {loan.tool.removed && <Badge>Listing removed</Badge>}
          </div>
          <p className="mt-1 text-sm text-stone-600">
            {formatRange(loan.startDate, loan.endDate)} · {CATEGORY_LABELS[loan.tool.category]} · {counterpart}
          </p>
        </div>
        {actions && <div className="flex gap-2">{actions}</div>}
      </div>
      <Activity items={loan.activity} />
    </Card>
  );
}

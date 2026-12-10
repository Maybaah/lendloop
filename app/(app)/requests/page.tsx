"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { api } from "@/convex/_generated/api";
import { LoanCard, type LoanView } from "@/components/LoanCard";
import { Badge, Button, EmptyState, ErrorText, Loading, PageHeader } from "@/components/ui";
import { useRun } from "@/lib/useRun";

export default function MyRequestsPage() {
  const loans = useQuery(api.loans.myRequests);
  return (
    <>
      <PageHeader title="My requests" description="Tools you asked to borrow." />
      {loans === undefined ? (
        <Loading />
      ) : loans.length === 0 ? (
        <EmptyState>
          No requests yet. <Link href="/tools" className="text-brand-700 underline">Browse tools</Link> to borrow something.
        </EmptyState>
      ) : (
        <div className="space-y-3">
          {loans.map((loan) => (
            <MyRequest key={loan._id} loan={loan} />
          ))}
        </div>
      )}
    </>
  );
}

function MyRequest({ loan }: { loan: LoanView }) {
  const cancel = useMutation(api.loans.cancel);
  const { run, pending, error } = useRun();
  return (
    <div>
      <LoanCard
        loan={loan}
        counterpart={
          <span className="inline-flex items-center gap-1">
            from {loan.owner.name}
            {loan.owner.trustedLender && <Badge tone="green">Trusted Lender</Badge>}
          </span>
        }
        actions={
          loan.status === "pending" && (
            <Button variant="secondary" disabled={pending} onClick={() => run(() => cancel({ loanId: loan._id }))}>
              Cancel request
            </Button>
          )
        }
      />
      <ErrorText message={error} />
    </div>
  );
}

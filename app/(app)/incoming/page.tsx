"use client";

import { useMutation, useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { LoanCard, type LoanView } from "@/components/LoanCard";
import { Button, EmptyState, ErrorText, Loading, PageHeader } from "@/components/ui";
import { useRun } from "@/lib/useRun";

export default function IncomingPage() {
  const loans = useQuery(api.loans.incoming);
  const open = loans?.filter((l) => l.status === "pending" || l.status === "approved") ?? [];
  const closed = loans?.filter((l) => l.status !== "pending" && l.status !== "approved") ?? [];

  return (
    <>
      <PageHeader title="Incoming requests" description="Requests to borrow your tools." />
      {loans === undefined ? (
        <Loading />
      ) : loans.length === 0 ? (
        <EmptyState>Nobody has asked to borrow your tools yet.</EmptyState>
      ) : (
        <div className="space-y-8">
          <Section title="Needs your attention" loans={open} empty="Nothing waiting on you." />
          {closed.length > 0 && <Section title="History" loans={closed} />}
        </div>
      )}
    </>
  );
}

function Section({ title, loans, empty }: { title: string; loans: LoanView[]; empty?: string }) {
  return (
    <section>
      <h2 className="mb-3 text-sm font-semibold text-stone-700">{title}</h2>
      {loans.length === 0 ? (
        <p className="text-sm text-stone-500">{empty}</p>
      ) : (
        <div className="space-y-3">
          {loans.map((loan) => (
            <IncomingRequest key={loan._id} loan={loan} />
          ))}
        </div>
      )}
    </section>
  );
}

function IncomingRequest({ loan }: { loan: LoanView }) {
  const decide = useMutation(api.loans.decide);
  const markReturned = useMutation(api.loans.markReturned);
  const { run, pending, error } = useRun();

  const actions =
    loan.status === "pending" ? (
      <>
        <Button variant="secondary" disabled={pending} onClick={() => run(() => decide({ loanId: loan._id, decision: "decline" }))}>
          Decline
        </Button>
        <Button disabled={pending} onClick={() => run(() => decide({ loanId: loan._id, decision: "approve" }))}>
          Approve
        </Button>
      </>
    ) : loan.status === "approved" ? (
      <Button variant="secondary" disabled={pending} onClick={() => run(() => markReturned({ loanId: loan._id }))}>
        Mark returned
      </Button>
    ) : null;

  return (
    <div>
      <LoanCard loan={loan} counterpart={<>requested by {loan.borrower.name}</>} actions={actions} />
      <ErrorText message={error} />
    </div>
  );
}

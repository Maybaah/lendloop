"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@/convex/_generated/api";
import { useMe } from "@/components/AppShell";
import { LoanCard } from "@/components/LoanCard";
import { Badge, Button, Card, EmptyState, ErrorText, Loading, PageHeader } from "@/components/ui";
import { timeAgo } from "@/lib/format";
import { useRun } from "@/lib/useRun";

type AdminUser = FunctionReturnType<typeof api.users.listForAdmin>[number];

export default function AdminPage() {
  const me = useMe();
  if (me.role !== "admin") {
    return <EmptyState>This page is for admins only.</EmptyState>;
  }
  return (
    <>
      <PageHeader
        title="Admin"
        description="Moderate listings from All tools; manage lenders and watch automations here."
      />
      <div className="space-y-10">
        <Failures />
        <Users />
        <AllLoans />
      </div>
    </>
  );
}

function Failures() {
  const failures = useQuery(api.automation.recentFailures);
  return (
    <section>
      <h2 className="mb-3 text-sm font-semibold text-stone-700">Failed automations</h2>
      {failures === undefined ? (
        <Loading />
      ) : failures.length === 0 ? (
        <p className="text-sm text-stone-500">No failed deliveries or workflow errors.</p>
      ) : (
        <Card className="divide-y divide-stone-100 p-0">
          {failures.map((f) => (
            <div key={f._id} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2 text-sm">
              <span className="text-stone-800">
                {f.kind.replace("_", " ")} · {f.eventType ?? "–"}
                <span className="ml-2 text-xs text-stone-500">{f.detail}</span>
              </span>
              <span className="text-xs text-stone-500">
                {f.attempts} attempt{f.attempts === 1 ? "" : "s"} · {timeAgo(f.at)}
              </span>
            </div>
          ))}
        </Card>
      )}
    </section>
  );
}

function Users() {
  const users = useQuery(api.users.listForAdmin);
  return (
    <section>
      <h2 className="mb-3 text-sm font-semibold text-stone-700">Lenders</h2>
      {users === undefined ? (
        <Loading />
      ) : (
        <Card className="divide-y divide-stone-100 p-0">
          {users.map((user) => (
            <UserRow key={user._id} user={user} />
          ))}
        </Card>
      )}
    </section>
  );
}

function UserRow({ user }: { user: AdminUser }) {
  const setTrusted = useMutation(api.users.setTrustedLender);
  const { run, pending, error } = useRun();
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
      <div className="text-sm">
        <span className="font-medium text-stone-900">{user.name}</span>
        <span className="ml-2 text-stone-500">{user.email}</span>
        <span className="ml-2 text-xs text-stone-500">{user.activeListings} listings</span>
        {user.role === "admin" && <span className="ml-2"><Badge tone="blue">Admin</Badge></span>}
        <ErrorText message={error} />
      </div>
      {user.trustedLender ? (
        <Button variant="secondary" disabled={pending} onClick={() => run(() => setTrusted({ userId: user._id, trusted: false }))}>
          Remove Trusted Lender
        </Button>
      ) : (
        <Button variant="secondary" disabled={pending} onClick={() => run(() => setTrusted({ userId: user._id, trusted: true }))}>
          Mark Trusted Lender
        </Button>
      )}
    </div>
  );
}

function AllLoans() {
  const loans = useQuery(api.loans.listAllForAdmin);
  return (
    <section>
      <h2 className="mb-3 text-sm font-semibold text-stone-700">All loans</h2>
      {loans === undefined ? (
        <Loading />
      ) : loans.length === 0 ? (
        <EmptyState>No loans yet.</EmptyState>
      ) : (
        <div className="space-y-3">
          {loans.map((loan) => (
            <LoanCard key={loan._id} loan={loan} counterpart={<>{loan.borrower.name} borrows from {loan.owner.name}</>} />
          ))}
        </div>
      )}
    </section>
  );
}

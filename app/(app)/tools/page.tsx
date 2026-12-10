"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { useMe } from "@/components/AppShell";
import type { Category } from "@/convex/lib/validators";
import { Badge, Button, Card, EmptyState, ErrorText, Field, Loading, PageHeader, inputClass } from "@/components/ui";
import { CATEGORY_LABELS, CONDITION_LABELS, formatRange, localToday } from "@/lib/format";
import { useRun } from "@/lib/useRun";

type Tool = FunctionReturnType<typeof api.tools.browse>[number];

export default function ToolsPage() {
  const [category, setCategory] = useState<Category | "">("");
  const tools = useQuery(api.tools.browse, category ? { category } : {});

  return (
    <>
      <PageHeader
        title="All tools"
        description="Everything your neighbors are willing to lend."
        action={
          <Link href="/listings" className="text-sm font-medium text-brand-700 hover:text-brand-800">
            + List a tool
          </Link>
        }
      />

      <div className="mb-5 flex flex-wrap gap-1.5" role="group" aria-label="Filter by category">
        <FilterChip active={category === ""} onClick={() => setCategory("")}>
          All
        </FilterChip>
        {(Object.keys(CATEGORY_LABELS) as Category[]).map((c) => (
          <FilterChip key={c} active={category === c} onClick={() => setCategory(c)}>
            {CATEGORY_LABELS[c]}
          </FilterChip>
        ))}
      </div>

      {tools === undefined ? (
        <Loading />
      ) : tools.length === 0 ? (
        <EmptyState>No tools in this category yet.</EmptyState>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {tools.map((tool) => (
            <ToolCard key={tool._id} tool={tool} />
          ))}
        </div>
      )}
    </>
  );
}

function FilterChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: string }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-full border px-3 py-1 text-sm ${
        active ? "border-brand-700 bg-brand-700 text-white" : "border-stone-300 bg-white text-stone-700 hover:bg-stone-50"
      }`}
    >
      {children}
    </button>
  );
}

function ToolCard({ tool }: { tool: Tool }) {
  const [open, setOpen] = useState(false);
  const me = useMe();
  return (
    <Card className="flex flex-col">
      <div className="flex items-start justify-between gap-2">
        <h3 className="font-medium text-stone-900">{tool.name}</h3>
        {tool.availability === "available" ? <Badge tone="green">Available</Badge> : <Badge tone="amber">On loan</Badge>}
      </div>
      <p className="mt-0.5 text-xs text-stone-500">
        {CATEGORY_LABELS[tool.category]} · {CONDITION_LABELS[tool.condition]}
      </p>
      {tool.description && <p className="mt-2 text-sm text-stone-700">{tool.description}</p>}
      {tool.bookedRanges.length > 0 && (
        <p className="mt-2 text-xs text-stone-500">
          Booked: {tool.bookedRanges.map((r) => formatRange(r.startDate, r.endDate)).join(", ")}
        </p>
      )}
      <div className="mt-auto flex items-center justify-between gap-2 pt-4">
        <span className="flex items-center gap-1.5 text-xs text-stone-600">
          {tool.isMine ? "Your listing" : `Lent by ${tool.owner.name}`}
          {tool.owner.trustedLender && <Badge tone="green">Trusted Lender</Badge>}
        </span>
        <div className="flex gap-2">
          {me.role === "admin" && !tool.isMine && <AdminRemove toolId={tool._id} name={tool.name} />}
          {!tool.isMine && !open && (
            <Button variant="secondary" onClick={() => setOpen(true)}>
              Request to borrow
            </Button>
          )}
        </div>
      </div>
      {open && <RequestForm toolId={tool._id} onDone={() => setOpen(false)} />}
    </Card>
  );
}

function AdminRemove({ toolId, name }: { toolId: Tool["_id"]; name: string }) {
  const remove = useMutation(api.tools.remove);
  const { run, pending, error } = useRun();
  return (
    <>
      <Button
        variant="danger"
        disabled={pending}
        title={error ?? "Remove this listing (admin)"}
        onClick={() => {
          if (confirm(`Remove "${name}" from LendLoop? Pending requests will be declined.`)) {
            void run(() => remove({ toolId }));
          }
        }}
      >
        Remove
      </Button>
      {error && <span className="sr-only" role="alert">{error}</span>}
    </>
  );
}

function RequestForm({ toolId, onDone }: { toolId: Tool["_id"]; onDone: () => void }) {
  const request = useMutation(api.loans.request);
  const today = localToday();
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [sent, setSent] = useState(false);
  const { run, pending, error } = useRun();

  if (sent) {
    return (
      <p className="mt-3 rounded-md bg-brand-50 px-3 py-2 text-sm text-brand-800">
        Request sent. Track it under <Link href="/requests" className="underline">My requests</Link>.
      </p>
    );
  }

  return (
    <form
      className="mt-3 space-y-3 rounded-md bg-stone-50 p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await run(() => request({ toolId, startDate, endDate }))) setSent(true);
      }}
    >
      <div className="grid grid-cols-2 gap-2">
        <Field label="From">
          <input
            type="date"
            required
            min={today}
            value={startDate}
            onChange={(e) => {
              setStartDate(e.target.value);
              if (e.target.value > endDate) setEndDate(e.target.value);
            }}
            className={inputClass}
          />
        </Field>
        <Field label="Until">
          <input
            type="date"
            required
            min={startDate}
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className={inputClass}
          />
        </Field>
      </div>
      <ErrorText message={error} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Sending…" : "Send request"}
        </Button>
      </div>
    </form>
  );
}

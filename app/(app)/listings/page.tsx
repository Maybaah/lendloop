"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { api } from "@/convex/_generated/api";
import { LIMITS, type Category, type Condition } from "@/convex/lib/validators";
import { Badge, Button, Card, EmptyState, ErrorText, Field, Loading, PageHeader, inputClass } from "@/components/ui";
import { CATEGORY_LABELS, CONDITION_LABELS } from "@/lib/format";
import { useRun } from "@/lib/useRun";

type Listing = FunctionReturnType<typeof api.tools.mine>[number];
type ToolInput = { name: string; category: Category; condition: Condition; description: string };

const EMPTY: ToolInput = { name: "", category: "power_tools", condition: "good", description: "" };

export default function ListingsPage() {
  const listings = useQuery(api.tools.mine);
  const create = useMutation(api.tools.create);
  const [adding, setAdding] = useState(false);

  return (
    <>
      <PageHeader
        title="My listings"
        description="Tools you are willing to lend."
        action={!adding && <Button onClick={() => setAdding(true)}>List a tool</Button>}
      />
      {adding && (
        <Card className="mb-6">
          <h2 className="mb-3 text-sm font-semibold text-stone-900">New listing</h2>
          <ToolForm
            initial={EMPTY}
            submitLabel="Publish listing"
            onSubmit={(input) => create(input)}
            onClose={() => setAdding(false)}
          />
        </Card>
      )}
      {listings === undefined ? (
        <Loading />
      ) : listings.length === 0 ? (
        !adding && <EmptyState>You haven&apos;t listed anything yet.</EmptyState>
      ) : (
        <div className="space-y-3">
          {listings.map((listing) => (
            <ListingRow key={listing._id} listing={listing} />
          ))}
        </div>
      )}
    </>
  );
}

function ListingRow({ listing }: { listing: Listing }) {
  const update = useMutation(api.tools.update);
  const remove = useMutation(api.tools.remove);
  const [editing, setEditing] = useState(false);
  const { run, pending, error } = useRun();

  if (editing) {
    return (
      <Card>
        <ToolForm
          initial={listing}
          submitLabel="Save changes"
          onSubmit={(input) => update({ toolId: listing._id, ...input })}
          onClose={() => setEditing(false)}
        />
      </Card>
    );
  }

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-medium text-stone-900">{listing.name}</h3>
            {listing.availability === "available" ? <Badge tone="green">Available</Badge> : <Badge tone="amber">On loan</Badge>}
            {listing.pendingRequests > 0 && (
              <Badge tone="amber">
                {listing.pendingRequests} pending request{listing.pendingRequests > 1 ? "s" : ""}
              </Badge>
            )}
          </div>
          <p className="mt-0.5 text-xs text-stone-500">
            {CATEGORY_LABELS[listing.category]} · {CONDITION_LABELS[listing.condition]}
          </p>
          {listing.description && <p className="mt-2 text-sm text-stone-700">{listing.description}</p>}
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setEditing(true)}>
            Edit
          </Button>
          <Button
            variant="danger"
            disabled={pending}
            onClick={() => {
              if (confirm(`Delete "${listing.name}"? Pending requests will be declined.`)) {
                void run(() => remove({ toolId: listing._id }));
              }
            }}
          >
            Delete
          </Button>
        </div>
      </div>
      <div className="mt-2">
        <ErrorText message={error} />
      </div>
    </Card>
  );
}

function ToolForm({
  initial,
  submitLabel,
  onSubmit,
  onClose,
}: {
  initial: ToolInput;
  submitLabel: string;
  onSubmit: (input: ToolInput) => Promise<unknown>;
  onClose: () => void;
}) {
  const [form, setForm] = useState<ToolInput>({
    name: initial.name,
    category: initial.category,
    condition: initial.condition,
    description: initial.description,
  });
  const { run, pending, error } = useRun();

  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await run(() => onSubmit(form))) onClose();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="sm:col-span-3">
          <Field label="Name">
            <input
              required
              minLength={LIMITS.toolName.min}
              maxLength={LIMITS.toolName.max}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="e.g. Cordless drill"
              className={inputClass}
            />
          </Field>
        </div>
        <Field label="Category">
          <select
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value as Category })}
            className={inputClass}
          >
            {(Object.keys(CATEGORY_LABELS) as Category[]).map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Condition">
          <select
            value={form.condition}
            onChange={(e) => setForm({ ...form, condition: e.target.value as Condition })}
            className={inputClass}
          >
            {(Object.keys(CONDITION_LABELS) as Condition[]).map((c) => (
              <option key={c} value={c}>
                {CONDITION_LABELS[c]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Short description" hint={`${form.description.length}/${LIMITS.description.max}`}>
        <textarea
          rows={3}
          maxLength={LIMITS.description.max}
          value={form.description}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
          placeholder="What's included, anything borrowers should know"
          className={inputClass}
        />
      </Field>
      <ErrorText message={error} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : submitLabel}
        </Button>
      </div>
    </form>
  );
}

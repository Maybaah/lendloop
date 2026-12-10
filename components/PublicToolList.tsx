"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { CATEGORY_LABELS } from "@/lib/format";
import { EmptyState, Loading } from "./ui";

export function PublicToolList() {
  const tools = useQuery(api.tools.listPublic);
  if (tools === undefined) return <Loading />;
  if (tools.length === 0) {
    return (
      <div className="mt-4">
        <EmptyState>Nothing listed yet. Be the first to lend something.</EmptyState>
      </div>
    );
  }
  return (
    <ul className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {tools.map((tool, i) => (
        <li
          key={`${tool.name}-${i}`}
          className="flex items-center justify-between rounded-md border border-stone-200 bg-white px-4 py-3"
        >
          <span className="text-sm font-medium text-stone-900">{tool.name}</span>
          <span className="text-xs text-stone-500">{CATEGORY_LABELS[tool.category]}</span>
        </li>
      ))}
    </ul>
  );
}

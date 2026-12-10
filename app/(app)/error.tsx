"use client";

import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";

export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="py-16 text-center">
      <p className="mb-4 text-sm text-stone-700">{errorMessage(error)}</p>
      <Button variant="secondary" onClick={() => retry()}>
        Try again
      </Button>
    </div>
  );
}

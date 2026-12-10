import Link from "next/link";

export function Wordmark({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="flex items-center gap-2 text-stone-900">
      <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="9" cy="12" r="6" fill="none" stroke="#2f6f57" strokeWidth="2.5" />
        <circle cx="15" cy="12" r="6" fill="none" stroke="#1c1917" strokeWidth="2.5" />
      </svg>
      <span className="text-base font-semibold tracking-tight">LendLoop</span>
    </Link>
  );
}

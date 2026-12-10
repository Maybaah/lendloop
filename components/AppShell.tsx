"use client";

import { SignInButton, UserButton } from "@clerk/nextjs";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "@/convex/_generated/api";
import { Badge, Button, Loading } from "./ui";
import { Wordmark } from "./Wordmark";

type Me = NonNullable<FunctionReturnType<typeof api.users.me>>;

const MeContext = createContext<Me | null>(null);

export function useMe(): Me {
  const me = useContext(MeContext);
  if (!me) throw new Error("useMe must be used inside AppShell");
  return me;
}

const NAV = [
  { href: "/tools", label: "All tools" },
  { href: "/listings", label: "My listings" },
  { href: "/requests", label: "My requests" },
  { href: "/incoming", label: "Incoming" },
];

function useStoredUser() {
  const { isAuthenticated } = useConvexAuth();
  const store = useMutation(api.users.store);
  const me = useQuery(api.users.me, isAuthenticated ? {} : "skip");
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!isAuthenticated) return;
    store({}).catch(() => setError(true));
  }, [isAuthenticated, store]);

  return { me, error };
}

export function AppShell({ children }: { children: ReactNode }) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const { me, error } = useStoredUser();
  const pathname = usePathname();

  if (isLoading) return <Loading />;
  if (!isAuthenticated) {
    return (
      <main className="mx-auto max-w-md px-6 py-24 text-center">
        <p className="mb-4 text-sm text-stone-600">You need to sign in to use LendLoop.</p>
        <SignInButton mode="modal">
          <Button>Sign in</Button>
        </SignInButton>
      </main>
    );
  }
  if (error) {
    return <p className="py-24 text-center text-sm text-red-700">Could not load your profile. Refresh to retry.</p>;
  }
  if (!me) return <Loading />;

  const nav = me.role === "admin" ? [...NAV, { href: "/admin", label: "Admin" }] : NAV;

  return (
    <MeContext.Provider value={me}>
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-6 py-3">
          <Wordmark href="/tools" />
          <nav className="flex flex-1 flex-wrap gap-1" aria-label="Main">
            {nav.map((item) => {
              const active = pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`rounded-md px-3 py-1.5 text-sm ${
                    active ? "bg-stone-100 font-medium text-stone-900" : "text-stone-600 hover:text-stone-900"
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
          <div className="flex items-center gap-3">
            {me.trustedLender && <Badge tone="green">Trusted Lender</Badge>}
            {me.role === "admin" && <Badge tone="blue">Admin</Badge>}
            <UserButton />
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-8">{children}</main>
    </MeContext.Provider>
  );
}

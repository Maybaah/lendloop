import { Show, SignInButton } from "@clerk/nextjs";
import Link from "next/link";
import { PublicToolList } from "@/components/PublicToolList";
import { Wordmark } from "@/components/Wordmark";

export default function HomePage() {
  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <Wordmark />
          <Show when="signed-in">
            <Link href="/tools" className="text-sm font-medium text-brand-700 hover:text-brand-800">
              Open LendLoop →
            </Link>
          </Show>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-14">
        <section className="max-w-2xl">
          <h1 className="text-4xl font-semibold tracking-tight text-stone-900 sm:text-5xl">
            Borrow what you need.
            <br />
            Lend what you don&apos;t.
          </h1>
          <p className="mt-4 text-lg text-stone-600">
            LendLoop is a tool-lending board for your neighborhood. List the drill gathering dust in your
            shed, borrow a tent for the weekend, and let reminders handle the awkward part.
          </p>
          <div className="mt-8">
            <Show
              when="signed-out"
              fallback={
                <Link
                  href="/tools"
                  className="inline-flex rounded-md bg-brand-700 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800"
                >
                  Browse tools
                </Link>
              }
            >
              <SignInButton mode="modal" forceRedirectUrl="/tools">
                <button className="rounded-md bg-brand-700 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800">
                  Sign in to lend or borrow
                </button>
              </SignInButton>
            </Show>
          </div>
        </section>

        <section className="mt-16">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">On the board right now</h2>
          <PublicToolList />
        </section>
      </main>

      <footer className="border-t border-stone-200 py-6 text-center text-xs text-stone-500">
        Owner details are only visible to signed-in neighbors.
      </footer>
    </div>
  );
}

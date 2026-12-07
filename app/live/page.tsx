import LiveBoard from "./LiveBoard";

export const metadata = { title: "PMGC 2026 — Live Grand Finals" };

export default function LivePage() {
  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-black">
      <main className="mx-auto max-w-6xl px-4 py-12 sm:px-8">
        <header className="mb-8">
          <p className="text-xs font-medium uppercase tracking-widest text-zinc-500">
            PMGC 2026 · Istanbul · Dec 11&ndash;13
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
            Live Grand Finals Win Rates
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-600 dark:text-zinc-400">
            Championship odds recomputed after every completed match, from a 4,000-run
            simulation of the matches remaining under the real Smash Rule.
          </p>
        </header>
        <LiveBoard />
      </main>
    </div>
  );
}

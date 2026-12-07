"use client";

import { useEffect, useMemo, useState } from "react";
import rawData from "@/data/pmgc2026.json";
import { rateTeams, blendGrandFinals, type Dataset, type Rating } from "@/lib/model";
import { simulate, type LiveState, type SimResult } from "@/lib/simulate";
import type { LiveApiResponse } from "@/app/api/live/route";

const data = rawData as Dataset;

const STAGE_LABEL: Record<string, string> = {
  Gauntlet: "Gauntlet",
  GroupGreen: "Group Green",
  GroupRed: "Group Red",
  LastChance: "Last Chance",
  Host: "Host invite",
};

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

const POLL_MS = 60_000; // matches the Liquipedia API's action=parse rate limit (1 req / 30s minimum)

type FetchState = { data: LiveApiResponse | null; error: boolean };

function useLiveFeed(): FetchState {
  const [state, setState] = useState<FetchState>({ data: null, error: false });

  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch("/api/live", { cache: "no-store" });
        const body = (await res.json()) as LiveApiResponse;
        if (!cancelled) setState({ data: body, error: false });
      } catch {
        if (!cancelled) setState((s) => ({ ...s, error: true }));
      }
    };
    poll();
    const id = setInterval(poll, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  return state;
}

export default function LiveBoard() {
  const { data: live, error } = useLiveFeed();
  const baseRatings = useMemo(() => rateTeams(data).ratings, []);

  const matchesPlayed = live?.matchesPlayed ?? 0;
  const started = matchesPlayed > 0;

  const ratings: Rating[] = useMemo(() => {
    if (!live || matchesPlayed === 0) return baseRatings;
    const gfPoints = new Map(Object.entries(live.currentTotals));
    return blendGrandFinals(baseRatings, gfPoints, matchesPlayed);
  }, [baseRatings, live, matchesPlayed]);

  const results: SimResult[] = useMemo(() => {
    if (live?.decidedChampion) {
      // Title is already decided by the Smash Rule in the real event -- show
      // the actual outcome rather than a simulated one.
      return ratings
        .map((r) => ({
          ...r,
          pChampion: r.name === live.decidedChampion ? 1 : 0,
          pTop4: 0,
          expectedPoints: live.currentTotals[r.name] ?? 0,
          meanRank: 0,
        }))
        .sort((a, b) => (live.currentTotals[b.name] ?? 0) - (live.currentTotals[a.name] ?? 0));
    }

    const liveState: LiveState | undefined = live
      ? {
          currentTotals: ratings.map((r) => live.currentTotals[r.name] ?? 0),
          nextMatch: matchesPlayed + 1,
          lockedThreshold: live.lockedThreshold,
        }
      : undefined;

    return simulate(ratings, data.grandFinals, 4000, 20261211, liveState);
  }, [ratings, live, matchesPlayed]);

  const topShare = Math.max(...results.map((r) => r.pChampion), 0.0001);
  const threshold = live?.lockedThreshold ?? null;

  return (
    <div>
      <section className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-zinc-200 bg-white px-5 py-3 text-sm dark:border-zinc-800 dark:bg-zinc-950">
        <span className="relative flex h-2 w-2">
          <span
            className={`absolute inline-flex h-full w-full rounded-full ${started ? "animate-ping bg-emerald-400" : "bg-zinc-400"} opacity-75`}
          />
          <span className={`relative inline-flex h-2 w-2 rounded-full ${started ? "bg-emerald-500" : "bg-zinc-400"}`} />
        </span>
        <span className="font-medium text-zinc-700 dark:text-zinc-300">
          {live?.decidedChampion
            ? `Champion decided: ${live.decidedChampion}`
            : started
              ? `Match ${matchesPlayed} of ${data.grandFinals.matches} complete`
              : "Event has not started"}
        </span>
        <span className="text-zinc-400">·</span>
        <span className="text-zinc-500">
          {live ? `updated ${new Date(live.fetchedAt).toLocaleTimeString()}` : "connecting…"}
        </span>
        {(error || live?.stale) && (
          <span className="ml-auto rounded bg-amber-500/15 px-2 py-0.5 text-xs text-amber-700 ring-1 ring-inset ring-amber-500/30 dark:text-amber-400">
            live feed unavailable &mdash; showing last known state
          </span>
        )}
      </section>

      {threshold !== null && !live?.decidedChampion && (
        <section className="mb-6 rounded-xl border border-violet-200 bg-violet-50 p-5 dark:border-violet-900 dark:bg-violet-950/30">
          <h2 className="text-sm font-semibold text-violet-900 dark:text-violet-300">Smash Rule tracker</h2>
          <p className="mt-1 text-sm text-violet-800 dark:text-violet-400">
            Threshold locked at <strong>{threshold} pts</strong>. Any eligible team that wins its next match is champion.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {ratings.map((r) => {
              const total = live?.currentTotals[r.name] ?? 0;
              const eligible = total >= threshold;
              return (
                <span
                  key={r.name}
                  className={`rounded px-2.5 py-1 text-xs ${
                    eligible
                      ? "bg-violet-600 text-white"
                      : "bg-white text-violet-700 ring-1 ring-inset ring-violet-200 dark:bg-zinc-900 dark:text-violet-300 dark:ring-violet-900"
                  }`}
                >
                  {r.name} {eligible ? "— wins next match = champion" : `(${threshold - total} pts needed)`}
                </span>
              );
            })}
          </div>
        </section>
      )}

      <section className="overflow-x-auto rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <table className="w-full min-w-[820px] text-left text-sm">
          <thead className="border-b border-zinc-200 text-xs uppercase tracking-wide text-zinc-500 dark:border-zinc-800">
            <tr>
              <th className="px-4 py-3 font-medium">#</th>
              <th className="px-4 py-3 font-medium">Team</th>
              <th className="px-4 py-3 font-medium">Path</th>
              <th className="px-4 py-3 font-medium">Current pts</th>
              <th className="px-4 py-3 font-medium">P(title)</th>
              <th className="px-4 py-3 font-medium">P(top 4)</th>
              <th className="px-4 py-3 font-medium">Rating</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-900">
            {results.map((team, i) => (
              <tr key={team.name} className="text-zinc-800 dark:text-zinc-200">
                <td className="px-4 py-3 tabular-nums text-zinc-400">{i + 1}</td>
                <td className="px-4 py-3 font-medium">{team.name}</td>
                <td className="px-4 py-3 text-xs text-zinc-500">{STAGE_LABEL[team.qualifiedVia]}</td>
                <td className="px-4 py-3 tabular-nums">{live?.currentTotals[team.name] ?? 0}</td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 w-20 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                      <div className="h-full rounded-full bg-emerald-500" style={{ width: `${(team.pChampion / topShare) * 100}%` }} />
                    </div>
                    <span className="tabular-nums">{pct(team.pChampion)}</span>
                  </div>
                </td>
                <td className="px-4 py-3 tabular-nums">{pct(team.pTop4)}</td>
                <td className="px-4 py-3 tabular-nums text-zinc-500">
                  {team.strength >= 0 ? "+" : ""}
                  {team.strength.toFixed(2)} <span className="text-zinc-400">±{team.se.toFixed(2)}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <p className="mt-6 text-xs leading-6 text-zinc-500">
        Live results from{" "}
        <a
          className="underline decoration-zinc-300 underline-offset-2 hover:text-zinc-700 dark:decoration-zinc-700 dark:hover:text-zinc-300"
          href="https://liquipedia.net/pubgmobile/PUBG_Mobile_Global_Championship/2026/Grand_Finals"
        >
          Liquipedia
        </a>{" "}
        (CC-BY-SA), polled every 60 seconds. Ratings blend each team&apos;s qualifier record with Grand Finals
        matches played so far, weighted by how many of the 12-match-equivalent sample they represent.
      </p>
    </div>
  );
}

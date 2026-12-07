import rawData from "@/data/pmgc2026.json";
import type { Dataset } from "@/lib/model";
import {
  fetchGrandFinalsWikitext,
  parseBracket,
  totalsThroughMatch,
  resolveDecidedChampion,
  LiquipediaError,
  type MatchResult,
} from "@/lib/liquipedia";
import { fetchPlayedMatches, matchWinner, OfficialApiError, type TeamRank } from "@/lib/pubgm-esports";

const data = rawData as Dataset;

export type LiveApiResponse = {
  currentTotals: Record<string, number>;
  matchesPlayed: number;
  lockedThreshold: number | null;
  decidedChampion: string | null;
  fetchedAt: string;
  stale: boolean;
  source: "official" | "liquipedia" | "none";
};

// Matches already played never change, so cache them across requests instead
// of re-walking the schedule from match 1 every poll. Module-scope only --
// this resets on a redeploy and won't be shared across multiple server
// instances; acceptable here since a redeploy just re-walks from match 1.
let officialMatchCache: TeamRank[][] = [];

async function liveStateFromOfficial(): Promise<Omit<LiveApiResponse, "fetchedAt" | "stale" | "source">> {
  const newMatches = await fetchPlayedMatches(officialMatchCache.length);
  officialMatchCache = [...officialMatchCache, ...newMatches];

  const totalsById = new Map<string, number>();
  let lockedThreshold: number | null = null;
  let decidedChampionId: string | null = null;

  officialMatchCache.forEach((match, i) => {
    const matchNum = i + 1;
    const winner = matchWinner(match);
    if (lockedThreshold !== null && winner !== null && (totalsById.get(winner) ?? 0) >= lockedThreshold) {
      decidedChampionId = winner;
    }
    for (const r of match) totalsById.set(r.teamId, (totalsById.get(r.teamId) ?? 0) + r.total);
    if (matchNum === data.grandFinals.matchPointAfter) {
      lockedThreshold = Math.max(...totalsById.values(), 0) + data.grandFinals.matchPointBonus;
    }
  });

  const currentTotals = Object.fromEntries(
    data.finalists.map((f) => [f.name, totalsById.get(f.officialTeamId ?? "") ?? 0]),
  );
  const decidedChampion = decidedChampionId
    ? (data.finalists.find((f) => f.officialTeamId === decidedChampionId)?.name ?? null)
    : null;

  return { currentTotals, matchesPlayed: officialMatchCache.length, lockedThreshold, decidedChampion };
}

async function liveStateFromLiquipedia(): Promise<Omit<LiveApiResponse, "fetchedAt" | "stale" | "source">> {
  const wikitext = await fetchGrandFinalsWikitext();
  const parsed = parseBracket(wikitext);
  const byAlias = new Map(parsed.map((t) => [t.liquipediaName.toLowerCase(), t.results]));

  const resultsByTeam: MatchResult[][] = data.finalists.map(
    (f) => byAlias.get((f.liquipediaName ?? f.name).toLowerCase()) ?? [],
  );

  const matchesPlayed = Math.max(0, ...resultsByTeam.map((r) => r.length));
  const pp = data.grandFinals.placementPoints;

  const currentTotalsArr = totalsThroughMatch(resultsByTeam, pp, matchesPlayed);
  const currentTotals = Object.fromEntries(data.finalists.map((f, i) => [f.name, currentTotalsArr[i]]));

  const lockedThreshold =
    matchesPlayed >= data.grandFinals.matchPointAfter
      ? Math.max(...totalsThroughMatch(resultsByTeam, pp, data.grandFinals.matchPointAfter)) + data.grandFinals.matchPointBonus
      : null;

  const decidedIdx = resolveDecidedChampion(resultsByTeam, pp, data.grandFinals.matchPointAfter, data.grandFinals.matchPointBonus);
  const decidedChampion = decidedIdx !== null ? data.finalists[decidedIdx].name : null;

  return { currentTotals, matchesPlayed, lockedThreshold, decidedChampion };
}

export async function GET() {
  const fetchedAt = new Date().toISOString();

  try {
    const state = await liveStateFromOfficial();
    return Response.json({ ...state, fetchedAt, stale: false, source: "official" } satisfies LiveApiResponse);
  } catch (officialErr) {
    console.error("official API unavailable, falling back to Liquipedia:", officialErr);
  }

  try {
    const state = await liveStateFromLiquipedia();
    return Response.json({ ...state, fetchedAt, stale: false, source: "liquipedia" } satisfies LiveApiResponse);
  } catch (err) {
    const message =
      err instanceof OfficialApiError || err instanceof LiquipediaError ? err.message : "unknown error fetching live data";
    console.error("both live sources unavailable:", message);
    return Response.json({
      currentTotals: {},
      matchesPlayed: 0,
      lockedThreshold: null,
      decidedChampion: null,
      fetchedAt,
      stale: true,
      source: "none",
    } satisfies LiveApiResponse);
  }
}

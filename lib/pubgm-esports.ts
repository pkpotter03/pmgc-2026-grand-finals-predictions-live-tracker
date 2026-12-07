// Fetch live results from the official PUBG Mobile Esports backend.
//
// esports.pubgmobile.com (the tournament's own site) is a SPA that calls this
// API directly for its own live standings -- it is the primary source
// Liquipedia's volunteer editors themselves copy from, so reading it directly
// removes that human-editing lag entirely rather than just shortening it.
//
// Caveat this module exists to flag: this is UNDOCUMENTED. There is no
// published API contract (unlike Liquipedia's explicit api-terms-of-use), it
// was found by inspecting the official site's own network requests, and it
// could change shape or access rules without notice. Treat it as primary but
// keep lib/liquipedia.ts as a working fallback (wired in app/api/live/route.ts)
// in case it does.
//
// Schema verified against test/fixtures/official/: per-match `total` values
// for every team across all 12 Last Chance matches sum to exactly that team's
// `total` in the overall (days=0,num=0) aggregate -- see test-live.ts.

const API = "https://prod-pubgm-sg-esports.playerinfinite.com/logic/get_event_team_rank";
const EVENT_ID = 6;
export const GRAND_FINALS_PHASE_ID = 20;

const USER_AGENT =
  process.env.PUBGM_ESPORTS_CONTACT ?? "PMGC2026-Dashboard/1.0 (+https://github.com/; contact unset)";

// day 1-2 play 6 matches each, day 3 plays 7 (the Smash Rule's up-to-19th match) -- from the published Grand Finals format.
export const GRAND_FINALS_SCHEDULE: { day: number; num: number }[] = [
  ...Array.from({ length: 6 }, (_, i) => ({ day: 1, num: i + 1 })),
  ...Array.from({ length: 6 }, (_, i) => ({ day: 2, num: i + 1 })),
  ...Array.from({ length: 7 }, (_, i) => ({ day: 3, num: i + 1 })),
];

export type TeamRank = {
  teamId: string;
  team: string;
  /** Pre-scored placement points for this query's scope (already looked up against the points table), not a 1-16 rank. */
  placementPoints: number;
  kills: number;
  total: number;
  wwcd: number;
  /** This team's standing (1 = best) within the scope queried -- for a single match, 1 means they won it. */
  rank: number;
};

export class OfficialApiError extends Error {}

/** Pure parse of the API's JSON body, split out so fixtures can be checked offline without a network call. */
export function parseTeamRankResponse(json: { code: number; msg: string; data?: unknown }): TeamRank[] {
  if (json.code !== 0) throw new OfficialApiError(`official API error code ${json.code}: ${json.msg}`);
  if (!Array.isArray(json.data)) throw new OfficialApiError("official API response missing data array");

  return json.data.map((d: Record<string, unknown>) => ({
    teamId: String(d.team_id),
    team: String(d.team),
    placementPoints: Number(d.placement),
    kills: Number(d.kills),
    total: Number(d.total),
    wwcd: Number(d.wwcd),
    rank: Number(d.rank),
  }));
}

export async function fetchTeamRank(phaseId: number, days = 0, num = 0): Promise<TeamRank[]> {
  const res = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=UTF-8", "User-Agent": USER_AGENT },
    body: JSON.stringify({ event_id: EVENT_ID, phase_id: phaseId, days, num, stats_type: "team" }),
    next: { revalidate: 60 },
  });
  if (!res.ok) throw new OfficialApiError(`official API returned ${res.status}`);
  return parseTeamRankResponse(await res.json());
}

/**
 * Walks the Grand Finals schedule from `startIndex` (0-based) fetching one
 * match at a time, stopping at the first unplayed match (empty response).
 * Matches already played never change, so a caller should persist and extend
 * `played` across polls rather than re-fetching from match 1 every time.
 */
export async function fetchPlayedMatches(startIndex = 0): Promise<TeamRank[][]> {
  const played: TeamRank[][] = [];
  for (let i = startIndex; i < GRAND_FINALS_SCHEDULE.length; i++) {
    const { day, num } = GRAND_FINALS_SCHEDULE[i];
    const result = await fetchTeamRank(GRAND_FINALS_PHASE_ID, day, num);
    if (result.length === 0) break; // not played yet
    played.push(result);
  }
  return played;
}

/** The winner (rank 1) of a single match's result set, or null if ranks are missing/malformed. */
export function matchWinner(matchResult: TeamRank[]): string | null {
  return matchResult.find((r) => r.rank === 1)?.teamId ?? null;
}

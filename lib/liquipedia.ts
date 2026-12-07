// Fetch + parse live match data from the Liquipedia MediaWiki API.
//
// The rendered HTML pages are behind a Cloudflare challenge that blocks both
// plain fetch and headless browsers (confirmed by testing both). The
// MediaWiki API (api.php) is not: it returns plain JSON and is the documented,
// permitted way to read page content -- see
// https://liquipedia.net/api-terms-of-use, which this module honours:
//   - action=parse is capped at 1 request / 30s (we poll at 60s)
//   - a custom User-Agent identifying the project + contact is required
//   - responses must be cached rather than re-fetched for the same data
//   - content is CC-BY-SA 3.0 and must be attributed (done in the UI)

const API_BASE = "https://liquipedia.net/pubgmobile/api.php";
const USER_AGENT =
  process.env.LIQUIPEDIA_CONTACT ?? "PMGC2026-Dashboard/1.0 (+https://github.com/; contact unset)";

export type MatchResult = { placement: number; kills: number };
export type TeamResults = { liquipediaName: string; results: MatchResult[] };

export class LiquipediaError extends Error {}

export async function fetchGrandFinalsWikitext(): Promise<string> {
  const url = `${API_BASE}?action=parse&page=${encodeURIComponent(
    "PUBG_Mobile_Global_Championship/2026/Grand_Finals",
  )}&prop=wikitext&format=json`;

  const res = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, "Accept-Encoding": "gzip" },
    next: { revalidate: 60 }, // collapses concurrent viewers into one upstream call
  });
  if (!res.ok) {
    throw new LiquipediaError(`Liquipedia API returned ${res.status}`);
  }
  const data = await res.json();
  const wikitext = data?.parse?.wikitext?.["*"];
  if (typeof wikitext !== "string") {
    throw new LiquipediaError("Liquipedia API response missing parse.wikitext");
  }
  return wikitext;
}

/**
 * Parses `{{TeamOpponent|name |m1={{MS|placement|kills}} ...}}` blocks out of
 * Grand Finals (or any Bracket/2 match page) wikitext.
 *
 * Argument order is {{MS|placement|kills}}, verified against the completed
 * Last Chance stage (test/fixtures/last-chance.json): reconstructing
 * placement + elimination points from every team's 12 matches under this
 * reading reproduces the published standings exactly (e.g. ns redforce ->
 * 43 placement + 100 elim = 143, XForce Rejects -> 1 + 26 = 27). The reverse
 * reading cannot reconcile -- it would award XForce's first-match {{MS|13|1}}
 * as a 1st-place finish, which their actual 1-point placement total rules out.
 *
 * An unplayed match is `{{MS||}}` (both fields empty) and is skipped, which is
 * how "not yet played" is distinguished from a real 0/0 line.
 */
export function parseBracket(wikitext: string): TeamResults[] {
  const opponentRe = /\|opponent\d+=\{\{TeamOpponent\|([^\n|]+?)\s*((?:\s*\|m\d+=\{\{MS\|[^}]*\}\})+)/g;
  const msRe = /\{\{MS\|(\d*)\|(\d*)\}\}/g;

  const teams: TeamResults[] = [];
  for (const match of wikitext.matchAll(opponentRe)) {
    const liquipediaName = match[1].trim().toLowerCase();
    const results: MatchResult[] = [];
    for (const ms of match[2].matchAll(msRe)) {
      const [, p, k] = ms;
      if (p === "" && k === "") continue; // {{MS||}} = not played yet
      results.push({ placement: Number(p), kills: Number(k) });
    }
    teams.push({ liquipediaName, results });
  }
  return teams;
}

/** Scores a set of matches with the Grand Finals placement table, for cross-checks and the live board alike. */
export function scoreResults(results: MatchResult[], placementPoints: number[]): { place: number; elim: number; total: number } {
  const place = results.reduce((a, r) => a + (placementPoints[r.placement - 1] ?? 0), 0);
  const elim = results.reduce((a, r) => a + r.kills, 0);
  return { place, elim, total: place + elim };
}

/** Each team's point total using only their first `uptoMatch` results. */
export function totalsThroughMatch(resultsByTeam: MatchResult[][], placementPoints: number[], uptoMatch: number): number[] {
  return resultsByTeam.map((results) => scoreResults(results.slice(0, uptoMatch), placementPoints).total);
}

/**
 * Replays real match history under the Smash Rule and returns the index of
 * a team already crowned champion, or null if the title isn't decided yet.
 * Mirrors the eligibility-before-points-applied timing used by
 * `simulateFrom` in simulate.ts -- the same rule applied to real results
 * instead of simulated ones, so a live tracker can stop polling the moment
 * the real event has actually ended.
 */
export function resolveDecidedChampion(
  resultsByTeam: MatchResult[][],
  placementPoints: number[],
  matchPointAfter: number,
  matchPointBonus: number,
): number | null {
  const matchesPlayed = Math.max(0, ...resultsByTeam.map((r) => r.length));
  if (matchesPlayed < matchPointAfter) return null;

  const totals = new Array(resultsByTeam.length).fill(0);
  let threshold: number | null = null;

  for (let match = 1; match <= matchesPlayed; match++) {
    const winnerIdx = resultsByTeam.findIndex((r) => r[match - 1]?.placement === 1);
    if (threshold !== null && winnerIdx !== -1 && totals[winnerIdx] >= threshold) {
      return winnerIdx;
    }
    resultsByTeam.forEach((r, i) => {
      const res = r[match - 1];
      if (!res) return;
      totals[i] += (placementPoints[res.placement - 1] ?? 0) + res.kills;
    });
    if (match === matchPointAfter) {
      threshold = Math.max(...totals) + matchPointBonus;
    }
  }
  return null;
}

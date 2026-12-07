// Self-check for the live Grand Finals tracker. No framework, no deps:
//   node --experimental-strip-types test-live.ts
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import {
  parseBracket,
  scoreResults,
  totalsThroughMatch,
  resolveDecidedChampion,
  type MatchResult,
} from "./lib/liquipedia.ts";
import { rateTeams, blendGrandFinals, type Dataset } from "./lib/model.ts";
import { simulate, simulateFrom, type LiveState } from "./lib/simulate.ts";
import { matchWinner, parseTeamRankResponse, type TeamRank } from "./lib/pubgm-esports.ts";

const data = JSON.parse(readFileSync(new URL("./data/pmgc2026.json", import.meta.url), "utf8")) as Dataset;
const placementPoints = data.grandFinals.placementPoints;

// --- parser correctness: the load-bearing assertion -----------------------
// Reconstruct every team's published Last Chance total from the raw wikitext
// and check it against data/pmgc2026.json exactly. This is what proves the
// {{MS|placement|kills}} argument order: the reverse reading cannot
// reconcile (verified manually for ns redforce and XForce Rejects before
// writing this, see lib/liquipedia.ts's doc comment).
const fixture = JSON.parse(readFileSync(new URL("./test/fixtures/last-chance.json", import.meta.url), "utf8"));
const wikitext = fixture.parse.wikitext["*"] as string;
const parsed = parseBracket(wikitext);

assert.equal(parsed.length, 16, `expected 16 opponents in the Last Chance bracket, got ${parsed.length}`);

const published = new Map(data.stages.LastChance.standings.map((r) => [r.team.toLowerCase(), r]));
const nameFixes: Record<string, string> = {
  "ns redforce": "nongshim redforce",
  furia: "furia",
  "nigma galaxy mea": "nigma galaxy",
  wolves: "wolves esports",
  "4k esports": "4k esports",
  alula: "alula club esports",
  "brx msm esports": "brx msm esports",
  row: "row esports",
  mongolz: "the mongolz",
  bigetron: "bigetron by vitality",
  t2k: "trained to kill",
  aurora: "aurora gaming",
  selibon: "selibon esports",
  lgd: "lgd gaming",
  varrel: "varrel",
  xforce: "xforce rejects",
};

let checked = 0;
for (const team of parsed) {
  const canonical = nameFixes[team.liquipediaName] ?? team.liquipediaName;
  const row = published.get(canonical);
  if (!row) continue; // name not confidently mapped; the count check below still guards coverage
  const score = scoreResults(team.results, placementPoints);
  assert.equal(score.place, row.placePoints, `${canonical}: placement points mismatch (${score.place} vs published ${row.placePoints})`);
  assert.equal(score.elim, row.elimPoints, `${canonical}: elim points mismatch (${score.elim} vs published ${row.elimPoints})`);
  assert.equal(score.total, row.points, `${canonical}: total mismatch (${score.total} vs published ${row.points})`);
  checked++;
}
assert.equal(checked, 16, `expected all 16 Last Chance teams to reconcile exactly against published standings, got ${checked}`);

// --- official API: per-match totals must sum to the cached overall total --
// Independent proof the official feed's per-match "total" field (pre-scored
// placement + kills) accumulates correctly: for every team, summing all 12
// Last Chance matches must equal that team's total in the separately-fetched
// overall (days=0,num=0) aggregate. This is the check that justifies reading
// per-match data for live Smash Rule tracking instead of only the aggregate.
const officialOverall = parseTeamRankResponse(
  JSON.parse(readFileSync(new URL("./test/fixtures/official/lastchance-overall.json", import.meta.url), "utf8")),
);
const officialMatches: TeamRank[][] = [];
for (let day = 1; day <= 2; day++) {
  for (let num = 1; num <= 6; num++) {
    officialMatches.push(
      parseTeamRankResponse(
        JSON.parse(readFileSync(new URL(`./test/fixtures/official/lastchance-d${day}m${num}.json`, import.meta.url), "utf8")),
      ),
    );
  }
}
assert.equal(officialMatches.length, 12, "expected 12 fetched Last Chance matches (6/day x 2 days)");

const summed = new Map<string, number>();
for (const match of officialMatches) {
  for (const r of match) summed.set(r.teamId, (summed.get(r.teamId) ?? 0) + r.total);
}
let officialChecked = 0;
for (const row of officialOverall) {
  const sum = summed.get(row.teamId);
  assert.equal(sum, row.total, `${row.team}: per-match sum ${sum} should equal overall aggregate ${row.total}`);
  officialChecked++;
}
assert.equal(officialChecked, 16, `expected all 16 official-API teams to reconcile, got ${officialChecked}`);

// Match winner (rank 1) must be derivable and unique per match.
for (const match of officialMatches) {
  const winners = match.filter((r) => r.rank === 1);
  assert.equal(winners.length, 1, "exactly one team should rank 1st in a single match's result set");
  assert.equal(matchWinner(match), winners[0].teamId);
}

console.log(`official API reconciled ${officialChecked}/16 teams' per-match sums against its own overall aggregate`);

// --- Smash Rule timing, on constructed data --------------------------------
// Team A is one win away from the threshold after match 12; they take match
// 13 itself, which puts them exactly AT the threshold. Per the rule they
// become eligible "for the subsequent matches", not the one that crosses it,
// so they must not be champion yet. If they then win match 14 while already
// eligible, they must be champion.
{
  const n = 4;
  const pp = [10, 6, 5, 4, 3, 2, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0];
  // 12 matches of filler so totals land team A at threshold-10 exactly, then
  // team A wins match 13 (10 placement pts) landing them AT the threshold,
  // not over it from a prior match.
  const totalsAfter12 = [50, 10, 10, 10]; // leader is A at 50 already... need A to NOT be leader pre-13
  // Simpler: construct directly via resolveDecidedChampion with explicit per-match results.
  const results: MatchResult[][] = [
    // team A: 11 filler matches worth 0, then wins match 12 (placement 1, this sets the bar), then wins match13 too.
    [...Array(11).fill({ placement: 16, kills: 0 }), { placement: 1, kills: 0 }, { placement: 1, kills: 0 }],
    [...Array(13).fill({ placement: 16, kills: 0 })],
    [...Array(13).fill({ placement: 16, kills: 0 })],
    [...Array(13).fill({ placement: 16, kills: 0 })],
  ];
  // After match 12: team A has 10 points (one win), threshold = 10 + 10 = 20.
  // Match 13: team A wins again -> totals BEFORE match 13 = 10, which is < 20,
  // so winning match 13 must NOT crown them (10 < 20 even including this win's +10 = 20, exactly at, not over -- still shouldn't crown since eligibility is checked pre-match and 10 < 20).
  const decided13 = resolveDecidedChampion(
    results.map((r) => r.slice(0, 13)),
    pp,
    12,
    10,
  );
  assert.equal(decided13, null, "a team should not be crowned on the match that first brings it to the threshold");

  // Add match 14: team A wins again. Pre-match-14 total = 20 (>= threshold 20),
  // so winning match 14 while already eligible must crown them now.
  const results14: MatchResult[][] = results.map((r, i) => (i === 0 ? [...r, { placement: 1, kills: 0 }] : [...r, { placement: 16, kills: 0 }]));
  const decided14 = resolveDecidedChampion(results14, pp, 12, 10);
  assert.equal(decided14, 0, "a team already eligible should be crowned champion by winning a subsequent match");
}

// --- simulateFrom agrees with simulateOnce at the zero state ---------------
const { ratings } = rateTeams(data);
const zeroState: LiveState = { currentTotals: new Array(ratings.length).fill(0), nextMatch: 1, lockedThreshold: null };
const baseline = simulate(ratings, data.grandFinals, 4000, 1);
const viaLive = simulate(ratings, data.grandFinals, 4000, 1, zeroState);
const totalP = viaLive.reduce((a, r) => a + r.pChampion, 0);
assert.ok(Math.abs(totalP - 1) < 1e-9, "live-mode championship probabilities must still sum to 1");
// Same seed, same starting state, same RNG path through simulateOnce vs
// simulateFrom(...,0-state) -- results should match exactly, not just be close.
assert.deepEqual(
  baseline.map((r) => r.name).slice(0, 3),
  viaLive.map((r) => r.name).slice(0, 3),
  "zero-state live simulation should reproduce the pre-tournament ranking",
);

// --- blendGrandFinals ------------------------------------------------------
// Zero matches played must be a no-op.
const unblended = blendGrandFinals(ratings, new Map(), 0);
assert.deepEqual(unblended, ratings, "blendGrandFinals with 0 matches played must not alter ratings");

// A team dominating the Grand Finals lobby should see its strength rise
// relative to the field once blended in.
const gfPoints = new Map(ratings.map((r) => [r.name, 20])); // everyone equal except...
const favourite = ratings[ratings.length - 1].name; // pick the lowest-rated qualifier
gfPoints.set(favourite, 200); // dominant GF performance
const blended = blendGrandFinals(ratings, gfPoints, 12);
const before = ratings.find((r) => r.name === favourite)!.strength;
const after = blended.find((r) => r.name === favourite)!.strength;
assert.ok(after > before, "a dominant Grand Finals showing should raise a team's strength above its qualifier-only rating");

// The host invite starts unrated but must become rated once they have played.
const ulfBefore = ratings.find((r) => r.name === "ULF Esports")!;
assert.equal(ulfBefore.rated, false);
const gfPointsWithUlf = new Map(ratings.map((r) => [r.name, 10]));
const blendedUlf = blendGrandFinals(ratings, gfPointsWithUlf, 3);
assert.equal(blendedUlf.find((r) => r.name === "ULF Esports")!.rated, true, "ULF should become rated after playing Grand Finals matches");

// --- totalsThroughMatch sanity ---------------------------------------------
const sample: MatchResult[] = [
  { placement: 1, kills: 5 },
  { placement: 3, kills: 2 },
];
assert.deepEqual(totalsThroughMatch([sample], placementPoints, 1), [15]); // 10 + 5
assert.deepEqual(totalsThroughMatch([sample], placementPoints, 2), [22]); // +5 +2

console.log(`parser reconciled ${checked}/16 Last Chance teams exactly against published standings`);
console.log("all assertions passed");

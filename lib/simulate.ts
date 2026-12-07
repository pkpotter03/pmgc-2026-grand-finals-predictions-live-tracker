// Monte Carlo over the actual Grand Finals format.
//
// A strength rating is not a win probability. The Grand Finals run up to 19
// matches under the Smash Rule, where the champion must take a WWCD *while
// match-point eligible* -- so the title can be stolen by a team that never
// led on points. The only honest way to turn ratings into championship odds
// is to play the format out.
//
// Both knobs below are fit by maximum likelihood against real outcomes from
// the four qualifying lobbies (48 team-stage rows, each with real
// WWCD counts and real elimination points) rather than guessed -- see
// `fitCalibration` and test-model.ts, which refits and checks the numbers
// below haven't drifted.

import type { Dataset, Rating } from "./model.ts";
import { stageZScores, STAGE_IDS } from "./model.ts";

export type SimResult = {
  name: string;
  qualifiedVia: Rating["qualifiedVia"];
  strength: number;
  se: number;
  rated: boolean;
  observations: Rating["observations"];
  pChampion: number;
  pTop4: number;
  expectedPoints: number;
  meanRank: number;
};

// Fit by maximising likelihood of observed WWCD/elimination outcomes against
// within-lobby z-scores across all four stages (see fitCalibration). Hardcoded
// here so simulate() doesn't need the full dataset just to run; test-model.ts
// reruns the fit and fails if these drift from the data.
const TEMP = 1.423;
const ELIM_STRENGTH_COEF = 0.256;
const ELIMS_PER_MATCH = 66.4;

/** Deterministic PRNG so the statically prerendered page is stable across builds. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rnd: () => number): number {
  const u = 1 - rnd(); // keep non-zero for log()
  const v = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function poisson(lambda: number, rnd: () => number): number {
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= rnd();
  } while (p > L);
  return k - 1;
}

/**
 * Sample a full finishing order via Plackett-Luce: repeatedly draw the next
 * placement proportional to remaining weight. Standard model for rank data;
 * gives correlated placements and a single WWCD per match for free.
 */
export function plackettLuce(weights: number[], rnd: () => number): number[] {
  const remaining = weights.map((w, i) => ({ i, w }));
  const order: number[] = [];
  let total = remaining.reduce((a, r) => a + r.w, 0);

  while (remaining.length > 0) {
    let target = rnd() * total;
    let picked = remaining.length - 1;
    for (let j = 0; j < remaining.length; j++) {
      target -= remaining[j].w;
      if (target <= 0) {
        picked = j;
        break;
      }
    }
    order.push(remaining[picked].i);
    total -= remaining[picked].w;
    remaining.splice(picked, 1);
  }
  return order;
}

/** softmax log-likelihood of integer `counts` against weight exp(z*coef), used by both fits below. */
function weightedLogLik(z: number[], counts: number[], coef: number): number {
  const w = z.map((zi) => Math.exp(zi * coef));
  const total = w.reduce((a, b) => a + b, 0);
  return z.reduce((acc, _, i) => acc + counts[i] * Math.log(w[i] / total), 0);
}

function goldenSectionMax(f: (x: number) => number, lo: number, hi: number, iters = 60): number {
  const phi = (Math.sqrt(5) - 1) / 2;
  let a = lo;
  let b = hi;
  let c = b - phi * (b - a);
  let d = a + phi * (b - a);
  for (let i = 0; i < iters; i++) {
    if (f(c) > f(d)) {
      b = d;
    } else {
      a = c;
    }
    c = b - phi * (b - a);
    d = a + phi * (b - a);
  }
  return (a + b) / 2;
}

/**
 * Fits TEMP (match-win concentration) against real WWCD counts and
 * ELIM_STRENGTH_COEF against real elimination points, independently, by
 * maximum likelihood over all four qualifying lobbies. Both use within-lobby
 * z (not the cross-lobby adjusted/shrunk rating), because the outcome being
 * explained happened entirely within that one lobby's field.
 */
export function fitCalibration(data: Dataset): { temp: number; elimCoef: number; elimsPerMatch: number } {
  const perStage = STAGE_IDS.map((s) => {
    const stage = data.stages[s];
    const z = stageZScores(stage);
    const order = stage.standings.map((r) => r.team);
    return {
      z: order.map((t) => z.get(t)!),
      wwcd: stage.standings.map((r) => r.wwcd),
      elim: stage.standings.map((r) => r.elimPoints),
      matches: stage.matches,
    };
  });

  // exp(z/T) == exp(z * (1/T)); fit the rate 1/T directly, then invert, so the
  // search variable has the same "bigger = more concentrated" direction as
  // the elimination fit.
  const rate = goldenSectionMax(
    (r) => perStage.reduce((acc, s) => acc + weightedLogLik(s.z, s.wwcd, r), 0),
    0.05,
    10,
  );
  const elimCoef = goldenSectionMax(
    (c) => perStage.reduce((acc, s) => acc + weightedLogLik(s.z, s.elim, c), 0),
    0.01,
    3,
  );
  const elimsPerMatch =
    perStage.reduce((acc, s) => acc + s.elim.reduce((a, b) => a + b, 0), 0) /
    perStage.reduce((acc, s) => acc + s.matches, 0);

  return { temp: 1 / rate, elimCoef, elimsPerMatch };
}

/**
 * Plays a Grand Finals forward from an arbitrary state. `initialTotals` and
 * `startMatch` let a live tracker resume mid-event from real results instead
 * of simulating from scratch; `lockedThreshold` lets it pass in a threshold
 * already fixed by real match-12 totals rather than a simulated one.
 *
 * Smash Rule correctness: eligibility is checked against each team's totals
 * as they stood *before* the current match is scored, never after. The rule
 * is "becomes eligible for the subsequent matches" -- a team must already be
 * over the threshold entering a match to be crowned by winning it; crossing
 * the threshold via that match's own points does not count. (An earlier
 * version of this function checked eligibility post-score, which could crown
 * a team on the very match that first put them over the line.)
 */
export function simulateFrom(
  strengths: number[],
  gf: Dataset["grandFinals"],
  rnd: () => number,
  initialTotals: number[],
  startMatch: number,
  lockedThreshold: number | null,
): { totals: number[]; champion: number } {
  const totals = [...initialTotals];
  const weights = strengths.map((s) => Math.exp(s / TEMP));
  const elimWeights = strengths.map((s) => Math.exp(s * ELIM_STRENGTH_COEF));
  const elimTotal = elimWeights.reduce((a, b) => a + b, 0);

  let threshold = lockedThreshold;
  let champion = -1;

  for (let match = startMatch; match <= gf.matches; match++) {
    const order = plackettLuce(weights, rnd);

    if (threshold !== null) {
      const winner = order[0];
      if (totals[winner] >= threshold) {
        champion = winner;
      }
    }

    order.forEach((team, place) => {
      const placementPts = gf.placementPoints[place] ?? 0;
      const elims = poisson((elimWeights[team] / elimTotal) * ELIMS_PER_MATCH, rnd);
      totals[team] += placementPts + elims;
    });

    if (champion !== -1) break;

    if (match === gf.matchPointAfter) {
      threshold = Math.max(...totals) + gf.matchPointBonus;
    }
  }

  if (champion === -1) {
    champion = totals.reduce((best, pts, i) => (pts > totals[best] ? i : best), 0);
  }

  return { totals, champion };
}

/** Plays one Grand Finals from scratch. Returns final totals and the champion's index. */
function simulateOnce(
  strengths: number[],
  gf: Dataset["grandFinals"],
  rnd: () => number,
): { totals: number[]; champion: number } {
  return simulateFrom(strengths, gf, rnd, new Array(strengths.length).fill(0), 1, null);
}

export type LiveState = {
  /** Real accumulated totals so far, in the same team order as `ratings`. */
  currentTotals: number[];
  /** Next match to simulate (1-indexed). */
  nextMatch: number;
  /** Smash Rule threshold, if already fixed by real match-12 totals; null if not yet reached. */
  lockedThreshold: number | null;
};

export function simulate(
  ratings: Rating[],
  gf: Dataset["grandFinals"],
  runs = 10000,
  seed = 20261211,
  live?: LiveState,
): SimResult[] {
  const rnd = mulberry32(seed);
  const n = ratings.length;

  const championships = new Array<number>(n).fill(0);
  const top4 = new Array<number>(n).fill(0);
  const pointsSum = new Array<number>(n).fill(0);
  const rankSum = new Array<number>(n).fill(0);

  for (let run = 0; run < runs; run++) {
    // Resample each rating from its own error bar, so a team known from 12
    // matches carries visibly more uncertainty than one known from 36.
    const strengths = ratings.map((r) => r.strength + r.se * gaussian(rnd));
    const { totals, champion } = live
      ? simulateFrom(strengths, gf, rnd, live.currentTotals, live.nextMatch, live.lockedThreshold)
      : simulateOnce(strengths, gf, rnd);

    championships[champion]++;

    const order = totals.map((pts, i) => ({ i, pts })).sort((a, b) => b.pts - a.pts);
    order.forEach(({ i }, place) => {
      rankSum[i] += place + 1;
      if (place < 4) top4[i]++;
    });
    totals.forEach((pts, i) => (pointsSum[i] += pts));
  }

  return ratings
    .map((r, i) => ({
      name: r.name,
      qualifiedVia: r.qualifiedVia,
      strength: r.strength,
      se: r.se,
      rated: r.rated,
      observations: r.observations,
      pChampion: championships[i] / runs,
      pTop4: top4[i] / runs,
      expectedPoints: pointsSum[i] / runs,
      meanRank: rankSum[i] / runs,
    }))
    .sort((a, b) => b.pChampion - a.pChampion);
}

/** Calibration helper: spread of team totals over a `matches`-long lobby. */
export function simulatedSpread(
  strengths: number[],
  placementPoints: number[],
  matches: number,
  runs = 300,
  seed = 7,
): number {
  const rnd = mulberry32(seed);
  const spreads: number[] = [];
  for (let run = 0; run < runs; run++) {
    const { totals } = simulateOnce(
      strengths,
      { matches, placementPoints, matchPointAfter: matches + 1, matchPointBonus: 0 },
      rnd,
    );
    const m = totals.reduce((a, b) => a + b, 0) / totals.length;
    spreads.push(Math.sqrt(totals.reduce((a, t) => a + (t - m) ** 2, 0) / totals.length));
  }
  return spreads.reduce((a, b) => a + b, 0) / spreads.length;
}

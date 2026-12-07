// Field-adjusted strength ratings for PMGC 2026 Grand Finals teams.
//
// Core insight: each stage is a 16-team / 12-match lobby, so the points pool
// is mechanically fixed -- verified against the real data: placement points
// sum to exactly 384 (= 32/match) in every single lobby. The mean therefore
// carries no information about how strong a field was; only a team's
// position *within its own lobby* does.
//
// The format is not a straight line, it is a DAG: the Gauntlet's bottom 10
// split 5-and-5 into Group Green and Group Red, and each group's 4th-11th (8
// teams) drop into Last Chance. Those ~26 shared teams are what let us put
// all four lobbies on one comparable scale.

export type StageId = "Gauntlet" | "GroupGreen" | "GroupRed" | "LastChance";
export type Path = StageId | "Host";

export type StageRow = {
  team: string;
  points: number;
  placePoints: number;
  elimPoints: number;
  wwcd: number;
};
export type Stage = { matches: number; standings: StageRow[] };

export type Finalist = { name: string; qualifiedVia: Path; liquipediaName?: string; officialTeamId?: string };

export type Dataset = {
  stages: Record<StageId, Stage>;
  cascade: { from: StageId; to: StageId }[];
  finalists: Finalist[];
  grandFinals: {
    matches: number;
    placementPoints: number[];
    matchPointAfter: number;
    matchPointBonus: number;
  };
};

export type Observation = { stage: StageId; points: number; z: number; adjusted: number };

export type Rating = {
  name: string;
  qualifiedVia: Path;
  liquipediaName?: string;
  strength: number;
  se: number;
  rated: boolean;
  observations: Observation[];
};

export const STAGE_IDS: StageId[] = ["Gauntlet", "GroupGreen", "GroupRed", "LastChance"];

// How much of a 12-match result reflects true strength rather than variance.
// Used for two things that must agree with each other:
//  1. Stripping regression-to-the-mean out of the bridge estimates: the
//     Gauntlet->Group bridge teams are that lobby's *bottom 10*, so they
//     would rebound toward the mean even against an identical field.
//  2. Splitting the variance of a within-lobby z-score (variance 1 by
//     construction): reliability 0.7 means true strength accounts for 0.7 of
//     it and single-stage noise for the remaining 0.3.
// ponytail: single global reliability; estimate per-edge if match-level
// results ever become available -- there are now 4 independent bridges
// (Gauntlet->Green, Gauntlet->Red, Green->LastChance, Red->LastChance) which
// would let the data speak for itself rather than assuming one number.
const RELIABILITY = 0.7;
const PRIOR_VAR = RELIABILITY;
const NOISE_VAR = 1 - RELIABILITY;

export function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

export function stdev(xs: number[]): number {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2)));
}

/** Within-lobby z-scores, computed over the whole field including non-qualifiers. */
export function stageZScores(stage: Stage): Map<string, number> {
  const pts = stage.standings.map((r) => r.points);
  const m = mean(pts);
  const sd = stdev(pts) || 1;
  return new Map(stage.standings.map((r) => [r.team, (r.points - m) / sd]));
}

/**
 * How much easier field B was than field A, in z units, from the teams that
 * played both. `meanB - r * meanA` rather than `meanB - meanA` removes the
 * share of the shift that is just regression to the mean.
 */
export function fieldGap(
  zA: Map<string, number>,
  zB: Map<string, number>,
  reliability = RELIABILITY,
): { gap: number; shared: string[] } {
  const shared = [...zA.keys()].filter((t) => zB.has(t));
  if (shared.length === 0) return { gap: 0, shared };
  const mA = mean(shared.map((t) => zA.get(t)!));
  const mB = mean(shared.map((t) => zB.get(t)!));
  return { gap: mB - reliability * mA, shared };
}

export type Bridge = { from: StageId; to: StageId; gap: number; shared: number };

/**
 * Cumulative "ease" offset per stage over the cascade DAG, anchored at
 * Gauntlet = 0. A stage reached by more than one edge (Last Chance, fed by
 * both groups) takes the shared-team-weighted average of its incoming
 * estimates -- each edge is an independent measurement of the same offset.
 */
export function stageOffsets(
  stages: Record<StageId, Stage>,
  cascade: { from: StageId; to: StageId }[],
): { offsets: Record<StageId, number>; bridges: Bridge[] } {
  const z = Object.fromEntries(
    STAGE_IDS.map((s) => [s, stageZScores(stages[s])]),
  ) as Record<StageId, Map<string, number>>;

  const offsets: Partial<Record<StageId, number>> = { Gauntlet: 0 };
  const bridges: Bridge[] = [];
  const incoming = new Map<StageId, { estimate: number; weight: number }[]>();

  // Cascade is a small DAG (4 edges here); a fixed-point pass is simpler and
  // just as correct as a real topological sort for this size.
  const pending = [...cascade];
  let guard = pending.length * pending.length + 1;
  while (pending.length > 0 && guard-- > 0) {
    const edge = pending.shift()!;
    if (offsets[edge.from] === undefined) {
      pending.push(edge); // source not resolved yet, retry after others
      continue;
    }
    const { gap, shared } = fieldGap(z[edge.from], z[edge.to]);
    bridges.push({ from: edge.from, to: edge.to, gap, shared: shared.length });
    const estimate = offsets[edge.from]! + gap;
    const list = incoming.get(edge.to) ?? [];
    list.push({ estimate, weight: shared.length });
    incoming.set(edge.to, list);
    offsets[edge.to] = list.reduce((a, e) => a + e.estimate * e.weight, 0) / list.reduce((a, e) => a + e.weight, 0);
  }

  return { offsets: offsets as Record<StageId, number>, bridges };
}

/**
 * Empirical between-stage swing, from teams appearing in more than one
 * lobby. Reported as a diagnostic only -- NOISE_VAR drives the actual error
 * bars, because this figure rests on relatively few shared teams and is
 * easily dominated by one outlier run.
 */
function residualSpread(observationsByTeam: Map<string, Observation[]>): number {
  const deviations: number[] = [];
  let groups = 0;
  for (const obs of observationsByTeam.values()) {
    if (obs.length < 2) continue;
    groups++;
    const m = mean(obs.map((o) => o.adjusted));
    for (const o of obs) deviations.push(o.adjusted - m);
  }
  const df = deviations.length - groups;
  if (df < 1) return Math.sqrt(NOISE_VAR);
  return Math.sqrt(deviations.reduce((a, d) => a + d * d, 0) / df);
}

/**
 * Prior mean: the average adjusted z of every distinct team in the
 * tournament, not just the finalists. Finalists are a selected elite, so
 * shrinking them toward the *whole field* is what lets the data -- rather
 * than the fact they qualified -- be the thing that lifts them.
 */
function fieldPriorMean(
  stages: Record<StageId, Stage>,
  offsets: Record<StageId, number>,
  z: Record<StageId, Map<string, number>>,
): number {
  const perTeam = new Map<string, number[]>();
  for (const stage of STAGE_IDS) {
    for (const row of stages[stage].standings) {
      const adj = z[stage].get(row.team)! - offsets[stage];
      perTeam.set(row.team, [...(perTeam.get(row.team) ?? []), adj]);
    }
  }
  return mean([...perTeam.values()].map(mean));
}

export function rateTeams(data: Dataset): {
  ratings: Rating[];
  offsets: Record<StageId, number>;
  bridges: Bridge[];
  residualSD: number;
  priorMean: number;
} {
  const { offsets, bridges } = stageOffsets(data.stages, data.cascade);
  const z = Object.fromEntries(
    STAGE_IDS.map((s) => [s, stageZScores(data.stages[s])]),
  ) as Record<StageId, Map<string, number>>;

  // Every stage a finalist appeared in counts, not just the one they
  // qualified through. Nongshim RedForce played all three rounds of the
  // cascade (Gauntlet, Group Green, Last Chance); scoring them on their best
  // 12 matches alone is what put them top of an earlier version of this model.
  const observationsByTeam = new Map<string, Observation[]>();
  for (const { name } of data.finalists) {
    const obs: Observation[] = [];
    for (const stage of STAGE_IDS) {
      const zi = z[stage].get(name);
      if (zi === undefined) continue;
      const points = data.stages[stage].standings.find((r) => r.team === name)!.points;
      obs.push({ stage, points, z: zi, adjusted: zi - offsets[stage] });
    }
    observationsByTeam.set(name, obs);
  }

  const residualSD = residualSpread(observationsByTeam);
  const priorMean = fieldPriorMean(data.stages, offsets, z);

  // Hierarchical shrinkage. A team seen once has 70% of its apparent edge
  // treated as real and 30% as luck; a team seen three times keeps ~88%. This
  // is what stops a single hot split outranking a sustained record, and it
  // hands the better-measured team a tighter posterior at the same time.
  const ratings = data.finalists.map(({ name, qualifiedVia, liquipediaName }) => {
    const observations = observationsByTeam.get(name)!;
    const n = observations.length;
    const precision = 1 / PRIOR_VAR + n / NOISE_VAR;
    const sum = observations.reduce((a, o) => a + o.adjusted, 0);
    return {
      name,
      qualifiedVia,
      liquipediaName,
      // n = 0 collapses this to the prior -- exactly right for a host
      // invitee with no competitive record, no floor hack required.
      strength: (priorMean / PRIOR_VAR + sum / NOISE_VAR) / precision,
      se: Math.sqrt(1 / precision),
      rated: n > 0,
      observations,
    };
  });

  ratings.sort((a, b) => b.strength - a.strength);
  return { ratings, offsets, bridges, residualSD, priorMean };
}

/**
 * Updates qualifier-based ratings with Grand Finals results played so far.
 * All 16 finalists share one lobby, so a within-lobby z-score of their
 * current GF points works directly, the same treatment as every qualifying
 * stage. Absolute GF field strength is irrelevant here (it is one fixed
 * group of exactly these 16 teams), so only the *relative* z matters and no
 * ease offset is needed.
 *
 * Bayesian update: the qualifier rating (strength, se) is the prior; the GF
 * z-score is new evidence with noise variance that shrinks as more matches
 * are played, so 12 GF matches carry the same weight as one full qualifying
 * stage, and partial progress nudges proportionally rather than overriding.
 * A team with zero qualifier observations (the host invite) starts this
 * update from the field prior and becomes genuinely rated the moment they
 * have played at least one Grand Finals match.
 */
export function blendGrandFinals(
  ratings: Rating[],
  gfPoints: Map<string, number>,
  matchesPlayed: number,
): Rating[] {
  if (matchesPlayed <= 0) return ratings;

  const names = ratings.map((r) => r.name);
  const pts = names.map((n) => gfPoints.get(n) ?? 0);
  const z = new Map(names.map((n, i) => [n, (pts[i] - mean(pts)) / (stdev(pts) || 1)]));

  const noiseVarGF = NOISE_VAR * (12 / matchesPlayed);

  return ratings.map((r) => {
    const zi = z.get(r.name);
    if (zi === undefined) return r;
    const priorPrecision = 1 / r.se ** 2;
    const precision = priorPrecision + 1 / noiseVarGF;
    return {
      ...r,
      strength: (r.strength * priorPrecision + zi / noiseVarGF) / precision,
      se: Math.sqrt(1 / precision),
      rated: true,
    };
  });
}

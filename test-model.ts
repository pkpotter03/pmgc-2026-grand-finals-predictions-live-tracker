// Self-check for the prediction model. No framework, no deps:
//   node --experimental-strip-types test-model.ts
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { rateTeams, stageZScores, fieldGap, mean, stdev, STAGE_IDS } from "./lib/model.ts";
import type { Dataset } from "./lib/model.ts";
import { simulate, plackettLuce, simulatedSpread, fitCalibration } from "./lib/simulate.ts";

const data = JSON.parse(readFileSync(new URL("./data/pmgc2026.json", import.meta.url), "utf8")) as Dataset;

// The whole model rests on lobby point pools being fixed. Verified directly
// against the source data: every stage's placement points sum to exactly 384
// (= 32/match) and wwcd sums to exactly 12 (one per match).
for (const s of STAGE_IDS) {
  const rows = data.stages[s].standings;
  const placeSum = rows.reduce((a, r) => a + r.placePoints, 0);
  const wwcdSum = rows.reduce((a, r) => a + r.wwcd, 0);
  assert.equal(placeSum, 384, `${s}: placePoints should sum to 384, got ${placeSum}`);
  assert.equal(wwcdSum, 12, `${s}: wwcd should sum to 12 (one per match), got ${wwcdSum}`);
}
const means = STAGE_IDS.map((s) => mean(data.stages[s].standings.map((r) => r.points)));
assert.ok(
  Math.max(...means) - Math.min(...means) < 2,
  `lobby means should be near-identical, got ${means.map((m) => m.toFixed(2)).join(", ")}`,
);

const { ratings, offsets, bridges, priorMean } = rateTeams(data);

// The Gauntlet's bottom 10 split 5-and-5 into the two groups; each group's
// 4th-11th (8 teams) drop into Last Chance. If the roster ever changes these
// counts are the first thing to recheck.
const edgeShared = Object.fromEntries(bridges.map((b) => [`${b.from}->${b.to}`, b.shared]));
assert.equal(edgeShared["Gauntlet->GroupGreen"], 5);
assert.equal(edgeShared["Gauntlet->GroupRed"], 5);
assert.equal(edgeShared["GroupGreen->LastChance"], 8);
assert.equal(edgeShared["GroupRed->LastChance"], 8);
assert.equal(offsets.Gauntlet, 0, "Gauntlet is the anchor");

// Green and Red were NOT comparably strong fields -- confirmed by two
// independent bridges. Gauntlet->Green (0.483) > Gauntlet->Red (0.311), and
// separately Green->LastChance (0.284) > Red->LastChance (-0.385). Different
// magnitudes, but both agree Green was the easier group; two independent
// routes landing on the same sign is corroboration, not noise. This is
// exactly the asymmetry pooling the groups would have erased, and it is why
// the dataset keeps them separate rather than one 32-team GroupStage.
const gauntletToGreen = fieldGap(stageZScores(data.stages.Gauntlet), stageZScores(data.stages.GroupGreen)).gap;
const gauntletToRed = fieldGap(stageZScores(data.stages.Gauntlet), stageZScores(data.stages.GroupRed)).gap;
const greenToLC = fieldGap(stageZScores(data.stages.GroupGreen), stageZScores(data.stages.LastChance)).gap;
const redToLC = fieldGap(stageZScores(data.stages.GroupRed), stageZScores(data.stages.LastChance)).gap;
assert.ok(gauntletToGreen > gauntletToRed, "Green should read easier than Red via the Gauntlet bridge");
assert.ok(greenToLC > redToLC, "Green should read easier than Red via the Last Chance bridge");
assert.ok(offsets.GroupGreen > offsets.GroupRed, "Green's final offset should exceed Red's");

// The regression this rebuild exists to fix. Nongshim RedForce won Last
// Chance with 143 points, but across all 36 matches they played (Gauntlet 82
// / Group Green 89 / Last Chance 143) they are not the best team in the field.
const byName = new Map(ratings.map((r) => [r.name, r]));
const nongshim = byName.get("Nongshim RedForce")!;
assert.equal(nongshim.observations.length, 3, "Nongshim played all three rounds of the cascade");
for (const top of ["Alpha7 Esports", "Team Flash", "AK Gold Esports"]) {
  assert.ok(
    byName.get(top)!.strength > nongshim.strength,
    `${top} should out-rate Nongshim RedForce once fields are levelled`,
  );
}

// Shrinkage must be gentler on better-evidenced teams: Nongshim's 3-stage
// rating should survive the pull toward the field mean better than a
// 1-stage team's does, and carry a tighter error bar for the same reason.
assert.ok(nongshim.se < byName.get("Alpha7 Esports")!.se);
const pull = (r: typeof nongshim) => {
  const raw = mean(r.observations.map((o) => o.adjusted));
  return Math.abs(raw - r.strength) / Math.abs(raw - priorMean);
};
assert.ok(pull(nongshim) < pull(byName.get("Alpha7 Esports")!), "a 3-stage rating should shrink less than a 1-stage rating");
assert.ok(priorMean < 0, "field prior sits below the finalists, who are a selected elite");

// The host invitee has no competitive record. With zero observations the
// posterior must fall back to exactly the prior -- never an invented score.
const ulf = byName.get("ULF Esports")!;
assert.equal(ulf.rated, false);
assert.equal(ulf.observations.length, 0);
assert.ok(Math.abs(ulf.strength - priorMean) < 1e-9, "unrated team must sit at the prior mean");
assert.ok(ulf.se > Math.max(...ratings.filter((r) => r.rated).map((r) => r.se)), "and carry the widest error bar");

// Plackett-Luce must always return a genuine permutation, never a duplicate
// or dropped team -- a silent bug here would quietly corrupt every probability.
let rngState = 12345;
const rnd = () => (rngState = (rngState * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
for (let trial = 0; trial < 200; trial++) {
  const order = plackettLuce(ratings.map((r) => Math.exp(r.strength)), rnd);
  assert.deepEqual([...order].sort((a, b) => a - b), [...ratings.keys()]);
}

// Calibration is fit by maximum likelihood against real WWCD/elimination
// outcomes (see simulate.ts); confirm the hardcoded constants there haven't
// drifted from what the current data actually implies.
const fit = fitCalibration(data);
assert.ok(Math.abs(fit.temp - 1.423) < 0.01, `fitted TEMP drifted: now ${fit.temp.toFixed(3)}, simulate.ts has 1.423`);
assert.ok(Math.abs(fit.elimCoef - 0.256) < 0.01, `fitted elim coef drifted: now ${fit.elimCoef.toFixed(3)}`);

// Sanity check only -- the fit above, not this, is the real calibration
// target. Still, a 12-match simulated lobby shouldn't be wildly more or less
// spread out than the real ones (SD ~22 in both Gauntlet and Group Red/Green).
const observedSD = mean(["Gauntlet", "GroupGreen", "GroupRed"].map((s) => stdev(data.stages[s as "Gauntlet"].standings.map((r) => r.points))));
const simSD = simulatedSpread(ratings.map((r) => r.strength), data.grandFinals.placementPoints, 12);
assert.ok(
  Math.abs(simSD - observedSD) / observedSD < 0.35,
  `simulated 12-match spread ${simSD.toFixed(1)} too far from observed ${observedSD.toFixed(1)}`,
);

const results = simulate(ratings, data.grandFinals, 8000);
const totalP = results.reduce((a, r) => a + r.pChampion, 0);
assert.ok(Math.abs(totalP - 1) < 1e-9, `championship probabilities must sum to 1, got ${totalP}`);
assert.ok(
  results[0].pChampion < 0.6,
  `19 matches plus the Smash Rule should keep the favourite under 60%, got ${(results[0].pChampion * 100).toFixed(1)}%`,
);
assert.ok(results.every((r) => r.pChampion > 0), "every finalist has some path to the title");

console.log("stage ease offsets:", Object.fromEntries(STAGE_IDS.map((s) => [s, offsets[s].toFixed(3)])));
console.log(`fitted TEMP=${fit.temp.toFixed(3)} elimCoef=${fit.elimCoef.toFixed(3)} elimsPerMatch=${fit.elimsPerMatch.toFixed(1)}`);
console.log(`observed spread ${observedSD.toFixed(1)} vs simulated ${simSD.toFixed(1)}`);
console.log("\nrank team                   via          str     P(win)  P(top4)  exp.pts");
results.forEach((r, i) =>
  console.log(
    String(i + 1).padStart(3) + "  " + r.name.padEnd(22) + r.qualifiedVia.padEnd(13) +
    (r.strength >= 0 ? "+" : "") + r.strength.toFixed(2) + "   " +
    (r.pChampion * 100).toFixed(1).padStart(5) + "%  " +
    (r.pTop4 * 100).toFixed(1).padStart(5) + "%   " +
    r.expectedPoints.toFixed(0).padStart(4),
  ),
);

console.log("\nall assertions passed");

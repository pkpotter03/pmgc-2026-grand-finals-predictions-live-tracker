import rawData from "@/data/pmgc2026.json";
import { rateTeams, STAGE_IDS, type Dataset } from "@/lib/model";
import { simulate } from "@/lib/simulate";

const data = rawData as Dataset;

const STAGE_LABEL: Record<string, string> = {
  Gauntlet: "Gauntlet",
  GroupGreen: "Group Green",
  GroupRed: "Group Red",
  LastChance: "Last Chance",
  Host: "Host invite",
};

const STAGE_STYLE: Record<string, string> = {
  Gauntlet: "bg-amber-500/15 text-amber-700 dark:text-amber-400 ring-amber-500/30",
  GroupGreen: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 ring-emerald-500/30",
  GroupRed: "bg-rose-500/15 text-rose-700 dark:text-rose-400 ring-rose-500/30",
  LastChance: "bg-violet-500/15 text-violet-700 dark:text-violet-400 ring-violet-500/30",
  Host: "bg-zinc-500/15 text-zinc-600 dark:text-zinc-400 ring-zinc-500/30",
};

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export default function Home() {
  const { ratings, offsets, bridges, priorMean } = rateTeams(data);
  const results = simulate(ratings, data.grandFinals, 10000);
  const topShare = Math.max(...results.map((r) => r.pChampion));

  const hardestStage = [...STAGE_IDS].sort((a, b) => offsets[a] - offsets[b])[0];

  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-black">
      <main className="mx-auto max-w-6xl px-4 py-12 sm:px-8">
        <header className="mb-10">
          <p className="text-xs font-medium uppercase tracking-widest text-zinc-500">
            PMGC 2026 · Istanbul · Dec 11&ndash;13
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">
            Grand Finals Predictions
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-zinc-600 dark:text-zinc-400">
            Championship odds from 10,000 simulations of the real 19-match format,
            including the Smash Rule. Team strength is estimated from Gauntlet,
            Group Green, Group Red and Last Chance results, adjusted for how hard
            each field actually was, and the simulation&apos;s match-win and
            elimination rates are fit to the real WWCD and elimination-point
            records from those four lobbies.
          </p>
        </header>

        {/* Headline */}
        <section className="mb-10 grid gap-4 sm:grid-cols-3">
          <Stat label="Projected champion" value={results[0].name} sub={`${pct(results[0].pChampion)} to win`} />
          <Stat
            label="Hardest qualifying field"
            value={STAGE_LABEL[hardestStage]}
            sub="measured from teams who played more than one lobby"
          />
          <Stat
            label="Title decided by"
            value="Smash Rule"
            sub={`WWCD while match-point eligible, from match ${data.grandFinals.matchPointAfter + 1}`}
          />
        </section>

        {/* Predictions */}
        <section className="overflow-x-auto rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead className="border-b border-zinc-200 text-xs uppercase tracking-wide text-zinc-500 dark:border-zinc-800">
              <tr>
                <th className="px-4 py-3 font-medium">#</th>
                <th className="px-4 py-3 font-medium">Team</th>
                <th className="px-4 py-3 font-medium">Path</th>
                <th className="px-4 py-3 font-medium">P(title)</th>
                <th className="px-4 py-3 font-medium">P(top 4)</th>
                <th className="px-4 py-3 font-medium">Exp. pts</th>
                <th className="px-4 py-3 font-medium">Rating</th>
                <th className="px-4 py-3 font-medium">Form behind the rating</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-900">
              {results.map((team, i) => (
                <tr key={team.name} className="text-zinc-800 dark:text-zinc-200">
                  <td className="px-4 py-3 tabular-nums text-zinc-400">{i + 1}</td>
                  <td className="px-4 py-3 font-medium">
                    {team.name}
                    {!team.rated && (
                      <span className="ml-2 rounded bg-zinc-200 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400">
                        unrated
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`rounded px-2 py-0.5 text-xs ring-1 ring-inset ${STAGE_STYLE[team.qualifiedVia]}`}>
                      {STAGE_LABEL[team.qualifiedVia]}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {team.rated ? (
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 w-20 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                          <div
                            className="h-full rounded-full bg-emerald-500"
                            style={{ width: `${(team.pChampion / topShare) * 100}%` }}
                          />
                        </div>
                        <span className="tabular-nums">{pct(team.pChampion)}</span>
                      </div>
                    ) : (
                      <span className="text-zinc-400" title={`Prior-only estimate: ${pct(team.pChampion)}`}>
                        &mdash;
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    {team.rated ? pct(team.pTop4) : <span className="text-zinc-400">&mdash;</span>}
                  </td>
                  <td className="px-4 py-3 tabular-nums text-zinc-500">{team.expectedPoints.toFixed(0)}</td>
                  <td className="px-4 py-3 tabular-nums text-zinc-500">
                    {team.strength >= 0 ? "+" : ""}
                    {team.strength.toFixed(2)}
                    <span className="text-zinc-400"> ±{team.se.toFixed(2)}</span>
                  </td>
                  <td className="px-4 py-3 text-xs text-zinc-500">
                    {team.observations.length > 0
                      ? team.observations.map((o) => `${STAGE_LABEL[o.stage]} ${o.points}pt`).join("  ·  ")
                      : "no prior-stage record"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        {/* Field strength */}
        <section className="mt-10 rounded-xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-950">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Why raw points don&apos;t compare across stages
          </h2>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-zinc-600 dark:text-zinc-400">
            Every lobby is 16 teams over 12 matches, so placement points sum to
            exactly 384 (32/match) everywhere &mdash; the pool is fixed, and the mean
            says nothing about field quality. What does measure it: teams who
            played more than one lobby. The Gauntlet&apos;s bottom 10 split 5-and-5
            into Group Green and Group Red; each group&apos;s 4th&ndash;11th (8 teams)
            then drop into Last Chance.
          </p>

          <div className="mt-5 grid gap-3 sm:grid-cols-4">
            {STAGE_IDS.map((stage) => {
              const pts = data.stages[stage].standings.map((r) => r.points);
              const avg = pts.reduce((a, b) => a + b, 0) / pts.length;
              return (
                <div key={stage} className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
                  <div className="text-xs font-medium text-zinc-500">{STAGE_LABEL[stage]}</div>
                  <div className="mt-1 text-lg font-semibold tabular-nums text-zinc-900 dark:text-zinc-100">
                    {offsets[stage] === 0 ? "baseline" : `+${offsets[stage].toFixed(2)}z easier`}
                  </div>
                  <div className="mt-1 text-xs text-zinc-500">
                    {pts.length} teams · avg {avg.toFixed(1)} pts
                  </div>
                </div>
              );
            })}
          </div>

          <p className="mt-4 max-w-3xl text-sm leading-6 text-zinc-600 dark:text-zinc-400">
            Group Green and Group Red were <strong>not</strong> equally strong: two
            independent comparisons &mdash; the Gauntlet teams who dropped into each
            group, and the Group Stage teams who dropped into Last Chance from
            each &mdash; both put Green as the easier field. Alpha7, Dplus and Gaming
            Stars Esports qualified through the harder group (Red), so their rating
            credits them more than their raw points alone would suggest.
          </p>
        </section>

        {/* Bridges */}
        <section className="mt-10 rounded-xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-950">
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Evidence behind the field adjustment</h2>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-zinc-500">
                <tr>
                  <th className="py-1.5 pr-4 font-medium">Bridge</th>
                  <th className="py-1.5 pr-4 font-medium">Shared teams</th>
                  <th className="py-1.5 font-medium">Gap (z, bias-corrected)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-zinc-900">
                {bridges.map((b) => (
                  <tr key={`${b.from}-${b.to}`} className="text-zinc-700 dark:text-zinc-300">
                    <td className="py-1.5 pr-4">
                      {STAGE_LABEL[b.from]} &rarr; {STAGE_LABEL[b.to]}
                    </td>
                    <td className="py-1.5 pr-4 tabular-nums">{b.shared}</td>
                    <td className="py-1.5 tabular-nums">
                      {b.gap >= 0 ? "+" : ""}
                      {b.gap.toFixed(3)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Caveats */}
        <section className="mt-10 text-xs leading-6 text-zinc-500">
          <h2 className="mb-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">Method &amp; caveats</h2>
          <ul className="max-w-3xl list-disc space-y-1.5 pl-5">
            <li>
              Ratings use each team&apos;s results across <em>every</em> stage they played,
              not just the one they qualified through, shrunk toward the field average
              ({priorMean.toFixed(2)}) by how much evidence backs them. A single strong
              split counts for less than a sustained record.
            </li>
            <li>
              Match-win concentration and elimination share in the simulation are fit by
              maximum likelihood against the real WWCD and elimination-point counts from
              all four qualifying lobbies &mdash; not assumed.
            </li>
            <li>
              Stage-to-stage reliability (how much of a 12-match result is signal vs.
              variance) is still a single assumed constant rather than measured per
              bridge, since four edges remains a small sample to fit it from directly.
            </li>
            <li>
              ULF Esports enters as host with no competitive record. Rather than invent a
              score they sit at the field prior with the widest error bar; they are
              simulated (they take points off everyone else) but shown unrated.
            </li>
          </ul>
          <p className="mt-4">
            Source:{" "}
            <a
              className="underline decoration-zinc-300 underline-offset-2 hover:text-zinc-700 dark:decoration-zinc-700 dark:hover:text-zinc-300"
              href="https://liquipedia.net/pubgmobile/PUBG_Mobile_Global_Championship/2026/Statistics/Teams"
            >
              Liquipedia PMGC 2026 Statistics
            </a>
            . Predictions are static and reflect results through Last Chance (Dec 6).
          </p>
        </section>
      </main>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950">
      <div className="text-xs font-medium uppercase tracking-wide text-zinc-500">{label}</div>
      <div className="mt-1.5 text-lg font-semibold text-zinc-900 dark:text-zinc-100">{value}</div>
      <div className="mt-0.5 text-xs text-zinc-500">{sub}</div>
    </div>
  );
}

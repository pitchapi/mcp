/**
 * The metric glossary, as one source with two faces: the `pitchapi://metrics`
 * resource and the `get_metric_definition` tool.
 *
 * Both exist on purpose. MCP resources are *application-controlled* — many
 * hosts list them in a panel and never offer one to the model — so a glossary
 * that is only a resource is invisible in exactly the clients where a model
 * most needs to know what `xg_buildup` means.
 *
 * The definitions are pinned here rather than fetched at runtime: a package
 * that reaches for its own documentation on every call has a failure mode
 * (offline, slow, changed underneath it) in exchange for nothing. When a
 * definition changes, this file changes and the version moves.
 *
 * Where our number differs from the conventional one, the difference is stated
 * in the entry. A metric that silently means something else is worse than a
 * metric that is missing.
 */

export interface MetricEntry {
  /** The field name as it appears in responses. */
  key: string;
  title: string;
  /** Lower-case forms a model might ask for, including the common abbreviations. */
  aliases: string[];
  body: string;
}

export const METRICS: readonly MetricEntry[] = [
  {
    key: 'expected_goals',
    title: 'Expected goals (xG, xGOT)',
    aliases: ['xg', 'expected goals', 'expected_goals', 'xgot', 'expected goals on target'],
    body:
      'The probability that a shot becomes a goal, given where it was taken from and how. Served per shot, with pitch coordinates. ' +
      '`expected_goals_on_target` (xGOT) is the same shot conditional on being on target — the difference between the two is ' +
      'placement rather than chance quality. A team’s xG is the sum of its shots’ xG, and it is not a result: a side can win the ' +
      'xG battle by three and lose the match, which is the entire point of the metric.',
  },
  {
    key: 'xg_chain',
    title: 'xG chain',
    aliases: ['xg chain', 'xg_chain', 'xgchain'],
    body:
      'Credits a player with the total xG of every possession chain they took part in, undivided. The first pass of a thirty-pass ' +
      'move earns exactly what the shot earns. That is both the point and the main weakness, and there is no cross-provider ' +
      'standard for where a chain begins and ends, so figures are not comparable across sources. **Only on players**, not teams, ' +
      'and only where per-shot xG was available when the match was rated.',
  },
  {
    key: 'xg_buildup',
    title: 'xG buildup',
    aliases: ['xg buildup', 'xg_buildup', 'xgbuildup'],
    body:
      'xG chain with terminal actions removed: the same possession-chain xG, excluding chains where the player’s only contribution ' +
      'was the shot or the assist. It isolates deep-lying and midfield contribution to chance creation. Always less than or equal ' +
      'to xG chain, and available in the same places.',
  },
  {
    key: 'xag',
    title: 'Expected assisted goals (xAG)',
    aliases: ['xag', 'expected assisted goals'],
    body:
      'The xG of the shots a player’s passes actually produced, credited to the passer. Not to be confused with xA: xAG exists only ' +
      'on passes that led to a shot, xA (not implemented) would exist on every pass. Penalties are excluded — a penalty is a restart ' +
      'with no assist, and its ~0.76 xG would otherwise be handed to whoever passed before the foul. Served on players and, as the ' +
      'xG of a team’s assisted shots, on teams.',
  },
  {
    key: 'xt_total',
    title: 'Expected threat (xT)',
    aliases: ['xt', 'xt_total', 'expected threat'],
    body:
      'Karun Singh’s grid model: a 16×12 grid gives each of the 192 pitch zones a value for how likely the possessing team is to score ' +
      'from there, and a ball-moving action is worth the destination zone’s value minus the origin’s. xT sums that added threat, so ' +
      'it rewards progression through dangerous space rather than end product. It only rates successful actions that move the ball ' +
      'and keep it — shots, tackles and turnovers return null rather than zero, because zero would falsely imply neutrality.',
  },
  {
    key: 'vaep_total',
    title: 'VAEP',
    aliases: ['vaep', 'vaep_total', 'vaep_offensive', 'vaep_defensive'],
    body:
      'A possession-value model (Decroos et al., KDD 2019) that values every on-the-ball action by how it shifts two things at once: ' +
      'the chance of scoring and the chance of conceding, over the next ten actions. `vaep_total` is the rise in the first minus the ' +
      'rise in the second. Unlike xT it puts a number on every action — shots, defensive work and failures included — and it ' +
      'penalises actions that gain ground at disproportionate risk.',
  },
  {
    key: 'pv_total',
    title: 'Possession Value (PV)',
    aliases: ['pv', 'pv_total', 'possession value'],
    body:
      'The same idea as VAEP over a ten-**second** horizon instead of ten actions. Same features, same corpus, same split — only the ' +
      'label window moves. PV is built to sum well, VAEP to attribute well; read together they separate a builder from a finisher ' +
      '(high VAEP with low PV is someone whose value is in the passage of play, the reverse is someone whose value is in the box). ' +
      'Own goals are labelled differently here, so roughly 3% of goals never enter the VAEP labels at all.',
  },
  {
    key: 'ppda',
    title: 'PPDA (passes per defensive action)',
    aliases: ['ppda', 'passes per defensive action', 'pressing'],
    body:
      'The opponent’s passes divided by our fouls, tackles, interceptions, challenges and blocked passes, both counted outside the ' +
      'pressing team’s own defensive third. Lower means more intense pressing. Clearances and blocked **shots** are excluded — they ' +
      'are reactions to pressure, not applications of it. Two divergences from Opta: we count only *completed* opponent passes, and ' +
      'we use the defensive third (Opta’s glossary) rather than the three-fifths-of-the-pitch zone the metric originated with.',
  },
  {
    key: 'field_tilt',
    title: 'Field tilt',
    aliases: ['field tilt', 'field_tilt', 'territory'],
    body:
      'A team’s share of the two teams’ combined final-third activity, as a percentage — where the ball was, not how long it was ' +
      'held. A better proxy for attacking pressure than raw possession, since a team can hold the ball at length in harmless areas. ' +
      'Not an officially defined statistic: some sources use touches, some passes, and the final-third line itself varies.',
  },
  {
    key: 'possession_pct',
    title: 'Possession %',
    aliases: ['possession', 'possession_pct', 'ball possession'],
    body:
      'Our figure is the share of **attempted deliveries** — passes, crosses, throw-ins, corners, free kicks and goal kicks — not ' +
      'share of possessions (which is 50/50 in every match ever played) and not time in possession (which credits a long ball’s ' +
      'flight time to whoever launched it). Measured against Opta’s published figures this reproduces them to within 0.23 ' +
      'percentage points. Expect a few points of difference from any source using another method.',
  },
  {
    key: 'sca',
    title: 'Shot-creating actions (SCA) and GCA',
    aliases: ['sca', 'gca', 'shot creating actions', 'goal creating actions', 'sca_breakdown'],
    body:
      'SCA counts the two actions preceding every shot — the pass, take-on or drawn foul that made it happen. GCA restricts the ' +
      'same counting to shots that were scored. The team breakdown has all six categories; the player breakdown omits categories a ' +
      'player recorded none of, and `foul_drawn` exists only at team level because the event feed records a foul against the ' +
      'offender and never names who won it — which is exactly why player SCA sums short of the team’s.',
  },
  {
    key: 'progressive_passes',
    title: 'Progressive passes',
    aliases: ['progressive passes', 'progressive_passes', 'progressive pass'],
    body:
      'A completed open-play pass beginning in the attacking two thirds that moves the ball at least 25% closer to the goal centre. ' +
      'Being proportional it scales naturally, so no flat distance floor is needed near the box. Only successful passes and crosses ' +
      'qualify, which keeps it a strict subset of `passes`. **Not the FBref metric**, which requires ten yards beyond the furthest ' +
      'point of the last six passes or any pass into the box.',
  },
  {
    key: 'progressive_carries',
    title: 'Progressive carries',
    aliases: ['progressive carries', 'progressive_carries', 'carries'],
    body:
      'A carry reducing the distance to goal by 30 m in the own half, 15 m crossing the halfway line, or 10 m in the opponent’s ' +
      'half. Carries themselves are synthesised, not observed: the event feed has no carry event, so one is inserted wherever the ' +
      'ball moves between two consecutive actions by the same team, gated at a five-metre minimum. Note that progressive passes and ' +
      'progressive carries follow different rules — that is stated rather than an oversight.',
  },
  {
    key: 'key_passes',
    title: 'Key passes and passes into the box',
    aliases: ['key passes', 'key_passes', 'chances created', 'passes_into_box'],
    body:
      'A key pass is a pass that directly leads to a teammate’s shot, including the pass that produced a goal. That lands on the ' +
      'FBref side of a real split: Opta’s key pass excludes passes that became assists. `chances_created` is numerically identical ' +
      'to `passing.key_passes` — one number published under two names, so never add them. `passes_into_box` is purely geometric: a ' +
      'completed pass whose end point is inside the opponent’s area, crosses included, and the ball must enter rather than start there.',
  },
  {
    key: 'direct_speed',
    title: 'Direct speed, passes per sequence',
    aliases: ['direct speed', 'direct_speed', 'tempo', 'passes_per_sequence', 'buildup', 'direct attacks'],
    body:
      'Direct speed is progress toward the opponent’s goal divided by sequence time, in metres per second, over open-play sequences — ' +
      'vertical progression rate rather than raw ball speed, so sideways circulation depresses it. Ours reads high (median ~2.5 m/s) ' +
      'against the 1–2.5 Opta typically quotes. `passes_per_sequence` and `sequence_time` separate patient circulation from short fast ' +
      'possessions. `buildup_attacks` (10+ passes ending in a shot or a box touch) and `direct_attacks` are Opta’s two published ' +
      'archetypes: not mutually exclusive, and they do not cover every attack.',
  },
  {
    key: 'high_turnovers',
    title: 'High turnovers and counterpress regains',
    aliases: ['high turnovers', 'high_turnovers', 'counterpress', 'counterpress_regains_5s', 'ball recovery'],
    body:
      'A high turnover is a possession won in open play 40 m or less from the opponent’s goal — where PPDA measures pressing intent, ' +
      'this measures its payoff. `counterpress_regains_5s` counts possession regained within five seconds of losing it, on the wall ' +
      'clock. **Not StatsBomb’s counterpressure metric**, despite the shared window: theirs bounds when the pressure occurs, ours when ' +
      'the regain happens. Counting it on in-play time instead would roughly quadruple it.',
  },
  {
    key: 'pass_network',
    title: 'Pass network',
    aliases: ['pass network', 'passing network', 'network', 'centralization', 'edges', 'nodes'],
    body:
      'A directed graph per team: a node per player, an edge per ordered pair weighted by completed passes. Two things to read ' +
      'correctly. The window closes at each team’s **first substitution**, so the graph describes the starting eleven’s circulation, ' +
      'not ninety minutes. And a node’s `avg_x`/`avg_y` are where that player **passed from** — not their average position. Receivers ' +
      'are inferred from the next action by the same team, so an unrecorded touch silently attributes a pass to the wrong teammate, ' +
      'and edges sum to less than nodes. `centralization` says how far the graph is dominated by a few hubs.',
  },
  {
    key: 'momentum',
    title: 'Momentum',
    aliases: ['momentum', 'pressure', 'pressure curve'],
    body:
      'A minute-by-minute pressure curve as one signed series: positive values favour the home side, negative the away side, so it ' +
      'plots without a second opponent series. Minutes carry decimals, so a value can land inside a minute. It is derived from the ' +
      'event feed and inherits that feed’s idea of pressure rather than a separate model — good for a match story and for finding ' +
      'the spells a scoreline hides, not a substitute for the analytics. **Some matches carry no momentum at all**, which is an empty ' +
      'array and a valid answer, not an error.',
  },
];

/** Built from `METRICS`, so the resource and the tool cannot drift apart. */
export const GLOSSARY_MARKDOWN: string = build();

function build(): string {
  const lines: string[] = [
    '# PitchAPI metric glossary',
    '',
    'How each metric is computed, and where our definition differs from the conventional one. Every figure in this API is',
    'derived from the raw event feed; none of it is copied from a provider’s summary. Null means the quantity was undefined',
    'for that row — no passes attempted, no model run — and is never a stand-in for zero.',
    '',
  ];
  for (const metric of METRICS) {
    lines.push(`## ${metric.title}`, '', metric.body, '', `Field: \`${metric.key}\``, '');
  }
  lines.push(
    '## Two things that are not metrics',
    '',
    '**A goal is a shot** with `event_type: "Goal"`, so the shotmap answers who scored and when. It carries no assists for a',
    'finished match, and there is no event-level chronology: no card minutes and no substitution minutes outside the live window.',
    '',
    '**A match that was never rated has no analytics.** That is `ANALYTICS_UNAVAILABLE`, distinct from a missing match, and the',
    'scoreline, shots and box-score stats still exist for it.',
    '',
  );
  return lines.join('\n');
}

export interface MetricLookup {
  /** The entry whose key or an alias matched, if any. */
  match: MetricEntry | null;
  /** Every key this glossary can answer for, for a retry. */
  available: string[];
}

function normalise(value: string): string {
  return value
    .toLowerCase()
    .replace(/[`_\-.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function lookupMetric(query: string): MetricLookup {
  const needle = normalise(query);
  const available = METRICS.map((m) => m.key);
  if (needle === '') {
    return { match: null, available };
  }

  const exact = METRICS.find(
    (m) => normalise(m.key) === needle || m.aliases.some((alias) => normalise(alias) === needle),
  );
  if (exact !== undefined) {
    return { match: exact, available };
  }

  const partial = METRICS.find(
    (m) =>
      normalise(m.title).includes(needle) ||
      normalise(m.body).includes(needle) ||
      m.aliases.some((alias) => normalise(alias).includes(needle)),
  );
  return { match: partial ?? null, available };
}

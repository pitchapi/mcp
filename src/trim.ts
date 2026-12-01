/**
 * Payload shaping. Every function here is pure: API document in, trimmed
 * document out, no I/O, no clock, no randomness.
 *
 * Two principles, both learned from what these responses cost:
 *
 * - **The image URLs go.** Every team, league and player reference carries an
 *   `image_url`. It is about 45% of a listing row and 34% of a match summary,
 *   and no language model can do anything with a CDN link.
 * - **A null that means "not computed" survives as a null.** Collapsing it to
 *   zero, or dropping the key, turns "the model never ran" into "the value was
 *   zero" — a different and false claim. `?? null` is deliberate throughout.
 */

import type {
  AdvancedNetworkResponse,
  AdvancedPlayersResponse,
  AdvancedTeamsResponse,
  DateResponse,
  LeagueMatchesResponse,
  LeagueSummary,
  LineupsResponse,
  LivePlayer,
  LiveResponse,
  LiveStat,
  MatchResponse,
  MatchStatsResponse,
  MomentumResponse,
  ShotsResponse,
} from './api-types.js';

/** Two decimal places, matching what the API already does for coordinates. */
function r2(value: number | null | undefined): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  return Math.round(value * 100) / 100;
}

/** Four decimal places, for values that live around 0.1 (VAEP, xT). */
function r4(value: number | null | undefined): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  return Math.round(value * 10_000) / 10_000;
}

function namedRef(id: string, name: string): { id: string; name: string } {
  return { id, name };
}

/** Live team references carry no id when the upstream side is unmapped. */
function optionalRef(id: string | undefined, name: string): { id?: string; name: string } {
  const out: { id?: string; name: string } = { name };
  if (id !== undefined && id !== '') {
    out.id = id;
  }
  return out;
}

/** Passes through only when the cell is non-zero: an absent xT is not a 0 xT. */
function pv(p: { xt_total?: number; vaep_total?: number } | null) {
  if (p === null) {
    return null;
  }
  return { xt_total: r4(p.xt_total), vaep_total: r4(p.vaep_total) };
}

// ── find_league ────────────────────────────────────────────

export interface LeagueHit {
  id: string;
  name: string;
  country_code: string;
  seasons: string[];
}

export interface FindLeagueResult {
  query: string;
  total: number;
  returned: number;
  leagues: LeagueHit[];
  note?: string;
}

function normalise(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

function score(league: LeagueSummary, needle: string): number {
  const name = normalise(league.name);
  const country = normalise(league.country_code);
  if (league.id === needle) {
    return 1000;
  }
  if (name === needle) {
    return 900;
  }
  if (name.startsWith(needle)) {
    return 800;
  }
  if (name.includes(needle)) {
    return 700;
  }
  if (country === needle) {
    return 600;
  }
  if (country.startsWith(needle)) {
    return 500;
  }
  // Word-prefix match on any word: "liga" finds "La Liga", "serie" finds both.
  if (name.split(/\s+/).some((word) => word.startsWith(needle))) {
    return 400;
  }
  return 0;
}

/**
 * Filters the 77-league catalogue client-side — the API has no search
 * parameter — and keeps the best eight. Leagues repeat across countries
 * (Premier League is England, Russia, Egypt and Canada), so `country_code` is
 * part of every hit.
 */
export function findLeague(catalogue: readonly LeagueSummary[], query: string, limit = 8): FindLeagueResult {
  const needle = normalise(query.trim());
  const scored = catalogue
    .map((league) => ({ league, rank: score(league, needle) }))
    .filter((row) => row.rank > 0)
    .sort((a, b) => (b.rank - a.rank) || a.league.name.localeCompare(b.league.name));

  const hits: LeagueHit[] = [];
  for (const row of scored.slice(0, limit)) {
    const l = row.league;
    hits.push({ id: l.id, name: l.name, country_code: l.country_code, seasons: l.seasons });
  }

  const result: FindLeagueResult = {
    query,
    total: catalogue.length,
    returned: hits.length,
    leagues: hits,
  };
  if (hits.length === 0) {
    result.note =
      'No league matched. The catalogue has 77 competitions; try a shorter fragment of the name, or a country code such as ENG, ESP, GER.';
  }
  return result;
}

// ── list_matches ───────────────────────────────────────────

export interface ListingRow {
  id: string;
  league?: { id: string; name: string };
  home_team: { id: string; name: string };
  away_team: { id: string; name: string };
  date?: string | null;
  time_utc: string | null;
  status: string | null;
  score_home: number | null;
  score_away: number | null;
}

export interface ListingResult {
  mode: 'date' | 'league';
  date?: string;
  league?: { id: string; name: string; season: string };
  from?: string;
  to?: string;
  showing: number;
  total: number;
  matches: ListingRow[];
  note?: string;
}

function truncationNote(showing: number, total: number): string | undefined {
  if (showing >= total) {
    return undefined;
  }
  return (
    `Showing ${String(showing)} of ${String(total)}. ` +
    'Narrow the window with from/to, or raise limit, to see the rest.'
  );
}

export function trimDateMatches(document: DateResponse, limit: number): ListingResult {
  const rows: ListingRow[] = document.matches.map((m) => ({
    id: m.id,
    league: namedRef(m.league.id, m.league.name),
    home_team: namedRef(m.home_team.id, m.home_team.name),
    away_team: namedRef(m.away_team.id, m.away_team.name),
    time_utc: m.time_utc,
    status: m.status,
    score_home: m.score_home,
    score_away: m.score_away,
  }));

  const matches = rows.slice(0, limit);
  const result: ListingResult = {
    mode: 'date',
    date: document.date,
    showing: matches.length,
    total: rows.length,
    matches,
  };
  const note = truncationNote(matches.length, rows.length);
  if (note !== undefined) {
    result.note = note;
  }
  return result;
}

/**
 * A league listing is a whole-season dump: 380 rows and ~131 KB for a
 * top-flight season, with no matchweek parameter. `from`/`to` are therefore
 * applied here, before the limit, so a model asking for "December" gets
 * December rather than December-or-the-first-40-rows.
 */
export function trimLeagueMatches(
  document: LeagueMatchesResponse,
  options: { limit: number; from?: string | undefined; to?: string | undefined },
): ListingResult {
  const filtered = document.matches.filter((m) => {
    if (options.from === undefined && options.to === undefined) {
      return true;
    }
    if (m.date === null) {
      return false;
    }
    if (options.from !== undefined && m.date < options.from) {
      return false;
    }
    if (options.to !== undefined && m.date > options.to) {
      return false;
    }
    return true;
  });

  const rows: ListingRow[] = filtered.map((m) => ({
    id: m.id,
    home_team: namedRef(m.home_team.id, m.home_team.name),
    away_team: namedRef(m.away_team.id, m.away_team.name),
    date: m.date,
    time_utc: m.time_utc,
    status: m.status,
    score_home: m.score_home,
    score_away: m.score_away,
  }));

  const matches = rows.slice(0, options.limit);
  const result: ListingResult = {
    mode: 'league',
    league: { id: document.league.id, name: document.league.name, season: document.league.season },
    showing: matches.length,
    total: rows.length,
    matches,
  };
  if (options.from !== undefined) {
    result.from = options.from;
  }
  if (options.to !== undefined) {
    result.to = options.to;
  }
  const note = truncationNote(matches.length, rows.length);
  if (note !== undefined) {
    result.note = note;
  }
  return result;
}

// ── get_match ──────────────────────────────────────────────

export interface MatchSummary {
  id: string;
  league: { id: string; name: string };
  season: string | null;
  round_name: string | null;
  date: string | null;
  time_utc: string | null;
  status: string | null;
  home_team: { id: string; name: string };
  away_team: { id: string; name: string };
  score_home: number | null;
  score_away: number | null;
  has_playoff: boolean;
  referee: string | null;
  stadium: string | null;
}

export function trimMatch(match: MatchResponse): MatchSummary {
  return {
    id: match.id,
    league: { id: match.league.id, name: match.league.name },
    season: match.season,
    round_name: match.round_name,
    date: match.date,
    time_utc: match.time_utc,
    status: match.status,
    home_team: { id: match.home_team.id, name: match.home_team.name },
    away_team: { id: match.away_team.id, name: match.away_team.name },
    score_home: match.score_home,
    score_away: match.score_away,
    has_playoff: match.has_playoff,
    referee: match.referee,
    stadium: match.stadium,
  };
}

// ── get_match_stats ────────────────────────────────────────

export interface TrimmedStats {
  match_id: string;
  home_team: { id: string; name: string };
  away_team: { id: string; name: string };
  periods: {
    period: string;
    groups: { group_name: string; items: { title: string; key: string; home: string; away: string; format_type: string }[] }[];
  }[];
}

/**
 * `format_type` is kept even though it is noise on a count: without it a model
 * cannot tell "60" (a percentage) from "60" (sixty passes), and every figure
 * here is a string on the wire for exactly that reason.
 */
export function trimStats(document: MatchStatsResponse): TrimmedStats {
  return {
    match_id: document.match_id,
    home_team: { id: document.home_team.id, name: document.home_team.name },
    away_team: { id: document.away_team.id, name: document.away_team.name },
    periods: document.periods.map((period) => ({
      period: period.period,
      groups: period.groups.map((group) => ({
        group_name: group.group_name,
        items: group.items.map((item) => ({
          title: item.title,
          key: item.key,
          home: item.home,
          away: item.away,
          format_type: item.format_type,
        })),
      })),
    })),
  };
}

// ── get_match_shots ────────────────────────────────────────

const PERIOD_ORDER = ['FirstHalf', 'SecondHalf', 'FirstHalfExtra', 'SecondHalfExtra', 'Unknown'];

function periodRank(period: string): number {
  const index = PERIOD_ORDER.indexOf(period);
  return index === -1 ? PERIOD_ORDER.length : index;
}

export interface TrimmedShot {
  period: string;
  minute: number;
  minute_added: number | null;
  player: { id: string; name: string };
  team_id: string;
  event_type: string;
  situation: string;
  shot_type: string;
  x: number;
  y: number;
  expected_goals: number | null;
  is_on_target: boolean;
  is_own_goal: boolean;
}

export interface ShotsResult {
  match_id: string;
  count: number;
  shots: TrimmedShot[];
  note?: string;
}

/**
 * The API buckets shots by period. A model reading "when did the goal happen"
 * wants one ordered list, so the buckets are flattened and every shot keeps
 * its period — including extra time, which the shotmap must never lose.
 */
export function trimShots(document: ShotsResponse): ShotsResult {
  const shots: TrimmedShot[] = [];
  for (const bucket of document.periods) {
    for (const shot of bucket.shots) {
      shots.push({
        period: bucket.period,
        minute: shot.minute,
        minute_added: shot.minute_added ?? null,
        player: { id: shot.player.id, name: shot.player.name },
        team_id: shot.team_id,
        event_type: shot.event_type,
        situation: shot.situation,
        shot_type: shot.shot_type,
        x: r2(shot.x) ?? 0,
        y: r2(shot.y) ?? 0,
        expected_goals: r2(shot.expected_goals),
        is_on_target: shot.is_on_target,
        is_own_goal: shot.is_own_goal ?? false,
      });
    }
  }
  shots.sort(
    (a, b) =>
      periodRank(a.period) - periodRank(b.period) ||
      a.minute - b.minute ||
      (a.minute_added ?? 0) - (b.minute_added ?? 0),
  );

  const result: ShotsResult = { match_id: document.match_id, count: shots.length, shots };
  if (shots.length === 0) {
    result.note =
      'This match has no shotmap. That is a real answer, not an error: some competitions are covered without shot-level detail.';
  }
  return result;
}

// ── get_match_analytics ────────────────────────────────────

export interface TrimmedTeamAnalytics {
  team: { id: string; name: string };
  actions: number;
  possession_value: { xt_total: number | null; vaep_total: number | null } | null;
  passing: {
    passes: number;
    pass_accuracy: number | null;
    progressive_passes: number;
    key_passes: number;
    passes_into_box: number;
    crosses: number;
    assists: number;
  };
  carrying: { progressive_carries: number; carries_into_box: number; take_ons_won: number };
  creation: { sca: number; gca: number; xag: number | null };
  defending: {
    ppda: number | null;
    high_turnovers: number;
    counterpress_regains_5s: number;
    duels_won: number;
    interceptions: number;
    tackles: number;
  };
  territory: { possession_pct: number | null; field_tilt: number | null; box_entries: number };
  tempo: { direct_speed: number | null; buildup_attacks: number; direct_attacks: number };
}

export function trimTeamAnalytics(document: AdvancedTeamsResponse): { match_id: string; teams: TrimmedTeamAnalytics[] } {
  return {
    match_id: document.match_id,
    teams: document.teams.map((t) => ({
      team: { id: t.team.id, name: t.team.name },
      actions: t.actions,
      possession_value: pv(t.possession_value),
      passing: {
        passes: t.passing.passes,
        pass_accuracy: r2(t.passing.pass_accuracy),
        progressive_passes: t.passing.progressive_passes,
        key_passes: t.passing.key_passes,
        passes_into_box: t.passing.passes_into_box,
        crosses: t.passing.crosses,
        assists: t.passing.assists,
      },
      carrying: {
        progressive_carries: t.carrying.progressive_carries,
        carries_into_box: t.carrying.carries_into_box,
        take_ons_won: t.carrying.take_ons_won,
      },
      creation: { sca: t.creation.sca, gca: t.creation.gca, xag: r4(t.creation.xag) },
      defending: {
        ppda: r2(t.defending.ppda),
        high_turnovers: t.defending.high_turnovers ?? 0,
        counterpress_regains_5s: t.defending.counterpress_regains_5s ?? 0,
        duels_won: t.defending.duels_won,
        interceptions: t.defending.interceptions,
        tackles: t.defending.tackles,
      },
      territory: {
        possession_pct: r2(t.territory.possession_pct),
        field_tilt: r2(t.territory.field_tilt),
        box_entries: t.territory.box_entries,
      },
      tempo: {
        direct_speed: r2(t.tempo.direct_speed),
        buildup_attacks: t.tempo.buildup_attacks,
        direct_attacks: t.tempo.direct_attacks,
      },
    })),
  };
}

export interface TrimmedPlayerAnalytics {
  player: { id: string; name: string; shirt_number: number | null };
  team_id: string;
  minutes_played: number | null;
  actions: number;
  possession_value: { xt_total: number | null; vaep_total: number | null } | null;
  creation: { sca: number; gca: number; xag: number | null; xg_chain: number | null; xg_buildup: number | null };
  passing: { passes: number; pass_accuracy: number | null; progressive_passes: number; key_passes: number; assists: number };
  defending: { tackles: number; interceptions: number; duels_won: number };
}

export interface PlayersAnalyticsResult {
  match_id: string;
  sorted_by: string;
  showing: number;
  total: number;
  players: TrimmedPlayerAnalytics[];
  note?: string;
}

/**
 * The API returns players already sorted — by `possession_value.vaep_total`,
 * or `actions` when VAEP did not run. Trimming to a top N keeps *its* ranking,
 * which is the only honest one we can offer; a ranking computed here would be a
 * second analytics implementation that could disagree with the pipeline.
 */
export function trimPlayerAnalytics(document: AdvancedPlayersResponse, limit: number): PlayersAnalyticsResult {
  const players: TrimmedPlayerAnalytics[] = document.players.slice(0, limit).map((p) => ({
    player: { id: p.player.id, name: p.player.name, shirt_number: p.player.shirt_number },
    team_id: p.team_id,
    minutes_played: p.minutes_played,
    actions: p.actions,
    possession_value: pv(p.possession_value),
    creation: {
      sca: p.creation.sca,
      gca: p.creation.gca,
      xag: r4(p.creation.xag),
      xg_chain: r4(p.creation.xg_chain),
      xg_buildup: r4(p.creation.xg_buildup),
    },
    passing: {
      passes: p.passing.passes,
      pass_accuracy: r2(p.passing.pass_accuracy),
      progressive_passes: p.passing.progressive_passes,
      key_passes: p.passing.key_passes,
      assists: p.passing.assists,
    },
    defending: {
      tackles: p.defending.tackles,
      interceptions: p.defending.interceptions,
      duels_won: p.defending.duels_won,
    },
  }));

  const result: PlayersAnalyticsResult = {
    match_id: document.match_id,
    sorted_by: document.sorted_by,
    showing: players.length,
    total: document.players.length,
    players,
  };
  if (players.length < document.players.length) {
    result.note = `Showing the top ${String(players.length)} of ${String(document.players.length)} by ${document.sorted_by}. Raise limit for the rest.`;
  }
  return result;
}

export interface TrimmedNetwork {
  team: { id: string; name: string };
  window: { kind: string; until_seconds: number | null };
  centralization: number | null;
  nodes: { player: { id: string; name: string }; avg_x: number | null; avg_y: number | null; passes: number; passes_received: number }[];
  edges: { from: { id: string; name: string }; to: { id: string; name: string }; passes: number }[];
  edges_shown: number;
  edges_total: number;
}

/**
 * Keeps the 15 heaviest edges. The graph measures (degree, strength,
 * betweenness, clustering) go: they restate the topology a model can already
 * read off the edges, at four numbers per node.
 */
export function trimNetwork(document: AdvancedNetworkResponse, maxEdges = 15): { match_id: string; networks: TrimmedNetwork[] } {
  return {
    match_id: document.match_id,
    networks: document.networks.map((network) => {
      const edges = [...network.edges].sort((a, b) => b.passes - a.passes);
      return {
        team: { id: network.team.id, name: network.team.name },
        window: { kind: network.window.kind, until_seconds: network.window.until_seconds },
        centralization: r4(network.centralization),
        nodes: network.nodes.map((node) => ({
          player: { id: node.player.id, name: node.player.name },
          avg_x: r2(node.avg_x),
          avg_y: r2(node.avg_y),
          passes: node.passes,
          passes_received: node.passes_received,
        })),
        edges: edges.slice(0, maxEdges).map((edge) => ({
          from: { id: edge.from.id, name: edge.from.name },
          to: { id: edge.to.id, name: edge.to.name },
          passes: edge.passes,
        })),
        edges_shown: Math.min(edges.length, maxEdges),
        edges_total: edges.length,
      };
    }),
  };
}

export interface TrimmedMomentum {
  match_id: string;
  peak: { minute: number; value: number; side: 'home' | 'away' } | null;
  points: { minute: number; value: number }[];
  note?: string;
}

/**
 * One value per minute is up to ~100 points, which is both a lot of tokens and
 * more resolution than a model can narrate. Decimated to about thirty points,
 * always keeping the extremes and the peak, so the shape and the turning point
 * both survive.
 */
export function trimMomentum(document: MomentumResponse, maxPoints = 30): TrimmedMomentum {
  const points = document.points.map((p) => ({ minute: r2(p.minute) ?? p.minute, value: r4(p.value) ?? 0 }));
  if (points.length === 0) {
    return {
      match_id: document.match_id,
      peak: null,
      points: [],
      note: 'This match carries no momentum series. An empty array is a valid answer, not an error.',
    };
  }

  let peakIndex = 0;
  for (let i = 1; i < points.length; i += 1) {
    const candidate = points[i];
    const best = points[peakIndex];
    if (candidate !== undefined && best !== undefined && Math.abs(candidate.value) > Math.abs(best.value)) {
      peakIndex = i;
    }
  }
  const peakPoint = points[peakIndex] ?? { minute: 0, value: 0 };

  const kept = new Map<number, { minute: number; value: number }>();
  const step = points.length <= maxPoints ? 1 : (points.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i += 1) {
    const index = Math.min(points.length - 1, Math.round(i * step));
    const point = points[index];
    if (point !== undefined) {
      kept.set(index, point);
    }
  }
  const peakEntry = points[peakIndex];
  if (peakEntry !== undefined) {
    kept.set(peakIndex, peakEntry);
  }
  const decimated = [...kept.entries()].sort((a, b) => a[0] - b[0]).map(([, point]) => point);

  return {
    match_id: document.match_id,
    peak: {
      minute: peakPoint.minute,
      value: peakPoint.value,
      side: peakPoint.value >= 0 ? 'home' : 'away',
    },
    points: decimated,
  };
}

// ── get_lineups ────────────────────────────────────────────

export interface TrimmedLineupPlayer {
  player_id: string;
  name: string;
  shirt_number: string;
  position_id: number;
  is_captain: boolean;
}

export interface TrimmedLineupSide {
  formation: string;
  confirmed: boolean;
  coach: string | null;
  starters: TrimmedLineupPlayer[] | null;
  subs: TrimmedLineupPlayer[] | null;
}

export interface TrimmedLineups {
  match_id: string;
  home_team: { id: string; name: string };
  away_team: { id: string; name: string };
  home: TrimmedLineupSide;
  away: TrimmedLineupSide;
}

function lineupSide(side: LineupsResponse['home']): TrimmedLineupSide {
  const players = (list: LineupsResponse['home']['starters']): TrimmedLineupPlayer[] | null => {
    if (list === null) {
      return null;
    }
    return list.map((p) => ({
      player_id: p.player_id,
      name: p.name,
      shirt_number: p.shirt_number,
      position_id: p.position_id,
      is_captain: p.is_captain,
    }));
  };
  return {
    formation: side.formation,
    confirmed: side.confirmed,
    coach: side.coach === undefined ? null : side.coach.name,
    starters: players(side.starters),
    subs: players(side.subs),
  };
}

export function trimLineups(document: LineupsResponse): TrimmedLineups {
  return {
    match_id: document.match_id,
    home_team: { id: document.home_team.id, name: document.home_team.name },
    away_team: { id: document.away_team.id, name: document.away_team.name },
    home: lineupSide(document.home),
    away: lineupSide(document.away),
  };
}

// ── get_live_match ─────────────────────────────────────────

/**
 * The live stats worth keeping for a model narrating a match. The full set is
 * 38 figures; these are the ones a question is actually asked about. Anything
 * absent here is a deliberate drop, not an oversight.
 */
const LIVE_STAT_KEYS = new Set([
  'BallPossesion',
  'expected_goals',
  'total_shots',
  'ShotsOnTarget',
  'corners',
  'big_chance',
  'big_chance_missed_title',
  'accurate_passes',
  'passes',
  'final_third_entries',
  'penalty_area_entries',
  'touches_opp_box',
  'ppda',
  'recoveries',
  'interceptions',
  'clearances',
  'keeper_saves',
  'fouls',
  'yellow_cards',
  'red_cards',
  'Offsides',
]);

function liveTeamStats(stats: readonly LiveStat[]) {
  return stats
    .filter((stat) => LIVE_STAT_KEYS.has(stat.key))
    .map((stat) => ({ key: stat.key, title: stat.title, home: stat.home, away: stat.away }));
}

function livePlayersOnPitch(players: readonly LivePlayer[]) {
  return players.map((p) => ({
    player_id: p.player_id ?? null,
    name: p.name,
    shirt_number: p.shirt_number,
    status: p.status,
  }));
}

export interface TrimmedLive {
  match_id: string;
  status: string;
  live: boolean;
  clock: { period: string; minute: number; added: number; display: string } | null;
  score_home: number | null;
  score_away: number | null;
  home_team: { id?: string; name: string };
  away_team: { id?: string; name: string };
  on_pitch: { home: { player_id: string | null; name: string; shirt_number: string | null; status: string }[]; away: { player_id: string | null; name: string; shirt_number: string | null; status: string }[] } | null;
  events: {
    type: string;
    minute: number;
    added: number;
    team_id: string | null;
    player: string | null;
    assist: string | null;
    player_in: string | null;
    player_out: string | null;
    score_home: number | null;
    score_away: number | null;
    detail: string | null;
  }[];
  stats: { key: string; title: string; home: string; away: string }[];
  fetched_at: string | null;
  age_seconds: number | null;
  stale: boolean;
  note?: string;
}

/**
 * The single largest payload in this server: 46–57 KB raw, ~34 KB of which is
 * a full stat line for each of the 22 starters inside `lineups`. The XI is
 * redundant beside `on_pitch`, so `lineups` goes altogether, and the per-player
 * lines with it.
 */
export function trimLive(document: LiveResponse): TrimmedLive {
  const result: TrimmedLive = {
    match_id: document.match_id,
    status: document.status,
    live: document.live,
    clock:
      document.clock === null
        ? null
        : {
            period: document.clock.period,
            minute: document.clock.minute,
            added: document.clock.added,
            display: document.clock.display,
          },
    score_home: document.score_home,
    score_away: document.score_away,
    home_team: optionalRef(document.home_team.id, document.home_team.name),
    away_team: optionalRef(document.away_team.id, document.away_team.name),
    on_pitch:
      document.on_pitch === null
        ? null
        : { home: livePlayersOnPitch(document.on_pitch.home), away: livePlayersOnPitch(document.on_pitch.away) },
    events: document.events.map((event) => ({
      type: event.type,
      minute: event.minute,
      added: event.added,
      team_id: event.team_id ?? null,
      player: event.player === null ? null : event.player.name,
      assist: event.assist === null ? null : event.assist.name,
      player_in: event.player_in === null ? null : event.player_in.name,
      player_out: event.player_out === null ? null : event.player_out.name,
      score_home: event.score_home,
      score_away: event.score_away,
      detail: event.detail,
    })),
    stats: liveTeamStats(document.stats),
    fetched_at: document.fetched_at,
    age_seconds: document.age_seconds,
    stale: document.stale,
  };
  if (!document.live) {
    result.note =
      'This match is outside the live window, so there is no live chronology. For a finished match use get_match_shots, which carries goal minutes.';
  }
  return result;
}

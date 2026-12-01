/**
 * The fields of each API response this server actually reads.
 *
 * Every interface here is deliberately *narrower* than the document the API
 * sends: the API returns image URLs, format hints and graph measures that this
 * server drops before a model ever sees them, and listing them here would
 * imply they survive. A field absent from this file is a field we discard.
 */

export interface TeamRef {
  id: string;
  name: string;
  image_url?: string | null;
}

export interface LeagueRef {
  id: string;
  name: string;
  image_url?: string | null;
}

export interface LeagueSummary {
  id: string;
  name: string;
  country_code: string;
  seasons: string[];
  is_free: boolean;
  image_url?: string | null;
}

export interface LeaguesListResponse {
  leagues: LeagueSummary[];
}

/** One row of `/leagues/{id}/matches`. Carries no league and no round name. */
export interface LeagueMatchSummary {
  id: string;
  date: string | null;
  time_utc: string | null;
  status: string | null;
  home_team: TeamRef;
  away_team: TeamRef;
  score_home: number | null;
  score_away: number | null;
}

export interface LeagueMatchesResponse {
  league: LeagueRef & { season: string };
  matches: LeagueMatchSummary[];
}

/** One row of `/date/{date}`. Unlike the league listing, it names its league. */
export interface DateMatchSummary {
  id: string;
  league: LeagueRef;
  home_team: TeamRef;
  away_team: TeamRef;
  time_utc: string | null;
  status: string | null;
  score_home: number | null;
  score_away: number | null;
}

export interface DateResponse {
  date: string;
  matches: DateMatchSummary[];
}

export interface MatchResponse {
  id: string;
  league: LeagueRef;
  season: string | null;
  home_team: TeamRef;
  away_team: TeamRef;
  date: string | null;
  time_utc: string | null;
  status: string | null;
  score_home: number | null;
  score_away: number | null;
  round_name: string | null;
  has_playoff: boolean;
  referee: string | null;
  stadium: string | null;
}

export interface MatchStatItem {
  title: string;
  key: string;
  home: string;
  away: string;
  format_type: string;
}

export interface MatchStatGroup {
  group_name: string;
  items: MatchStatItem[];
}

export interface MatchStatPeriod {
  period: string;
  groups: MatchStatGroup[];
}

export interface MatchStatsResponse {
  match_id: string;
  home_team: TeamRef;
  away_team: TeamRef;
  periods: MatchStatPeriod[];
}

export interface ShotResponse {
  id: string;
  player: { id: string; name: string };
  team_id: string;
  x: number;
  y: number;
  expected_goals?: number;
  expected_goals_on_target?: number;
  is_on_target: boolean;
  shot_type: string;
  situation: string;
  minute: number;
  minute_added?: number;
  event_type: string;
  is_own_goal?: boolean;
}

export interface ShotsResponse {
  match_id: string;
  periods: { period: string; shots: ShotResponse[] }[];
}

export interface PossessionValue {
  xt_total?: number;
  vaep_total?: number;
}

export interface CreationStats {
  sca: number;
  gca: number;
  xag?: number | null;
  xg_chain?: number | null;
  xg_buildup?: number | null;
}

export interface PassingStats {
  passes: number;
  pass_accuracy?: number | null;
  progressive_passes: number;
  key_passes: number;
  passes_into_box: number;
  assists: number;
  crosses: number;
}

export interface CarryingStats {
  progressive_carries: number;
  carries_into_box: number;
  take_ons_won: number;
}

export interface DefendingStats {
  ppda?: number | null;
  high_turnovers?: number;
  counterpress_regains_5s?: number;
  duels_won: number;
  interceptions: number;
  tackles: number;
}

export interface TerritoryStats {
  possession_pct?: number | null;
  field_tilt?: number | null;
  box_entries: number;
}

export interface TempoStats {
  direct_speed?: number | null;
  buildup_attacks: number;
  direct_attacks: number;
}

export interface AdvancedTeamStat {
  team: { id: string; name: string };
  actions: number;
  possession_value: PossessionValue | null;
  passing: PassingStats;
  carrying: CarryingStats;
  creation: CreationStats;
  defending: DefendingStats;
  territory: TerritoryStats;
  tempo: TempoStats;
}

export interface AdvancedTeamsResponse {
  match_id: string;
  teams: AdvancedTeamStat[];
}

export interface AdvancedPlayerStat {
  player: { id: string; name: string; shirt_number: number | null };
  team_id: string;
  minutes_played: number | null;
  actions: number;
  possession_value: PossessionValue | null;
  passing: PassingStats;
  creation: CreationStats;
  defending: DefendingStats;
}

export interface AdvancedPlayersResponse {
  match_id: string;
  sorted_by: string;
  players: AdvancedPlayerStat[];
}

export interface NetworkNode {
  player: { id: string; name: string; shirt_number: number | null };
  avg_x: number | null;
  avg_y: number | null;
  passes: number;
  passes_received: number;
}

export interface NetworkEdge {
  from: { id: string; name: string };
  to: { id: string; name: string };
  passes: number;
}

export interface PassNetwork {
  team: { id: string; name: string };
  window: { kind: string; until_seconds: number | null };
  centralization: number | null;
  nodes: NetworkNode[];
  edges: NetworkEdge[];
}

export interface AdvancedNetworkResponse {
  match_id: string;
  networks: PassNetwork[];
}

export interface MomentumResponse {
  match_id: string;
  points: { minute: number; value: number }[];
}

export interface LineupPlayer {
  player_id: string;
  name: string;
  shirt_number: string;
  position_id: number;
  is_captain: boolean;
}

export interface LineupSide {
  formation: string;
  confirmed: boolean;
  lineup_type?: string;
  coach?: { name: string };
  starters: LineupPlayer[] | null;
  subs: LineupPlayer[] | null;
}

export interface LineupsResponse {
  match_id: string;
  home_team: TeamRef;
  away_team: TeamRef;
  home: LineupSide;
  away: LineupSide;
}

export interface LivePlayer {
  player_id?: string;
  name: string;
  shirt_number: string | null;
  position_id: number | null;
  is_captain: boolean;
  status: string;
  stats?: { key: string; title: string; type: string; value: number; total?: number }[];
}

export interface LiveEvent {
  type: string;
  minute: number;
  added: number;
  team_id?: string;
  player: { player_id?: string; name: string } | null;
  assist: { player_id?: string; name: string } | null;
  player_in: { player_id?: string; name: string } | null;
  player_out: { player_id?: string; name: string } | null;
  score_home: number | null;
  score_away: number | null;
  detail: string | null;
}

export interface LiveStat {
  group: string;
  key: string;
  title: string;
  home: string;
  away: string;
  format_type: string;
}

export interface LiveResponse {
  match_id: string;
  status: string;
  live: boolean;
  clock: { period: string; minute: number; added: number; display: string } | null;
  score_home: number | null;
  score_away: number | null;
  home_team: { id?: string; name: string };
  away_team: { id?: string; name: string };
  on_pitch: { home: LivePlayer[]; away: LivePlayer[] } | null;
  events: LiveEvent[];
  stats: LiveStat[];
  fetched_at: string | null;
  age_seconds: number | null;
  stale: boolean;
}

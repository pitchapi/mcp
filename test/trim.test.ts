import { describe, expect, it } from 'vitest';

import {
  findLeague,
  trimDateMatches,
  trimLeagueMatches,
  trimLineups,
  trimLive,
  trimMatch,
  trimMomentum,
  trimNetwork,
  trimPlayerAnalytics,
  trimShots,
  trimStats,
  trimTeamAnalytics,
} from '../src/trim.js';

import {
  dateDoc,
  leaguesDoc,
  leagueMatchesDoc,
  lineupsDoc,
  liveDoc,
  matchDoc,
  momentumDoc,
  networkDoc,
  playersAdvancedDoc,
  shotsDoc,
  statsDoc,
  teamsAdvancedDoc,
} from './fixtures.js';

const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), 'utf8');
const text = (value: unknown): string => JSON.stringify(value);

describe('findLeague', () => {
  it('returns every league whose name matches, with its country', () => {
    const result = findLeague(leaguesDoc().leagues, 'Premier League');
    expect(result.total).toBe(10);
    expect(result.returned).toBe(4);
    expect(result.leagues.map((l) => l.country_code).sort()).toEqual(['CAN', 'EGY', 'ENG', 'RUS']);
  });

  it('caps the hits and never leaks the fields it drops', () => {
    const result = findLeague(leaguesDoc().leagues, 'a');
    expect(result.returned).toBeLessThanOrEqual(8);
    const json = text(result.leagues);
    expect(json).not.toContain('image_url');
    expect(json).not.toContain('is_free');
    expect(result.leagues.every((l) => /^l_[0-9A-Za-z]{6}$/.test(l.id))).toBe(true);
  });

  it('matches a country code', () => {
    const result = findLeague(leaguesDoc().leagues, 'esp');
    expect(result.leagues.map((l) => l.name)).toEqual(['La Liga']);
  });

  it('prefers an exact id over a name fragment', () => {
    const result = findLeague(leaguesDoc().leagues, 'l_000003');
    expect(result.leagues[0]?.name).toBe('Serie A');
  });

  it('says so when nothing matched, rather than returning an empty list unexplained', () => {
    const result = findLeague(leaguesDoc().leagues, 'zzzz');
    expect(result.leagues).toEqual([]);
    expect(result.note).toContain('77');
  });
});

describe('list_matches', () => {
  it('trims date rows, keeping the league and dropping image urls', () => {
    const result = trimDateMatches(dateDoc(), 40);
    expect(result.mode).toBe('date');
    expect(result.date).toBe('2026-11-30');
    expect(result.showing).toBe(2);
    expect(result.total).toBe(2);
    expect(text(result)).not.toContain('image_url');
    expect(result.matches[0]?.league).toEqual({ id: 'l_000001', name: 'Premier League' });
    expect(result.matches[0]?.score_home).toBe(2);
  });

  it('reports how many rows it withheld', () => {
    const result = trimDateMatches(dateDoc(), 1);
    expect(result.showing).toBe(1);
    expect(result.total).toBe(2);
    expect(result.note).toContain('Showing 1 of 2');
  });

  it('applies from/to before the limit, so a window means the window', () => {
    const document = leagueMatchesDoc(60);
    const december = trimLeagueMatches(document, { limit: 5, from: '2026-12-01', to: '2026-12-31' });
    expect(december.total).toBe(30);
    expect(december.matches.every((m) => m.date === '2026-12-06')).toBe(true);
    expect(december.note).toContain('Showing 5 of 30');

    const august = trimLeagueMatches(document, { limit: 100, from: '2026-08-01', to: '2026-08-31' });
    expect(august.total).toBe(30);
    expect(august.showing).toBe(30);
    expect(august.note).toBeUndefined();
  });

  it('drops a null date when a window is requested, and keeps it when none is', () => {
    const base = leagueMatchesDoc(2);
    const document = {
      ...base,
      matches: base.matches.map((m, i) => (i === 0 ? { ...m, date: null } : m)),
    };
    expect(trimLeagueMatches(document, { limit: 10 }).total).toBe(2);
    expect(trimLeagueMatches(document, { limit: 10, from: '2026-01-01' }).total).toBe(1);
  });

  it('keeps the league once at the root for a league listing, not on every row', () => {
    const result = trimLeagueMatches(leagueMatchesDoc(30), { limit: 40 });
    expect(result.league).toEqual({ id: 'l_000001', name: 'Premier League', season: '2026/2027' });
    expect(result.matches[0]).not.toHaveProperty('league');
    expect(result.showing).toBe(30);
  });
});

describe('get_match', () => {
  it('keeps the round name and season, drops the images', () => {
    const result = trimMatch(matchDoc());
    expect(result.round_name).toBe('Round 13');
    expect(result.season).toBe('2026/2027');
    expect(result.referee).toBe('A. Referee');
    expect(text(result)).not.toContain('image_url');
    expect(bytes(result)).toBeLessThan(600);
  });

  it('carries a status the OpenAPI enum does not list', () => {
    // The enum in openapi.yaml stops at finished; production also serves
    // postponed, cancelled and awarded. The tool must not validate against it.
    expect(trimMatch({ ...matchDoc(), status: 'postponed' }).status).toBe('postponed');
  });
});

describe('get_match_stats', () => {
  it('keeps format_type, because 56 could be a percentage or a count', () => {
    const result = trimStats(statsDoc());
    const item = result.periods[0]?.groups[0]?.items[0];
    expect(item?.format_type).toBe('integer');
    expect(text(result)).not.toContain('image_url');
  });
});

describe('get_match_shots', () => {
  it('flattens the period buckets into one chronological list, extra time included', () => {
    const result = trimShots(shotsDoc());
    expect(result.count).toBe(5);
    expect(result.shots.map((s) => s.minute)).toEqual([12, 30, 78, 103, 118]);
    expect(result.shots.map((s) => s.period)).toEqual([
      'FirstHalf',
      'FirstHalf',
      'SecondHalf',
      'FirstHalfExtra',
      'SecondHalfExtra',
    ]);
  });

  it('drops the keeper, goal geometry and shot ids, and rounds coordinates', () => {
    const result = trimShots(shotsDoc());
    const json = text(result);
    for (const dropped of ['keeper', 'goal_crossed_y', 'is_inside_box', 'position_id', 'expected_goals_on_target']) {
      expect(json).not.toContain(dropped);
    }
    expect(result.shots[0]?.x).toBe(92.35);
    expect(json).not.toContain('"id":"s_');
  });

  it('answers an empty shotmap with a note rather than an error', () => {
    const result = trimShots({ match_id: 'm_000001', periods: [] });
    expect(result.count).toBe(0);
    expect(result.note).toContain('no shotmap');
  });
});

describe('get_match_analytics — team', () => {
  it('keeps the headline rollups and drops the audit fields', () => {
    const result = trimTeamAnalytics(teamsAdvancedDoc());
    expect(result.teams).toHaveLength(2);
    const json = text(result);
    for (const dropped of [
      'progressive_pass_distance',
      'carry_distance',
      'miscontrols',
      'switches',
      'through_balls',
      'opponent_passes',
      'challenges',
      'avg_defensive_action_x',
      'avg_action_x',
      'chances_created',
      'second_assists',
      'sca_breakdown',
      'vaep_offensive',
      'pv_total',
    ]) {
      expect(json).not.toContain(dropped);
    }
    const arsenal = result.teams[0];
    expect(arsenal?.defending.ppda).toBe(9.43);
    expect(arsenal?.territory.field_tilt).toBe(61.5);
    expect(bytes(result)).toBeLessThan(2_500);
  });

  it('keeps an uncomputed possession value null rather than zero', () => {
    const base = teamsAdvancedDoc();
    const document = {
      ...base,
      teams: base.teams.map((team, i) => (i === 0 ? { ...team, possession_value: null } : team)),
    };
    expect(trimTeamAnalytics(document).teams[0]?.possession_value).toBeNull();
  });
});

describe('get_match_analytics — players', () => {
  it('keeps the API ordering and reports the size it withheld', () => {
    const result = trimPlayerAnalytics(playersAdvancedDoc(26), 10);
    expect(result.showing).toBe(10);
    expect(result.total).toBe(26);
    expect(result.sorted_by).toBe('vaep_total');
    expect(result.players[0]?.player.name).toBe('Player 0');
    expect(result.note).toContain('top 10 of 26');
  });

  it('is the only part carrying xG chain and xG buildup', () => {
    const result = trimPlayerAnalytics(playersAdvancedDoc(3), 10);
    expect(result.players[0]?.creation.xg_chain).toBe(0.9123);
    expect(result.players[0]?.creation.xg_buildup).toBe(0.4123);
    expect(text(trimTeamAnalytics(teamsAdvancedDoc()))).not.toContain('xg_chain');
  });

  it('fits inside a 12 KB budget for the top ten of a squad', () => {
    expect(bytes(trimPlayerAnalytics(playersAdvancedDoc(26), 10))).toBeLessThan(12_000);
  });
});

describe('get_match_analytics — network', () => {
  it('keeps the window kind and the passing origins, drops the graph measures', () => {
    const result = trimNetwork(networkDoc());
    const network = result.networks[0];
    expect(network?.window.kind).toBe('first_substitution');
    expect(network?.nodes[0]?.avg_x).toBe(44.2);
    const json = text(result);
    for (const dropped of ['betweenness', 'clustering', 'degree', 'strength']) {
      expect(json).not.toContain(dropped);
    }
  });

  it('keeps the 15 heaviest edges and says how many there were', () => {
    const result = trimNetwork(networkDoc(11, 40));
    const network = result.networks[0];
    expect(network?.edges).toHaveLength(15);
    expect(network?.edges_shown).toBe(15);
    expect(network?.edges_total).toBe(40);
    expect(network?.edges[0]?.passes).toBe(30);
  });
});

describe('get_match_analytics — momentum', () => {
  it('decimates to about thirty points and keeps the peak', () => {
    const result = trimMomentum(momentumDoc(96));
    expect(result.points.length).toBeLessThanOrEqual(31);
    expect(result.points.length).toBeGreaterThanOrEqual(29);
    expect(result.peak?.minute).toBe(64);
    expect(result.peak?.side).toBe('home');
    // Both ends of the series survive, so the shape is not silently cropped.
    expect(result.points[0]?.minute).toBe(1);
    expect(result.points.at(-1)?.minute).toBe(96);
  });

  it('treats an empty series as an answer, not an error', () => {
    const result = trimMomentum({ match_id: 'm_000001', points: [] });
    expect(result.points).toEqual([]);
    expect(result.peak).toBeNull();
    expect(result.note).toContain('valid answer');
    expect(bytes(result)).toBeLessThan(200);
  });
});

describe('get_lineups', () => {
  it('keeps confirmed, coach and shirt numbers, drops pitch coordinates', () => {
    const result = trimLineups(lineupsDoc());
    expect(result.home.confirmed).toBe(true);
    expect(result.home.coach).toBe('M. Arteta');
    expect(result.home.starters).toHaveLength(11);
    expect(result.home.starters?.[0]?.is_captain).toBe(true);
    expect(text(result)).not.toContain('pitch_x');
    expect(text(result)).not.toContain('lineup_type');
  });

  it('keeps a null lineup null, which is not the same as a prediction', () => {
    const result = trimLineups(lineupsDoc());
    expect(result.away.confirmed).toBe(false);
    expect(result.away.starters).toBeNull();
    expect(result.away.subs).toBeNull();
  });
});

describe('get_live_match', () => {
  it('drops the lineups, the per-player stat lines and the per-half stats', () => {
    const result = trimLive(liveDoc());
    const json = text(result);
    expect(json).not.toContain('"lineups"');
    expect(json).not.toContain('stats_halves');
    expect(json).not.toContain('elapsed_seconds');
    expect(json).not.toContain('image_url');
    // The per-player stat lines carried `"type":"integer"`, `"total"` and one
    // object per figure; the team stats carry none of those.
    expect(json).not.toContain('"type":"integer"');
    expect(json).not.toContain('"total":4');
  });

  it('keeps the full event list — the only chronology the API has', () => {
    const result = trimLive(liveDoc());
    expect(result.events).toHaveLength(2);
    expect(result.events[0]?.type).toBe('Goal');
    expect(result.events[0]?.assist).toBe('Player 2');
    expect(result.events[1]?.added).toBe(2);
  });

  it('keeps a curated set of team stats and the on-pitch XI', () => {
    const result = trimLive(liveDoc());
    const keys = result.stats.map((s) => s.key);
    expect(keys).toContain('expected_goals');
    expect(keys).toContain('ppda');
    expect(keys).not.toContain('ground_duels_won');
    expect(keys).not.toContain('dribbles_succeeded');
    expect(result.on_pitch?.home).toHaveLength(11);
    expect(result.on_pitch?.home[0]).toEqual({
      player_id: 'p_100000',
      name: 'Player 0',
      shirt_number: '1',
      status: 'on_pitch',
    });
  });

  it('fits inside a 15 KB budget against a 46-57 KB document', () => {
    const result = trimLive(liveDoc());
    expect(bytes(result)).toBeLessThan(15_000);
  });

  it('says it is outside the live window instead of looking broken', () => {
    const document = liveDoc();
    document.live = false;
    document.events = [];
    document.stats = [];
    const result = trimLive(document);
    expect(result.note).toContain('outside the live window');
  });
});

/**
 * Fixtures shaped like the API's real documents, field for field, including
 * the ones this server drops (`image_url`, `format_type`, `lineups`,
 * `stats_halves`, the graph measures). The drops are the thing under test, so a
 * fixture without them would prove nothing.
 *
 * Hand-built rather than captured, because a captured document needs a key and
 * a network at test time. The scheduled contract test in
 * `.github/workflows/contract.yml` is what notices when the live shapes move.
 */

const IMG = 'https://cdn.pitchapi.dev/img/abc123.webp';

export function leaguesDoc() {
  const rows = [
    ['l_000001', 'Premier League', 'ENG'],
    ['l_000002', 'La Liga', 'ESP'],
    ['l_000003', 'Serie A', 'ITA'],
    ['l_000004', 'Bundesliga', 'GER'],
    ['l_000005', 'Ligue 1', 'FRA'],
    ['l_000006', 'Premier League', 'RUS'],
    ['l_000007', 'Premier League', 'EGY'],
    ['l_000008', 'Premier League', 'CAN'],
    ['l_000009', 'Eredivisie', 'NED'],
    ['l_000010', 'Primeira Liga', 'POR'],
  ] as const;

  return {
    leagues: rows.map(([id, name, code]) => ({
      id,
      name,
      country_code: code,
      image_url: IMG,
      seasons: ['2024/2025', '2025/2026'],
      is_free: true,
    })),
  };
}

export function dateDoc() {
  return {
    date: '2026-11-30',
    matches: [
      {
        id: 'm_000001',
        league: { id: 'l_000001', name: 'Premier League', image_url: IMG },
        home_team: { id: 't_000001', name: 'Arsenal', image_url: IMG },
        away_team: { id: 't_000002', name: 'Chelsea', image_url: IMG },
        time_utc: '2026-11-30T20:00:00Z',
        status: 'finished',
        score_home: 2,
        score_away: 1,
      },
      {
        id: 'm_000002',
        league: { id: 'l_000002', name: 'La Liga', image_url: IMG },
        home_team: { id: 't_000003', name: 'Real Betis', image_url: IMG },
        away_team: { id: 't_000004', name: 'Sevilla', image_url: IMG },
        time_utc: '2026-11-30T18:30:00Z',
        status: 'finished',
        score_home: 0,
        score_away: 0,
      },
    ],
  };
}

export function leagueMatchesDoc(count = 60) {
  const matches = Array.from({ length: count }, (_, i) => ({
    id: `m_1${String(i).padStart(5, '0')}`,
    date: i < 30 ? '2026-08-15' : '2026-12-06',
    time_utc: '2026-08-15T14:00:00Z',
    status: 'finished',
    home_team: { id: 't_000001', name: 'Arsenal', image_url: IMG },
    away_team: { id: 't_000002', name: 'Chelsea', image_url: IMG },
    score_home: 1,
    score_away: 0,
  }));
  return {
    league: { id: 'l_000001', name: 'Premier League', season: '2026/2027', image_url: IMG },
    matches,
  };
}

export function matchDoc() {
  return {
    id: 'm_000001',
    league: { id: 'l_000001', name: 'Premier League', image_url: IMG },
    season: '2026/2027',
    home_team: { id: 't_000001', name: 'Arsenal', image_url: IMG },
    away_team: { id: 't_000002', name: 'Chelsea', image_url: IMG },
    date: '2026-11-30',
    time_utc: '2026-11-30T20:00:00Z',
    status: 'finished',
    score_home: 2,
    score_away: 1,
    round_name: 'Round 13',
    has_playoff: false,
    referee: 'A. Referee',
    stadium: 'Emirates Stadium',
  };
}

export function statsDoc() {
  return {
    match_id: 'm_000001',
    home_team: { id: 't_000001', name: 'Arsenal', image_url: IMG },
    away_team: { id: 't_000002', name: 'Chelsea', image_url: IMG },
    periods: [
      {
        period: 'All',
        groups: [
          {
            group_name: 'Top stats',
            items: [
              { title: 'Ball possession', key: 'BallPossesion', home: '56', away: '44', format_type: 'integer' },
              { title: 'Expected goals (xG)', key: 'expected_goals', home: '1.83', away: '0.94', format_type: 'double' },
            ],
          },
          {
            group_name: 'Discipline',
            items: [{ title: 'Yellow cards', key: 'yellow_cards', home: '1', away: '3', format_type: 'integer' }],
          },
        ],
      },
    ],
  };
}

export function shotsDoc() {
  const shot = (over: Record<string, unknown>) => ({
    id: 's_000001',
    player: { id: 'p_000001', name: 'B. Saka', position_id: 8, image_url: IMG },
    team_id: 't_000001',
    x: 92.3456,
    y: 40.1234,
    expected_goals: 0.2345,
    expected_goals_on_target: 0.4123,
    is_on_target: true,
    goal_crossed_y: 36.1,
    goal_crossed_z: 1.2,
    is_inside_box: true,
    shot_type: 'RightFoot',
    situation: 'RegularPlay',
    minute: 12,
    event_type: 'Attempt',
    is_blocked: false,
    is_own_goal: false,
    is_saved_off_line: false,
    keeper: { id: 'p_000099', name: 'R. Sanchez', position_id: 1, image_url: IMG },
    ...over,
  });

  return {
    match_id: 'm_000001',
    periods: [
      { period: 'SecondHalf', shots: [shot({ minute: 78, event_type: 'Goal' })] },
      { period: 'FirstHalf', shots: [shot({ minute: 12 }), shot({ id: 's_000002', minute: 30, minute_added: 2 })] },
      { period: 'FirstHalfExtra', shots: [shot({ id: 's_000003', minute: 103, event_type: 'Goal' })] },
      { period: 'SecondHalfExtra', shots: [shot({ id: 's_000004', minute: 118 })] },
    ],
  };
}

const teamStat = (name: string, id: string, extra: Record<string, unknown> = {}) => ({
  team: { id, name },
  actions: 812,
  possession_value: { xt_total: 1.234567, vaep_total: 2.345678 },
  passing: {
    passes: 512,
    pass_accuracy: 84.12345,
    progressive_passes: 71,
    progressive_pass_distance: 1234.5,
    passes_into_box: 22,
    key_passes: 9,
    assists: 2,
    through_balls: 1,
    crosses: 14,
    switches: 6,
  },
  carrying: {
    carries: 210,
    carry_distance: 3456.7,
    progressive_carries: 24,
    progressive_carry_distance: 890.1,
    carries_into_final_third: 18,
    carries_into_box: 5,
    take_ons: 12,
    take_ons_won: 7,
    miscontrols: 3,
    dispossessed: 4,
  },
  creation: {
    sca: 31,
    gca: 2,
    chances_created: 9,
    second_assists: 3,
    sca_breakdown: { pass_live: 20, pass_dead: 4, take_on: 2, shot: 4, foul_drawn: 1, defensive: 0 },
    xag: 1.345,
  },
  defending: {
    tackles: 18,
    interceptions: 9,
    blocks: 3,
    clearances: 21,
    duels_won: 44,
    aerials: 12,
    aerials_won: 6,
    ppda: 9.4321,
    opponent_passes: 312,
    defensive_actions: 33,
    challenges: 4,
    avg_defensive_action_x: 44.1,
    high_turnovers: 7,
    counterpress_regains_5s: 11,
    ball_recovery_time: 18.4,
  },
  territory: { possession_pct: 56.0, field_tilt: 61.5, final_third_entries: 28, box_entries: 19, avg_action_x: 47.2 },
  tempo: {
    passes_per_sequence: 4.2,
    sequence_time: 12.1,
    direct_speed: 2.51,
    buildup_attacks: 7,
    direct_attacks: 4,
  },
  ...extra,
});

export function teamsAdvancedDoc() {
  return {
    match_id: 'm_000001',
    teams: [teamStat('Arsenal', 't_000001'), teamStat('Chelsea', 't_000002')],
  };
}

export function playersAdvancedDoc(count = 26) {
  const players = Array.from({ length: count }, (_, i) => ({
    player: { id: `p_1${String(i).padStart(5, '0')}`, name: `Player ${String(i)}`, shirt_number: i + 1 },
    team_id: i < 13 ? 't_000001' : 't_000002',
    minutes_played: 90,
    actions: 60 - i,
    possession_value: { xt_total: 0.1234, vaep_total: 0.9876 - i * 0.01, pv_total: 0.4 },
    passing: {
      passes: 40 - i,
      pass_accuracy: 88.5,
      progressive_passes: 5,
      progressive_pass_distance: 120.0,
      passes_into_box: 2,
      key_passes: 3,
      assists: 1,
      through_balls: 0,
      crosses: 2,
      switches: 1,
    },
    creation: {
      sca: 6,
      gca: 1,
      chances_created: 3,
      second_assists: 1,
      sca_breakdown: { pass_live: 4, pass_dead: 1, take_on: 1, shot: 0, defensive: 0 },
      xag: 0.3123,
      xg_chain: 0.9123,
      xg_buildup: 0.4123,
    },
    defending: {
      tackles: 3,
      interceptions: 2,
      blocks: 1,
      clearances: 1,
      duels_won: 5,
      aerials: 2,
      aerials_won: 1,
    },
    goalkeeping: null,
  }));
  return { match_id: 'm_000001', sorted_by: 'vaep_total', players };
}

export function networkDoc(nodeCount = 11, edgeCount = 40) {
  const nodes = Array.from({ length: nodeCount }, (_, i) => ({
    player: { id: `p_1${String(i).padStart(5, '0')}`, name: `Player ${String(i)}`, shirt_number: i + 1 },
    avg_x: 44.2 + i,
    avg_y: 20.1 + i,
    passes: 40 - i,
    passes_received: 30 - i,
    degree: 9,
    strength: 61,
    betweenness: 0.1234,
    clustering: 0.4211,
  }));
  const edges = Array.from({ length: edgeCount }, (_, i) => ({
    from: { id: 'p_100000', name: 'Player 0', shirt_number: 1 },
    to: { id: `p_1${String(i % nodeCount).padStart(5, '0')}`, name: `Player ${String(i % nodeCount)}`, shirt_number: (i % nodeCount) + 1 },
    passes: 30 - i,
  }));
  return {
    match_id: 'm_000001',
    networks: [
      {
        team: { id: 't_000001', name: 'Arsenal' },
        window: { kind: 'first_substitution', until_seconds: 3721.5 },
        centralization: 0.5812,
        nodes,
        edges,
      },
    ],
  };
}

export function momentumDoc(points = 96) {
  return {
    match_id: 'm_000001',
    points: Array.from({ length: points }, (_, i) => ({
      minute: i + 1,
      value: Math.sin(i / 8) * 0.5 + (i === 63 ? 1.9 : 0),
    })),
  };
}

export function lineupsDoc() {
  const player = (i: number, captain = false) => ({
    player_id: `p_1${String(i).padStart(5, '0')}`,
    name: `Player ${String(i)}`,
    shirt_number: String(i + 1),
    position_id: 8,
    is_captain: captain,
    pitch_x: 44.2,
    pitch_y: 20.1,
  });

  return {
    match_id: 'm_000001',
    home_team: { id: 't_000001', name: 'Arsenal', image_url: IMG },
    away_team: { id: 't_000002', name: 'Chelsea', image_url: IMG },
    home: {
      formation: '4-3-3',
      confirmed: true,
      coach: { name: 'M. Arteta' },
      starters: Array.from({ length: 11 }, (_, i) => player(i, i === 0)),
      subs: [player(20), player(21)],
    },
    away: {
      formation: '4-2-3-1',
      confirmed: false,
      lineup_type: 'lastStarting11',
      coach: { name: 'E. Maresca' },
      starters: null,
      subs: null,
    },
  };
}

const livePlayer = (i: number) => ({
  player_id: `p_1${String(i).padStart(5, '0')}`,
  name: `Player ${String(i)}`,
  shirt_number: String(i + 1),
  position_id: 8,
  is_captain: i === 0,
  status: 'on_pitch',
  subbed_off_minute: null,
  subbed_on_minute: null,
  red_card_minute: null,
  stats: Array.from({ length: 12 }, (_, k) => ({
    key: `stat_${String(k)}`,
    title: `Stat ${String(k)}`,
    type: 'integer',
    value: 3.5,
    total: 4,
  })),
});

const liveStat = (key: string, title: string, home: string, away: string) => ({
  group: 'Top stats',
  key,
  title,
  home,
  away,
  format_type: 'integer',
});

export function liveDoc() {
  return {
    match_id: 'm_000001',
    status: 'started',
    live: true,
    clock: { period: 'SecondHalf', minute: 63, added: 0, display: "63'", elapsed_seconds: 3890 },
    score_home: 2,
    score_away: 1,
    home_team: { id: 't_000001', name: 'Arsenal', image_url: IMG },
    away_team: { id: 't_000002', name: 'Chelsea', image_url: IMG },
    lineups: {
      home: {
        formation: '4-3-3',
        confirmed: true,
        coach: { name: 'M. Arteta' },
        starters: Array.from({ length: 11 }, (_, i) => livePlayer(i)),
        subs: [livePlayer(20)],
      },
      away: {
        formation: '4-2-3-1',
        confirmed: true,
        coach: { name: 'E. Maresca' },
        starters: Array.from({ length: 11 }, (_, i) => livePlayer(i + 30)),
        subs: [livePlayer(40)],
      },
    },
    on_pitch: {
      home: Array.from({ length: 11 }, (_, i) => livePlayer(i)),
      away: Array.from({ length: 11 }, (_, i) => livePlayer(i + 30)),
    },
    events: [
      {
        type: 'Goal',
        minute: 12,
        added: 0,
        team_id: 't_000001',
        player: { player_id: 'p_100001', name: 'Player 1' },
        assist: { player_id: 'p_100002', name: 'Player 2' },
        player_in: null,
        player_out: null,
        score_home: 1,
        score_away: 0,
        detail: 'Right-footed shot',
      },
      {
        type: 'Card',
        minute: 44,
        added: 2,
        team_id: 't_000002',
        player: { player_id: 'p_100031', name: 'Player 31' },
        assist: null,
        player_in: null,
        player_out: null,
        score_home: null,
        score_away: null,
        detail: 'Yellow card',
      },
    ],
    stats: [
      liveStat('BallPossesion', 'Ball possession', '56', '44'),
      liveStat('expected_goals', 'Expected goals (xG)', '1.83', '0.94'),
      liveStat('total_shots', 'Total shots', '14', '9'),
      liveStat('ppda', 'PPDA', '9.4', '11.2'),
      liveStat('fouls', 'Fouls committed', '8', '12'),
      liveStat('yellow_cards', 'Yellow cards', '1', '3'),
      // Deliberately present and deliberately dropped: not a headline figure.
      liveStat('ground_duels_won', 'Ground duels won', '24 (48%)', '26 (52%)'),
      liveStat('dribbles_succeeded', 'Successful dribbles', '7 (58%)', '5 (42%)'),
    ],
    stats_halves: {
      first: [liveStat('BallPossesion', 'Ball possession', '58', '42')],
      second: [liveStat('BallPossesion', 'Ball possession', '53', '47')],
    },
    fetched_at: '2026-11-30T21:04:12Z',
    age_seconds: 4,
    stale: false,
  };
}

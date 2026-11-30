// The bike and elliptical plans: stages you unlock with green sessions, and
// targets that grow with you, in watts or in resistance levels. Same traffic
// lights as the runs (plan.js).
import { DAY, finalColor, dayStart, daysBetween } from './plan.js';
import { kgOf } from './calories.js';

export const BIKE_MAX = 12;
export const WARM_MIN = 5;
export const COOL_MIN = 3;
const LAYOFF_DAYS = 10;

// What your targets are in. "power" below means your steady value in that
// unit: watts, or a level ridden at a steady 80–90 rpm. Bikes without either
// are ridden by feel (no steady value).
export const UNITS = {
  watts: { step: 5, min: 30, max: 400, short: 'W' },
  level: { step: 1, min: 1, max: 30, short: 'level' },
};
export const sessionUnit = s => s.unit || (s.watts ? 'watts' : 'feel');

// Targets are a share of your steady power. met = fallback calorie rate for
// bikes that don't show watts (Compendium of Physical Activities).
export const ZONES = {
  easy: { label: 'Easy', pct: 0.6, met: 4.8, talk: 'Easy spin. You could chat all day.' },
  steady: { label: 'Steady', pct: 1, met: 6.8, talk: 'Breathing harder, still talking in short sentences.' },
  strong: { label: 'Strong', pct: 1.15, met: 8.8, talk: 'A few words at a time.' },
  hard: { label: 'Hard', pct: 1.35, met: 11, talk: 'Big effort, only for a minute. Spin faster rather than grinding.' },
};

const E = 'easy', S = 'steady', ST = 'strong', H = 'hard';
const rep = (n, ...pairs) => Array.from({ length: n }, () => pairs).flat();

// Minutes per block. Every ride adds a 5-min easy warm-up and a 3-min cool-down.
export const BIKE_STAGES = [
  { n: 1, name: '15 min steady', main: [[S, 15]] },
  { n: 2, name: '18 min steady', main: [[S, 18]] },
  { n: 3, name: '21 min steady', main: [[S, 21]] },
  { n: 4, name: '25 min steady', main: [[S, 25]] },
  { n: 5, name: '5 × (3 strong / 2 easy)', main: rep(5, [ST, 3], [E, 2]), milestone: 'Intervals start' },
  { n: 6, name: '4 × (5 strong / 2 easy)', main: rep(4, [ST, 5], [E, 2]) },
  { n: 7, name: '3 × (8 strong / 2 easy)', main: rep(3, [ST, 8], [E, 2]) },
  { n: 8, name: '2 × (12 strong / 3 easy)', main: rep(2, [ST, 12], [E, 3]) },
  { n: 9, name: '6 × (1 hard / 2 easy) + 12 steady', main: [...rep(6, [H, 1], [E, 2]), [S, 12]], milestone: 'Hard minutes' },
  { n: 10, name: '8 × (1 hard / 2 easy) + 12 steady', main: [...rep(8, [H, 1], [E, 2]), [S, 12]] },
  { n: 11, name: '30 min strong, non-stop', main: [[ST, 30]] },
  { n: 12, name: '35 min strong, non-stop', main: [[ST, 35]], milestone: 'The goal' },
];

// The elliptical plan (Oct 30): short hard minutes, because the bike hurt your
// outer hip and these fit your gym limit. It builds to 10 × (1 hard / 1 easy),
// the routine in Hood et al. 2011: sedentary adults averaging 45, three times
// a week. Calorie rates: the 2024 Adult Compendium has the elliptical at 5.0
// METs (moderate) and 9.0 (vigorous); easy and strong are estimates around those.
export const ELLIPTICAL_ZONES = {
  easy: { label: 'Easy', pct: 0.6, met: 4, talk: 'Easy pace. You could chat all day.' },
  steady: { label: 'Steady', pct: 1, met: 5, talk: 'Breathing harder, still talking in short sentences.' },
  strong: { label: 'Strong', pct: 1.15, met: 7, talk: 'A few words at a time.' },
  // Nov 16: at 135% of steady (215–225 W) you could only hold about 200 W for
  // 45 s, so hard is now 115%: hard enough, and a full minute five times over.
  hard: { label: 'Hard', pct: 1.15, met: 9, talk: 'Big effort, a few words at most. Hard, not all-out.' },
};

// Nov 10: never more than 21 minutes in all (your limit; it gets boring), so
// a 4-min warm-up, a 2-min cool-down, no easy minute after the last hard one,
// and a goal of 8 hard minutes rather than Hood's 10. After the goal you keep
// getting fitter through the watts, which climb as sessions feel easy.
const ivl = (n, easy) => rep(n, [H, 1], [E, easy]).slice(0, -1);
export const ELLIPTICAL_STAGES = [
  { n: 1, name: '12 min steady', main: [[S, 12]] },
  { n: 2, name: '4 × (1 hard / 2 easy)', main: ivl(4, 2), milestone: 'Intervals start' },
  { n: 3, name: '5 × (1 hard / 2 easy)', main: ivl(5, 2) },
  { n: 4, name: '6 × (1 hard / 1½ easy)', main: ivl(6, 1.5), milestone: 'Shorter breaks' },
  { n: 5, name: '7 × (1 hard / 1 easy)', main: ivl(7, 1) },
  { n: 6, name: '8 × (1 hard / 1 easy)', main: ivl(8, 1), milestone: 'The goal' },
];

// Everything that differs between the machines. Each keeps its own stage,
// steady level and history.
export const MACHINES = {
  bike: {
    key: 'bike', name: 'Bike', lc: 'bike', label: 'Ride', noun: 'ride', nouns: 'rides', Nouns: 'Rides', doing: 'Riding',
    stages: BIKE_STAGES, zones: ZONES, shown: ['easy', 'steady', 'strong', 'hard'],
    warm: WARM_MIN, cool: COOL_MIN, maxMin: null,
    clips: { warm: 'bikewarm', cool: 'bikecool', easy: 'easy' },
    rpm: ' at 80–90 rpm', ease: 'Drop the resistance and spin easy.', easeShort: 'Spin easy',
    form: 'Keep about 80–90 rpm. Seat high enough that your knee stays slightly bent at the bottom.',
    goal: 'Two green 35-minute strong rides',
    keepGoing: 'Keep riding stage 12 two or three times a week, and your steady power keeps climbing.',
    planNote: 'Every ride starts with 5 minutes of easy spinning and ends with a 3-minute cool-down. You move up after 2 green rides in a row, repeat on amber, and drop back one on red.',
    levelHelp: 'Ride at a steady 80–90 rpm. Easy is 4 levels below your steady level, strong 2 above, hard 4 above. Levels differ between bike models, so try to use the same one.',
    feelHelp: 'No numbers: easy = chatty, steady = short sentences, strong = a few words, hard = a big minute.',
    levelNote: 'The level you rode the steady part at, at 80–90 rpm.',
    notesHint: 'Bike number, seat height, right Achilles fine…',
    liftOnly: 'Starts with 5 min of easy spinning on the bike.',
    calNote: 'Only if you entered your weight on the bike before starting. Otherwise leave it blank and the app estimates.',
    wattsHelp: 'Every target is a share of your steady power: easy 60%, steady 100%, strong 115%, hard 135%. Watts differ a little between bike models.',
    wattsNote: 'The watts you held in the steady part, from the bike’s screen.',
    wattsEg: 'e.g. 90',
  },
  elliptical: {
    key: 'elliptical', name: 'Elliptical', lc: 'elliptical', label: 'Elliptical', noun: 'session', nouns: 'sessions', Nouns: 'Sessions', doing: 'Working',
    stages: ELLIPTICAL_STAGES, zones: ELLIPTICAL_ZONES, shown: ['easy', 'steady', 'hard'],
    warm: 4, cool: 2, maxMin: 21,
    clips: { warm: 'ewarm', cool: 'ecool', easy: 'eeasy' },
    rpm: '', ease: 'Drop the level and go easy.', easeShort: 'Go easy',
    form: 'Stand tall, hips level, feet flat on the pedals. If your hip goes past 3 out of 10, ease off.',
    goal: 'Two green sessions of 8 hard minutes',
    keepGoing: 'Keep doing stage 6 two or three times a week, with a day in between, and your watts keep climbing.',
    planNote: 'Every session is 21 minutes or less: a 4-minute easy warm-up, the work, and a 2-minute cool-down. Leave a day between interval sessions. You move up after 2 green sessions in a row, repeat on amber, and drop back one on red. Once you reach the goal, the watts keep going up instead of the time.',
    levelHelp: 'Easy is 4 levels below your steady level, hard 4 above. Levels differ between machines, so try to use the same one.',
    feelHelp: 'No numbers: easy = chatty, steady = short sentences, hard = a big minute.',
    levelNote: 'The level you used in the steady part.',
    notesHint: 'Machine number, level, left hip fine…',
    liftOnly: 'Starts with 5 min easy on the elliptical or a brisk treadmill walk.',
    // Glave et al. 2018: ellipticals overestimate by about 100 kcal per 30 min.
    calNote: 'Optional. Elliptical screens tend to read high, so leaving this blank and using the app’s estimate is usually closer.',
    wattsHelp: 'Every target is a share of your steady watts: easy 60%, steady 100%, hard 115%. Watts differ between machines, so try to use the same one. Aim by watts, not METs: the METs on the screen are worked out from the same watts and your weight, and they read high. Calories still come from effort, not watts: no formula turns elliptical watts into calories reliably.',
    wattsNote: 'The watts you held in the steady part, from the elliptical’s screen.',
    wattsEg: 'e.g. 150',
  },
};
export const machineKey = state => (MACHINES[state.bike?.machine] ? state.bike.machine : 'bike');
export const machineOf = state => MACHINES[machineKey(state)];
// Each machine has its own unit: your gym's bikes show no watts (unit), the
// elliptical does (ellUnit, Nov 5: watts unless you pick otherwise).
export const unitOf = state => {
  const b = state.bike || {};
  return machineKey(state) === 'bike' ? b.unit || 'level' : b.ellUnit || 'watts';
};
export const unitKey = state => (machineKey(state) === 'bike' ? 'unit' : 'ellUnit');
const SETUP_MIN = 5;

export const bikeStage = (n, m = 'bike') => {
  const list = MACHINES[m].stages;
  return list[Math.min(list.length, Math.max(1, n)) - 1];
};

// setup = you still need a steady value. A stage with no steady part then gets
// 5 steady minutes after the warm-up to find it. A machine with a time limit
// (the elliptical: 21 min) drops intervals from the end until it fits, and
// never ends on an easy minute right before the cool-down.
// Nov 30: after a lift you're already warm, so the warm-up is 2 minutes.
export const AFTER_LIFT_WARM = 2;

export function bikeSegments(n, m = 'bike', { setup = false, afterLift = false } = {}) {
  const { clips, cool, maxMin } = MACHINES[m];
  const warm = afterLift ? AFTER_LIFT_WARM : MACHINES[m].warm;
  const main = [];
  if (setup && !bikeStage(n, m).main.some(([z]) => z === S)) main.push({ type: S, zone: S, clip: S, sec: SETUP_MIN * 60 });
  for (const [zone, min] of bikeStage(n, m).main) main.push({ type: zone, zone, clip: zone === E ? clips.easy : zone, sec: min * 60 });
  if (maxMin) {
    const room = (maxMin - warm - cool) * 60;
    const sum = () => main.reduce((a, s) => a + s.sec, 0);
    while (main.length > 1 && (sum() > room || main.at(-1).type === E)) main.pop();
  }
  return [
    { type: 'warmup', zone: E, clip: clips.warm, sec: warm * 60 },
    ...main,
    { type: 'cooldown', zone: E, clip: clips.cool, sec: cool * 60 },
  ];
}

export const zoneOf = type => (type === 'warmup' || type === 'cooldown' ? E : type);

// Each machine has its own shares of steady (the elliptical's hard is lower).
export const zoneWatts = (zone, power, m = 'bike') => (power ? Math.max(20, Math.round(power * (MACHINES[m] || MACHINES.bike).zones[zone].pct / 5) * 5) : null);

// On levels: at a steady cadence a level is roughly 15 W, so these steps
// match the watts zones (easy 60%, strong 115%, hard 135% of steady).
const LEVEL_STEP = { easy: -4, steady: 0, strong: 2, hard: 4 };
export function zoneTarget(zone, power, unit = 'watts', m = 'bike') {
  if (!power) return null;
  return unit === 'level' ? Math.max(1, power + LEVEL_STEP[zone]) : zoneWatts(zone, power, m);
}

export const isWork = type => type === S || type === ST || type === H;

export function bikeTotals(segs) {
  let workSec = 0, totalSec = 0;
  for (const s of segs) {
    totalSec += s.sec;
    if (isWork(s.type)) workSec += s.sec;
  }
  return { workSec, totalSec };
}

// Calories. With watts: the ACSM leg-cycling equation,
// VO2 (ml/kg/min) = 1.8 × work rate (kg·m/min) / body mass + 7.
// Without watts: a typical calorie rate for each effort zone.
export function bikeKcal(secByType, power, weight, units, m = 'bike') {
  const kg = kgOf(Number(weight) || 0, units);
  const zones = (MACHINES[m] || MACHINES.bike).zones;
  let kcal = 0;
  for (const [type, sec] of Object.entries(secByType)) {
    const zone = zoneOf(type);
    if (!zones[zone] || !sec) continue;
    // The watts formula is for bikes (ACSM leg cycling); the elliptical uses effort rates.
    const w = m === 'bike' ? zoneWatts(zone, power) : null;
    const perMin = w ? (1.8 * w * 6.12 + 7 * kg) * 5 / 1000 : zones[zone].met * kg * 3.5 * 5 / 1000;
    kcal += perMin * sec / 60;
  }
  return Math.round(kcal);
}

export const planSecByType = segs => segs.reduce((a, s) => ({ ...a, [s.type]: (a[s.type] || 0) + s.sec }), {});

// Replays every ride (and any change you made by hand) in order, so deleting
// a ride always leaves the stage and power consistent.
export function bikeProgression(state, now = Date.now()) {
  const b = state.bike;
  const m = machineKey(state);
  const top = MACHINES[m].stages.length;
  const onThis = x => (x.machine || 'bike') === m;
  const unit = unitOf(state);
  const u = UNITS[unit];
  const events = [
    ...(b.overrides || []).filter(onThis).map(o => ({ t: Date.parse(o.at), o })),
    ...state.sessions.filter(s => s.mode === 'bike' && onThis(s)).map(s => ({ t: Date.parse(s.at), s })),
  ].sort((x, y) => x.t - y.t);

  let stage = m === 'bike' ? b.startStage || 1 : 1;
  let power = null;
  let streak = 0, reds = 0, goal = false;
  let lastT = null, lastRedT = null;
  const powers = [];

  for (const e of events) {
    if (e.o) {
      if (e.o.stage) { stage = e.o.stage; streak = 0; }
      if ('power' in e.o && (e.o.unit || 'watts') === unit) power = e.o.power;
      continue;
    }
    const s = e.s;
    if (lastT !== null && e.t - lastT > LAYOFF_DAYS * DAY) { stage = Math.max(1, stage - 1); streak = 0; }
    lastT = e.t;
    // Rides logged in another unit still count for stages, not for the steady value.
    const same = !!u && sessionUnit(s) === unit;
    if (same && s.setPower) power = s.setPower;
    const c = finalColor(s);
    if (c === 'green') {
      reds = 0;
      streak++;
      if (same && s.effort === 'easy' && power && !s.setPower) power = Math.min(u.max, power + u.step);
      if (streak >= 2) {
        if (stage < top) { stage++; streak = 0; } else goal = true;
      }
    } else if (c === 'amber') {
      reds = 0;
      streak = 0;
      if (same && s.effort === 'hard' && power && !s.setPower) power = Math.max(u.min, power - u.step);
    } else if (c === 'red') {
      reds++;
      lastRedT = e.t;
      streak = 0;
      stage = Math.max(1, stage - 1);
    }
    if (power) powers.push({ t: e.t, power });
  }

  let layoff = false;
  if (lastT !== null && now - lastT > LAYOFF_DAYS * DAY) {
    stage = Math.max(1, stage - 1);
    streak = 0;
    layoff = true;
  }
  return { stage, streak, reds, goal, layoff, lastT, lastRedT, power: u ? power : null, powers: u ? powers : [], unit };
}

// The bike is easy on tendons, so riding on back-to-back days is fine.
// After a red ride: 2 days off the bike.
export function bikeRest(prog, now) {
  if (prog.lastRedT === null || prog.lastRedT !== prog.lastT || daysBetween(prog.lastT, now) >= 2) return null;
  const until = new Date(dayStart(prog.lastT));
  until.setDate(until.getDate() + 2);
  return { kind: 'red', until: until.getTime() };
}

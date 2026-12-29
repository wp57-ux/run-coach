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
// Dec 19: cardio is 15 minutes at most now, so longer stages are trimmed.
const ivl = (n, easy) => rep(n, [H, 1], [E, easy]).slice(0, -1);
export const ELLIPTICAL_STAGES = [
  { n: 1, name: '12 min steady', main: [[S, 12]] },
  { n: 2, name: '4 × (1 hard / 2 easy)', main: ivl(4, 2), milestone: 'Intervals start' },
  { n: 3, name: '5 × (1 hard / 2 easy)', main: ivl(5, 2) },
  { n: 4, name: '6 × (1 hard / 1½ easy)', main: ivl(6, 1.5), milestone: 'Shorter breaks' },
  { n: 5, name: '7 × (1 hard / 1 easy)', main: ivl(7, 1) },
  { n: 6, name: '8 × (1 hard / 1 easy)', main: ivl(8, 1), milestone: 'The goal' },
];

// The StairMaster (Dec 19): for May's 8-hour orienteering, climbing at an easy,
// all-day heart rate. 15 minutes at most: 2 easy, the steady climb, 1 easy.
// It builds from 8 steady minutes so your Achilles get used to it. After the
// goal, fitness shows as more floors at the same heart rate. Calorie rates:
// the Compendium has stair-climbing machines at 9.0 METs in general; an easy,
// talk-in-sentences pace is lower, so 7 for steady and 4 for easy.
export const STAIR_ZONES = {
  easy: { label: 'Easy', pct: 0.6, met: 4, talk: 'Slow, easy steps.' },
  steady: { label: 'Steady', pct: 1, met: 7, talk: 'You can just talk in full sentences.' },
};
export const STAIR_STAGES = [
  { n: 1, name: '8 min steady climb', main: [[S, 8]] },
  { n: 2, name: '10 min steady climb', main: [[S, 10]] },
  { n: 3, name: '12 min steady climb', main: [[S, 12]], milestone: 'The goal' },
];

// Farmer's walks (Dec 29): a dumbbell in each hand, 30 s walking, 30 s rest, on
// lift days B and C. The StairMaster keeps day A, for climbing. First the
// rounds build (6 → 8 → 10), then the weight. "load" is always per hand.
export const CARRY_ON = 30;
export const CARRY_OFF = 30;
export const CARRY_DAYS = ['B', 'C'];
export const CARRY_STAGES = [
  { n: 1, name: '6 × 30 s carry', rounds: 6 },
  { n: 2, name: '8 × 30 s carry', rounds: 8 },
  { n: 3, name: '10 × 30 s carry', rounds: 10, milestone: 'Full session' },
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
    warm: 4, cool: 2, maxMin: 15,
    clips: { warm: 'ewarm', cool: 'ecool', easy: 'eeasy' },
    rpm: '', ease: 'Drop the level and go easy.', easeShort: 'Go easy',
    form: 'Stand tall, hips level, feet flat on the pedals. If your hip goes past 3 out of 10, ease off.',
    goal: 'Two green sessions of 8 hard minutes',
    keepGoing: 'Keep doing stage 6 two or three times a week, with a day in between, and your watts keep climbing.',
    planNote: 'Every session is 15 minutes or less: an easy warm-up, the work, and a 2-minute cool-down. Longer stages are cut to fit. Leave a day between interval sessions. You move up after 2 green sessions in a row, repeat on amber, and drop back one on red. Once you reach the goal, the watts keep going up instead of the time.',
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
  stairs: {
    key: 'stairs', name: 'StairMaster', lc: 'StairMaster', label: 'Stairs', noun: 'climb', nouns: 'climbs', Nouns: 'Climbs', doing: 'Climbing',
    stages: STAIR_STAGES, zones: STAIR_ZONES, shown: ['easy', 'steady'], units: ['level', 'feel'], hr: true,
    warm: 2, cool: 1, maxMin: 15,
    clips: { warm: 'swarm', cool: 'scool', easy: 'eeasy' },
    rpm: '', ease: 'Drop a level and slow down.', easeShort: 'Go easy',
    form: 'Whole foot on each step, not just your toes: easier on your Achilles. Stand tall, hands resting lightly on the rails.',
    goal: 'Two green 12-minute climbs',
    keepGoing: 'Keep climbing 12 minutes in your heart-rate zone. As you get fitter you climb more floors at the same heart rate.',
    planNote: 'Every climb is 15 minutes or less: 2 minutes easy, the steady climb in your heart-rate zone, then 1 minute easy. You move up after 2 green climbs in a row, repeat on amber, and drop back one on red. After the goal, getting fitter shows as more floors at the same heart rate.',
    levelHelp: 'Your heart rate sets the pace: change the level to stay in your zone. The level is only where each climb starts. Levels differ between machines, so try to use the same one.',
    feelHelp: 'No numbers: steady = you can just talk in full sentences.',
    levelNote: 'The level you spent most of the steady part on. Your next climb starts there.',
    notesHint: 'Machine number, Achilles fine…',
    liftOnly: 'Starts with 5 min easy on a cardio machine or a brisk treadmill walk.',
    calNote: 'Optional. Leave it blank and the app estimates. With a heart rate above, Burn comes from that instead: it’s closer.',
    wattsHelp: '', wattsNote: '', wattsEg: '',
    // Day A only, so about 8 days apart: a normal gap isn't a layoff.
    layoff: 16,
  },
  carry: {
    key: 'carry', name: 'Farmer’s walk', lc: 'farmer’s walks', label: 'Farmer’s walk', noun: 'farmer’s walk', nouns: 'farmer’s walks', Nouns: 'Farmer’s walks', doing: 'Carrying',
    stages: CARRY_STAGES, zones: {}, shown: [], units: ['load'], showHr: true,
    warm: 2, cool: 0, maxMin: 15, layoff: 14,
    rpm: '', ease: 'Put the dumbbells down.', easeShort: 'Walk without the weight',
    form: 'Pick them up from a bench or rack, not the floor. Stand tall, short steps, keep breathing. Put them down early if you start to lean or your grip goes.',
    planNote: '30 seconds walking, 30 seconds rest, on lift days B and C. Two green sessions in a row move you up one step: first more rounds, then more weight. Amber repeats, red drops back a step.',
    notesHint: 'Grip went on round 5, left shoulder fine…',
    liftOnly: 'Starts with 5 min easy on a cardio machine or a brisk treadmill walk.',
  },
};
export const machineKey = state => (MACHINES[state.bike?.machine] ? state.bike.machine : 'bike');
export const machineOf = state => MACHINES[machineKey(state)];
// Each machine has its own unit: your gym's bikes show no watts (unit), the
// elliptical does (ellUnit, Nov 5: watts unless you pick otherwise).
// The StairMaster starts each climb from a level (stairUnit) and steers by heart rate.
const UNIT_KEY = { bike: 'unit', elliptical: 'ellUnit', stairs: 'stairUnit' };
const UNIT_DEFAULT = { bike: 'level', elliptical: 'watts', stairs: 'level', carry: 'load' };
export const unitKey = (state, m = machineKey(state)) => UNIT_KEY[m];
export const unitOf = (state, m = machineKey(state)) => (state.bike || {})[unitKey(state, m)] || UNIT_DEFAULT[m];

// Which cardio goes with a lift day. Farmer's walks load your back and
// shoulders, so your usual machine steps in when either is flagged, or when
// you did farmer's walks yesterday. st = liftStatus; sameDay = that day's lift
// is already done today, so its own back score counts too.
export function cardioMachine(state, st, day, sameDay = false, now = Date.now()) {
  const base = machineKey(state);
  if (!state.bike?.carries || !CARRY_DAYS.includes(day)) return { key: base, swap: null };
  const today = sameDay ? st.last : null;
  if (st.reset || (today && (today.back >= 3 || today.tweak?.area === 'back'))) return { key: base, swap: 'back' };
  if (st.shoulders === 'painful') return { key: base, swap: 'shoulders' };
  if (state.sessions.some(s => s.machine === 'carry' && daysBetween(Date.parse(s.at), now) === 1)) return { key: base, swap: 'recent' };
  return { key: 'carry', swap: null };
}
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

// After a lift you're warm: 30 s to get your dumbbells. On its own: 2 min of
// easy walking first. No rest after the last round.
export function carrySegments(n, { afterLift = false } = {}) {
  const { rounds } = bikeStage(n, 'carry');
  const segs = [afterLift ? { type: 'ready', clip: 'fwset', sec: 30, warn: 10 } : { type: 'warmup', clip: 'fwwarm', sec: 120, warn: 10 }];
  for (let i = 1; i <= rounds; i++) {
    segs.push({ type: 'carry', clip: i === rounds ? 'fwlast' : 'fwgo', sec: CARRY_ON, round: i });
    if (i < rounds) segs.push({ type: 'rest', clip: 'fwrest', sec: CARRY_OFF, round: i, warn: 10 });
  }
  return segs;
}

export function bikeSegments(n, m = 'bike', { setup = false, afterLift = false } = {}) {
  if (m === 'carry') return carrySegments(n, { afterLift });
  const { clips, cool, maxMin } = MACHINES[m];
  const warm = afterLift ? AFTER_LIFT_WARM : MACHINES[m].warm;
  const main = [];
  if (setup && !bikeStage(n, m).main.some(([z]) => z === S)) main.push({ type: S, zone: S, clip: S, sec: SETUP_MIN * 60 });
  for (const [zone, min] of bikeStage(n, m).main) main.push({ type: zone, zone, clip: zone === E ? clips.easy : zone, sec: min * 60 });
  if (maxMin) {
    const room = (maxMin - warm - cool) * 60;
    const sum = () => main.reduce((a, s) => a + s.sec, 0);
    while (main.length > 1 && (sum() > room || main.at(-1).type === E)) main.pop();
    if (main.length === 1 && main[0].sec > room) main[0].sec = Math.max(60, room);
  }
  return [
    { type: 'warmup', zone: E, clip: clips.warm, sec: warm * 60 },
    ...main,
    { type: 'cooldown', zone: E, clip: clips.cool, sec: cool * 60 },
  ];
}

// What a session really is once it's been cut to fit: '9 min steady',
// '3 × (1 hard / 2 easy)'. null when nothing was cut.
const fmtMin = v => (v % 1 ? `${Math.floor(v) || ''}½` : `${v}`);
export function trimmedName(n, m, segs) {
  if (m === 'carry') return null;
  const want = bikeStage(n, m).main.reduce((a, [, min]) => a + min * 60, 0);
  const main = segs.filter(s => s.type !== 'warmup' && s.type !== 'cooldown');
  if (main.reduce((a, s) => a + s.sec, 0) >= want) return null;
  const hard = main.filter(s => s.type === H);
  if (!hard.length) return `${Math.round(main.reduce((a, s) => a + s.sec, 0) / 60)} min ${MACHINES[m].stages === STAIR_STAGES ? 'steady climb' : 'steady'}`;
  const gap = main.find(s => s.type === E);
  return `${hard.length} × (1 hard${gap ? ` / ${fmtMin(gap.sec / 60)} easy` : ''})`;
}

// Heart rate (Dec 19). Max from age, Tanaka et al. 2001: 208 − 0.7 × age.
// The steady zone is 65–77% of it, where you can just talk in full sentences:
// all-day pace for a long orienteering event. Your talk test after each climb
// moves it in 5-beat steps (shift).
export function hrZone(hr) {
  if (!(hr?.age >= 15 && hr.age <= 90)) return null;
  const max = Math.round(208 - 0.7 * hr.age);
  const r5 = v => Math.round(v / 5) * 5;
  const shift = hr.shift || 0;
  return { max, low: r5(max * 0.65) + shift, high: r5(max * 0.77) + shift };
}
export const HR_SHIFT_MAX = 15;

// Climbing fitness: floors per 1,000 heartbeats. It goes up when you climb
// more at the same heart rate, or the same at a lower one.
export const floorsPerBeats = s => (s.floors > 0 && s.hr?.avg > 0 && s.totalSec > 0 ? Math.round(s.floors / (s.hr.avg * s.totalSec / 60) * 10000) / 10 : null);

// Calories from heart rate (Dec 19): Keytel et al. 2005, the men's equation
// without VO2max, kJ/min = −55.0969 + 0.6309 × HR + 0.1988 × kg + 0.2017 × age.
// Closer than effort rates when an armband gives your real heart rate, but
// still roughly ±20% for any one person. It doesn't hold below 80 bpm.
export function hrKcal(avgHr, sec, weight, units, age) {
  const kg = kgOf(Number(weight) || 0, units);
  if (!(avgHr >= 80 && avgHr <= 220) || !(kg > 0) || !(age >= 15 && age <= 90) || !(sec > 0)) return null;
  const perMin = (-55.0969 + 0.6309 * avgHr + 0.1988 * kg + 0.2017 * age) / 4.184;
  return Math.round(perMin * sec / 60);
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

export const isWork = type => type === S || type === ST || type === H || type === 'carry';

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

// Farmer's walks. While carrying: the 2024 Adult Compendium's rates for walking
// with 25–49, 50–74, 75–99 and 100+ lb in all (codes 11820–11850). Rests and
// the warm-up are estimates. Not from heart rate: squeezing something heavy
// pushes your heart rate up without burning more, so that would read high.
const REST_MET = 2.5, WARM_WALK_MET = 3;
export function carryMet(load, units) {
  const total = 2 * (Number(load) || 0) * (units === 'imperial' ? 1 : 1 / 0.45359237);
  return total >= 100 ? 7.3 : total >= 75 ? 7 : total >= 50 ? 5.5 : 4;
}
export function carryKcal(secByType, load, weight, units) {
  const kg = kgOf(Number(weight) || 0, units);
  const met = { carry: carryMet(load, units), warmup: WARM_WALK_MET, rest: REST_MET, ready: REST_MET };
  const metMin = Object.entries(secByType).reduce((a, [t, sec]) => a + (met[t] || 0) * sec / 60, 0);
  return Math.round(metMin * kg * 3.5 * 5 / 1000);
}

export const planSecByType = segs => segs.reduce((a, s) => ({ ...a, [s.type]: (a[s.type] || 0) + s.sec }), {});

// Replays every ride (and any change you made by hand) in order, so deleting
// a ride always leaves the stage and power consistent.
export function bikeProgression(state, now = Date.now(), m = machineKey(state)) {
  if (m === 'carry') return carryProgression(state, now);
  const b = state.bike;
  const layoffMs = (MACHINES[m].layoff || LAYOFF_DAYS) * DAY;
  const top = MACHINES[m].stages.length;
  const onThis = x => (x.machine || 'bike') === m;
  const unit = unitOf(state, m);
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
    if (lastT !== null && e.t - lastT > layoffMs) { stage = Math.max(1, stage - 1); streak = 0; }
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
  if (lastT !== null && now - lastT > layoffMs) {
    stage = Math.max(1, stage - 1);
    streak = 0;
    layoff = true;
  }
  return { stage, streak, reds, goal, layoff, lastT, lastRedT, power: u ? power : null, powers: u ? powers : [], unit };
}

// Farmer's walk weights, per hand, as shares of your body weight in all:
// start at 40%, 50% once 8 rounds are solid, and 75% as the goal. Rounded down
// to what's on a dumbbell rack.
const LB = 0.45359237;
export const carryStep = units => (units === 'imperial' ? 5 : 2.5);
export const CARRY_MIN = { imperial: 5, metric: 2.5 };
export const CARRY_MAX = { imperial: 200, metric: 90 };
export function carryLoads(weight, units) {
  const step = carryStep(units);
  const bw = Number(weight) > 0 ? Number(weight) : units === 'imperial' ? 160 : 72.5;
  const share = pct => Math.max(step, Math.floor(bw * pct / 2 / step + 1e-9) * step);
  return { step, start: share(0.4), half: share(0.5), goal: share(0.75) };
}

// One step up: rounds first, then weight. null = already at the goal.
export function carryUp({ stage, load }, L) {
  if (stage === 1) return { stage: 2, load };
  if (stage === 2) return load < L.half ? { stage, load: Math.min(L.half, load + 2 * L.step) } : { stage: 3, load };
  return load < L.goal ? { stage, load: load + L.step } : null;
}
export function carryDown({ stage, load }, L) {
  if (stage === 3) return load > L.half ? { stage, load: load - L.step } : { stage: 2, load };
  if (stage === 2) return load > L.start ? { stage, load: Math.max(L.start, load - 2 * L.step) } : { stage: 1, load };
  return { stage: 1, load: Math.max(L.step, load - L.step) };
}
// Every step from the first session to the goal.
export function carryPlan(L) {
  const out = [{ stage: 1, load: L.start }];
  while (out.length < 40) { const n = carryUp(out.at(-1), L); if (!n) break; out.push(n); }
  return out;
}

// Where you are on that list, from 0.
export function carryAt({ stage, load }, plan) {
  let i = 0;
  plan.forEach((s, k) => { if (s.stage <= stage && s.load <= load) i = k; });
  return i;
}

// Replays every farmer's walk, like bikeProgression. The shares come from your
// body weight at the first one, so losing weight never lowers your targets.
// The weight you really used is what the next step builds on.
export function carryProgression(state, now = Date.now()) {
  const units = state.profile.units;
  const step = carryStep(units);
  const conv = (v, from) => (from === units ? v : from === 'imperial' ? v * LB : v / LB);
  const loadOf = (v, from) => Math.max(step, from === units ? v : Math.round(conv(v, from) / step) * step);
  const mine = state.sessions.filter(s => s.machine === 'carry');
  const events = [
    ...(state.bike.overrides || []).filter(o => o.machine === 'carry').map(o => ({ t: Date.parse(o.at), o })),
    ...mine.map(s => ({ t: Date.parse(s.at), s })),
  ].sort((x, y) => x.t - y.t);
  const first = events.find(e => e.s)?.s;
  const L = carryLoads(first?.weight ? conv(first.weight, first.units) : state.profile.weight, units);
  const layoffMs = MACHINES.carry.layoff * DAY;

  let at = { stage: 1, load: L.start };
  let streak = 0, reds = 0, goal = false;
  let lastT = null, lastRedT = null, lastLoad = null;
  const loads = [];

  for (const e of events) {
    if (e.o) {
      if (e.o.stage) at = { ...at, stage: e.o.stage };
      if (e.o.load) at = { ...at, load: loadOf(e.o.load, e.o.units || units) };
      streak = 0; goal = false;
      continue;
    }
    const s = e.s;
    if (lastT !== null && e.t - lastT > layoffMs) { at = carryDown(at, L); streak = 0; }
    lastT = e.t;
    const used = s.load ? loadOf(s.load, s.units) : at.load;
    lastLoad = used;
    loads.push({ t: e.t, load: used, rounds: s.rounds });
    const c = finalColor(s);
    if (c === 'green') {
      reds = 0;
      streak++;
      at = { ...at, load: used };
      if (streak >= 2) {
        const up = carryUp(at, L);
        if (up) { at = up; streak = 0; } else goal = true;
      }
    } else if (c === 'amber') {
      reds = 0; streak = 0;
      at = { ...at, load: Math.min(at.load, used) };
    } else if (c === 'red') {
      reds++; lastRedT = e.t; streak = 0;
      at = carryDown({ ...at, load: Math.min(at.load, used) }, L);
    }
  }

  let layoff = false;
  if (lastT !== null && now - lastT > layoffMs) { at = carryDown(at, L); streak = 0; layoff = true; }
  return { ...at, streak, reds, goal, layoff, lastT, lastRedT, lastLoad, loads, L, up: carryUp(at, L), power: null, powers: [], unit: 'load' };
}

// The bike is easy on tendons, so riding on back-to-back days is fine.
// After a red ride: 2 days off the bike.
export function bikeRest(prog, now) {
  if (prog.lastRedT === null || prog.lastRedT !== prog.lastT || daysBetween(prog.lastT, now) >= 2) return null;
  const until = new Date(dayStart(prog.lastT));
  until.setDate(until.getDate() + 2);
  return { kind: 'red', until: until.getTime() };
}

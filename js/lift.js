// Rules for the strength side: which day is next, what weight to use,
// back and shoulder traffic lights, and the primer and stretch routines.
import { EX, DAYS, GEAR, PHASE2, PRIMER, STRETCH } from './lift-data.js';
import { DAY, daysBetween } from './plan.js';
import { kgOf } from './calories.js';

export const ORDER = ['A', 'B', 'C'];
export const nextDay = d => ORDER[(ORDER.indexOf(d) + 1) % ORDER.length];
const PLANK_EVERY_DAYS = 28;
const PHASE2_DAYS = 42;
const LIFT_MET = 3.5;

const byTime = (a, b) => Date.parse(a.at) - Date.parse(b.at);

// ---- traffic lights ---------------------------------------------------------

export function liftPrelim(s) {
  if (s.back >= 5 || s.catch || s.radiating || (s.tweak?.area === 'back' && s.tweak.pain >= 5)) return 'red';
  if (s.back >= 3 || (s.tweak?.area === 'back')) return 'amber';
  return 'green';
}

export function liftFinal(s) {
  if (s.prelim === 'red') return 'red';
  if (!s.morning) return 'pending';
  if (s.morning === 'clearly') return 'red';
  if (s.morning === 'slightly') return 'amber';
  return s.prelim;
}

export const liftNeedsMorning = s => s.prelim !== 'red' && !s.morning;

// ---- where you are ----------------------------------------------------------

export function weakSide(state) {
  const t = state.planks.at(-1);
  if (!t) return 'left';                       // from your description, until the first test
  const gap = Math.abs(t.left - t.right) / Math.max(t.left, t.right, 1);
  if (gap <= 0.05) return null;
  return t.left < t.right ? 'left' : 'right';
}

export function plankGap(t) {
  if (!t) return null;
  return Math.round(Math.abs(t.left - t.right) / Math.max(t.left, t.right, 1) * 100);
}

export function liftStatus(state, now = Date.now()) {
  const lifts = [...state.lifts].sort(byTime);
  const last = lifts.at(-1) || null;
  const colors = lifts.map(liftFinal);
  const backColor = last ? colors.at(-1) : null;

  let reds = 0;
  for (let i = colors.length - 1; i >= 0 && colors[i] === 'red'; i--) reds++;
  let painful = 0;
  for (let i = lifts.length - 1; i >= 0 && lifts[i].shoulders === 'painful'; i--) painful++;

  const day = state.lift.next && ORDER.includes(state.lift.next) ? state.lift.next : last ? nextDay(last.day) : 'A';
  const lastPlank = state.planks.at(-1);
  const plankDue = !!state.lift.plankDue || !lastPlank || now - Date.parse(lastPlank.at) >= PLANK_EVERY_DAYS * DAY;
  const firstT = lifts.length ? Date.parse(lifts[0].at) : null;
  const early = firstT === null || now - firstT < 14 * DAY;

  const since = now - PHASE2_DAYS * DAY;
  const phase2Ready = state.lift.phase2 === null && firstT !== null && now - firstT >= PHASE2_DAYS * DAY
    && !lifts.some((s, i) => Date.parse(s.at) >= since && colors[i] === 'red');

  return {
    day,
    last,
    lastT: last ? Date.parse(last.at) : null,
    backColor,
    reset: backColor === 'red',
    amber: backColor === 'amber',
    shoulders: last?.shoulders || 'fine',
    reds,
    painful,
    plankDue,
    weak: weakSide(state),
    early,
    phase2: state.lift.phase2 === true,
    phase2Ready,
    liftedToday: !!last && daysBetween(Date.parse(last.at), now) === 0,
    count: lifts.length,
  };
}

// ---- building a session -----------------------------------------------------

// Template id → what you'll actually do today, after phase 2, your swaps and
// any back or shoulder rules.
export function resolveItem(state, orig, st) {
  let id = orig;
  const sw = state.lift.swaps[id];
  if (sw && EX[sw]) id = sw;
  if (st.reset && EX[id].back === 'load') id = EX[id].safe ?? null;
  if (id && st.shoulders === 'painful' && EX[id].press && EX[id].shSafe !== id) id = EX[id].shSafe ?? null;
  return id;
}

// Leg work, left out for a while after a red run with leg pain.
export const LEG = new Set(['legpress', 'calfpress', 'hipthrust', 'legcurl', 'splitsquat', 'hipabd', 'seatedcalf', 'legext',
  'slcalf', 'slcalfbent', 'glutebridge', 'lyingcurl', 'sidelyingraise', 'rdl', 'bss']);

export const REST_CHOICES = [45, 60, 90, 120];
export const mainRest = state => (REST_CHOICES.includes(state.lift.rest) ? state.lift.rest : 90);
// Nov 10: 45 s left you out of breath on the leg press and rows. Big lifts
// (bigRest in lift-data.js) get at least 90 s: in a 2024 meta-analysis
// (Singer et al.) resting over 60 s gave a little more muscle, with no extra
// gain past about 90 s.
export const BIG_REST = 90;
export const restFor = (state, ex, sets) => (EX[ex]?.bigRest ? Math.max(BIG_REST, mainRest(state)) : sets >= 3 ? mainRest(state) : Math.min(60, mainRest(state)));

// Nov 10, your call: no calf exercises with weights. A phase 2 swap that
// replaces one (back extension for the calf raise) still comes in.
export const CALVES = new Set(['calfpress', 'seatedcalf', 'slcalf', 'slcalfbent']);

// One block per exercise, done as straight sets. A trimmed day (long ride or
// run first) drops the optional extras and does 2 sets instead of 3. 2-set
// exercises rest 60 s, or less if your main rest is shorter.
export function buildLift(state, st, { day = st.day, trim = false, noLegs = false } = {}) {
  const p2 = st.phase2 ? PHASE2[day] || {} : {};
  const blocks = [];
  for (const t of DAYS[day].list) {
    if (trim && t.optional) continue;
    // Going easy on a sore outer hip: no leg push-out for now (Settings).
    if (state.lift.hipCare && t.ex === 'hipabd') continue;
    const orig = p2[t.ex] || t.ex;
    const ex = resolveItem(state, orig, st);
    if (!ex || CALVES.has(ex) || (noLegs && LEG.has(ex)) || blocks.some(b => b.items[0].ex === ex)) continue;
    const sets = trim ? Math.min(t.sets, 2) : t.sets;
    // "Stay on the machine" only holds if the exercise before is still the one it follows.
    const prev = DAYS[day].list[DAYS[day].list.indexOf(t) - 1];
    const same = t.same && orig === t.ex && ex === t.ex && blocks.at(-1)?.items[0].ex === prev?.ex ? t.same : null;
    blocks.push({ key: blocks.length + 1, items: [{ orig, ex }], sets, rest: restFor(state, ex, sets), optional: !!t.optional, same });
  }
  return { day, blocks };
}

// About 45 s a set (twice that when each side goes in turn), the rests in
// between, and a minute and a half to move to the next machine (half a minute
// when you stay on the same one).
export function liftMinutes(plan, { optional = false } = {}) {
  let min = 0;
  for (const b of plan.blocks) {
    if (b.optional && !optional) continue;
    const n = b.sets * b.items.length;
    const perSet = EX[b.items[0].ex]?.perSide ? 1.5 : 0.75;
    min += n * perSet + (n - 1) * b.rest / 60 + (b.same ? 0.5 : 1.5);
  }
  return Math.round(min);
}

// ---- weights ----------------------------------------------------------------

export const incOf = (ex, units) => (EX[ex].kind === 'level' ? 1 : units === 'imperial' ? EX[ex].incLb ?? 5 : 2.5);
const roundTo = (v, inc) => Math.max(0, Math.round(v / inc) * inc);

// Every weight you can load for this exercise, or null when plain steps will do.
const LOADS = {};
export function loadsOf(ex, units) {
  const key = EX[ex].gear, g = units === 'imperial' ? GEAR[key] : null;
  if (!g?.step) return null;
  if (!LOADS[key]) {
    const pins = [];
    for (let w = g.from; w <= g.to; w += g.step) pins.push(w);
    LOADS[key] = [...new Set(g.add ? pins.flatMap(w => [w, w + g.add]) : pins)].sort((a, b) => a - b);
  }
  return LOADS[key];
}

// The next weight up (d = 1) or down (d = -1) that exists.
export function stepLoad(ex, w, d, units) {
  const all = loadsOf(ex, units);
  if (!all) return roundTo(w + incOf(ex, units) * d, incOf(ex, units));
  return (d > 0 ? all.find(x => x > w) : all.findLast(x => x < w)) ?? w;
}

// The closest weight that exists (the lighter one on a tie).
export function nearLoad(ex, v, units) {
  const all = loadsOf(ex, units);
  return all ? all.reduce((a, x) => (Math.abs(x - v) < Math.abs(a - v) ? x : a)) : roundTo(v, incOf(ex, units));
}

// 47.5 on the cable = pin at 42.5 plus the 5 lb add-on. Null when the pin alone does it.
export function loadParts(ex, w, units) {
  const g = units === 'imperial' ? GEAR[EX[ex].gear] : null;
  if (!g?.step || !g.add || !Number.isFinite(w)) return null;
  const onPin = v => v >= g.from && v <= g.to && Number.isInteger((v - g.from) / g.step);
  return !onPin(w) && onPin(w - g.add) ? { pin: w - g.add, add: g.add } : null;
}

export function history(state, ex) {
  return [...state.lifts].sort(byTime)
    .map(s => ({ at: s.at, color: liftFinal(s), sets: (s.sets || []).filter(x => x.ex === ex) }))
    .filter(h => h.sets.length);
}

// Estimated one-rep max (Epley): weight × (1 + reps / 30).
export const e1rm = s => s.w * (1 + s.reps / 30);

// When the last set fell far below the best one (going all-out on set 1, or
// old supersets), the last weight undersells you. Restart from the best set,
// at a weight you could lift for the top of the range with about 3 reps left.
const DROP_OFF = 0.85;
function fromBest(sets, hi, near) {
  const best = sets.reduce((a, s) => (e1rm(s) > e1rm(a) ? s : a));
  const last = sets.at(-1);
  if (!(e1rm(last) < e1rm(best) * DROP_OFF)) return null;
  const w = near(e1rm(best) / (1 + (hi + 3) / 30));
  return w > last.w ? Math.min(w, best.w) : null;
}

// With your reps left on every set, the estimate counts what you could have
// done: weight × (1 + (reps + reps left) / 30).
const e1rmLeft = s => s.w * (1 + (s.reps + s.rir) / 30);
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;

// Some jumps are big (the EZ bars go up by 10 lb). Before a jump, every set
// should show you'd get within 2 reps of the range at the new weight, with 1
// left. Until then, add reps at the weight you have.
const needAt = (W, lo) => W * (1 + (lo - 1) / 30);
const readyFor = (sets, W, lo) => sets.every(s => e1rmLeft(s) >= needAt(W, lo));
const repGoal = (w, W, lo) => Math.ceil(30 * (needAt(W, lo) / w - 1) - 1);
// A drop this big (50 to 40 lb) is too much for one tired set.
const BIG_DROP = 0.15;

export function target(state, ex, st) {
  const e = EX[ex];
  const [lo, hi] = e.reps;
  const h = history(state, ex);
  if (!h.length) return { setup: e.kind !== 'reps', w: null, reps: hi, last: null, change: 'new' };
  const last = h.at(-1).sets;
  const w = last.at(-1).w, units = state.profile.units;
  const listed = !!loadsOf(ex, units);
  const near = v => nearLoad(ex, v, units);
  const base = { setup: false, last, lastAt: h.at(-1).at, reps: hi, w: listed ? near(w) : w, change: 'same' };
  if (e.kind === 'reps') return base;
  if (e.kind === 'carry') return base;
  const dir = e.dir || 1;
  const up = stepLoad(ex, w, dir, units), down = stepLoad(ex, w, -dir, units);
  const allTop = last.every(s => s.reps >= hi);
  const anyLow = last.some(s => s.reps < lo);
  // Green: anything can go up. Amber: everything except lifts that load your back.
  const backOk = st.backColor === 'green' || (st.backColor === 'amber' && e.back !== 'load');
  const shoulderOk = !e.press || st.shoulders === 'fine';
  if (last.every(s => s.rir != null)) {
    const canAdd = backOk && shoulderOk;
    const weights = last.map(s => s.w);
    // You moved the weight around: pick one that should hold for every set,
    // mid-range with about 2 reps left, and no heavier than you've just lifted.
    if (e.kind !== 'level' && dir === 1 && new Set(weights).size > 1) {
      // If you finished on the heaviest one, in range with a rep to spare, it's yours for every set.
      const top = Math.max(...weights);
      const owned = w === top && last.every(s => s.w < top || (s.reps >= lo && s.rir >= 1));
      const pick = near(owned ? top : Math.min(mean(last.map(e1rmLeft)) / (1 + (Math.ceil((lo + hi) / 2) + 2) / 30), top));
      return canAdd || pick <= w ? { ...base, w: pick, change: 'mixed' } : { ...base, change: 'held' };
    }
    const fewestLeft = Math.min(...last.map(s => s.rir));
    const tooEasy = last.every(s => s.rir >= 4);
    if ((allTop && fewestLeft >= 1) || tooEasy) {
      if (!canAdd) return { ...base, change: 'held' };
      if (listed && !readyFor(last, up, lo)) return { ...base, change: 'reps', goal: repGoal(w, up, lo), nextW: up };
      return { ...base, w: up, change: 'up', easy: tooEasy };
    }
    // One tired set isn't a reason for a big drop: only if the first set fell short too.
    if (listed && (w - down) / w > BIG_DROP && last[0].reps >= lo) return base;
    return anyLow && fewestLeft === 0 ? { ...base, w: down, change: 'down' } : base;
  }
  // Plain weight stacks and dumbbells only: not bar notches or assisted machines.
  const best = e.kind !== 'level' && dir === 1 && backOk && shoulderOk ? fromBest(last, hi, near) : null;
  if (best) return { ...base, w: best, reps: hi, change: 'best' };
  if (allTop && backOk && shoulderOk) return { ...base, w: up, change: 'up' };
  if (allTop) return { ...base, change: 'held' };
  if (anyLow) return { ...base, w: down, change: 'down' };
  return base;
}

// Setup sessions: adjust the next set from "how many more could you have done".
export function setupNext(ex, w, rir, units) {
  const e = EX[ex];
  const harder = e.dir || 1;
  const step = d => {
    if (e.kind === 'level') return Math.max(0, w + d);
    const pct = nearLoad(ex, w * (1 + 0.1 * d), units);
    const one = stepLoad(ex, w, d, units);
    return d > 0 ? Math.max(pct, one) : Math.min(pct, one);
  };
  if (rir >= 4) return step(harder);
  if (rir <= 1) return step(-harder);
  return w;
}

// Within a session: what to try on the next set, from the reps and reps left
// on the one you just did. The aim is to stay in the rep range with 1–3 left.
// Adjusting by reps left matches fixed plans for strength (Hickmott et al. 2022).
export function nextSet(ex, set, st, units) {
  const e = EX[ex];
  if (e.kind === 'carry' || e.kind === 'reps' || set.rir == null || set.w == null) return null;
  const [lo, hi] = e.reps;
  const dir = e.dir || 1, listed = !!loadsOf(ex, units);
  const step = d => (e.kind === 'level' ? Math.max(0, set.w + d * dir) : stepLoad(ex, set.w, d * dir, units));
  const backOk = st.backColor === 'green' || (st.backColor === 'amber' && e.back !== 'load');
  const shoulderOk = !e.press || st.shoulders === 'fine';
  if (set.rir >= 4 || (set.reps >= hi && set.rir >= 2)) {
    if (!backOk || !shoulderOk) return { w: set.w, why: 'held' };
    if (listed && !readyFor([set], step(1), lo)) return { w: set.w, why: 'reps', nextW: step(1) };
    return { w: step(1), why: set.rir >= 4 ? 'left4' : 'top' };
  }
  if (listed && set.rir === 0 && set.reps >= lo && (set.w - step(-1)) / set.w > BIG_DROP) return { w: set.w, why: 'stay' };
  if (set.rir === 0) return { w: step(-1), why: set.reps < lo ? 'low' : 'empty' };
  return { w: set.w, why: 'same' };
}

// ---- weak spots -------------------------------------------------------------

// Pulling vs pushing on matching machines. A rule of thumb from shoulder
// rehab is to keep pulling at least as strong as pushing. It isn't a tested
// cut-off, and machines differ, so watch your own trend.
export const PAIRS = [
  { push: ['chestpress'], pull: ['csrow', 'cablerow'] },
  { push: ['shoulderpress'], pull: ['pulldown'] },
];
const RECENT_DAYS = 28;
const plainWeight = id => EX[id] && !EX[id].kind && (EX[id].dir || 1) === 1;

// Your best estimated max for any of these exercises over the last 4 weeks
// (or from your latest session, if that's older).
export function bestE1(state, ids, now = Date.now()) {
  let best = null;
  for (const id of ids.filter(plainWeight)) {
    const h = history(state, id);
    if (!h.length) continue;
    const recent = h.filter(x => now - Date.parse(x.at) <= RECENT_DAYS * DAY);
    for (const x of recent.length ? recent : [h.at(-1)]) {
      for (const s of x.sets) {
        if (s.w > 0 && s.reps > 0 && (!best || e1rm(s) > best.e1)) best = { ex: id, e1: e1rm(s), set: s };
      }
    }
  }
  return best;
}

// Per exercise: the heaviest weight you lifted within the rep range, each session.
// up = a new best; down = the last two sessions both 10% under your best before
// them (a rough day happens; two in a row is a pattern); flat = holding.
export function trendOf(state, id) {
  if (!plainWeight(id)) return null;
  const lo = EX[id].reps[0];
  const tops = history(state, id).map(x => Math.max(0, ...x.sets.filter(s => s.reps >= lo).map(s => s.w)));
  if (tops.length < 2) return null;
  const last = tops.at(-1);
  if (last > Math.max(...tops.slice(0, -1))) return 'up';
  if (tops.length >= 3) {
    const before = Math.max(...tops.slice(0, -2));
    if (tops.at(-1) < before * 0.9 && tops.at(-2) < before * 0.9) return 'down';
  }
  return 'flat';
}

export function weakSpots(state, now = Date.now()) {
  const pairs = PAIRS.map(p => {
    const push = bestE1(state, p.push, now), pull = bestE1(state, p.pull, now);
    return push && pull ? { push, pull, ratio: pull.e1 / push.e1 } : null;
  }).filter(Boolean);
  const pk = state.planks.at(-1);
  const plank = pk ? { gap: plankGap(pk), weak: weakSide(state) } : null;
  const ids = [...new Set(state.lifts.flatMap(s => (s.sets || []).map(x => x.ex)))];
  const trends = {};
  for (const id of ids) {
    const t = trendOf(state, id);
    if (t) trends[id] = t;
  }
  return { pairs, plank, trends };
}

// ---- sets sent as a link or code ---------------------------------------------

// #add=<base64url of {"d":"A","s":[["chestpress",120,12,2],...]}> where each set
// is exercise, weight, reps, reps left. Returns null unless every set checks out.
export function parseAddCode(text) {
  const m = /#add=([\w-]+)/.exec(text || '');
  if (!m) return null;
  try {
    const { d, s } = JSON.parse(atob(m[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (!ORDER.includes(d) || !Array.isArray(s) || !s.length || s.length > 30) return null;
    const sets = s.map(([ex, w, reps, rir]) => ({ ex, orig: ex, w, reps, rir, added: true }));
    const ok = x => Object.hasOwn(EX, x.ex) && !['reps', 'carry'].includes(EX[x.ex].kind)
      && Number.isFinite(x.w) && x.w >= 0 && x.w <= 2000
      && Number.isInteger(x.reps) && x.reps >= 1 && x.reps <= 100
      && Number.isInteger(x.rir) && x.rir >= 0 && x.rir <= 4;
    if (!sets.every(ok)) return null;
    const n = {};
    for (const x of sets) x.r = (n[x.ex] = (n[x.ex] ?? -1) + 1);
    return { day: d, sets };
  } catch {
    return null;
  }
}

// Sets replace any sets of the same exercise in that lift, so adding twice can't double up.
export function mergeSets(lift, sets) {
  const ids = new Set(sets.map(x => x.ex));
  lift.sets = [...(lift.sets || []).filter(x => !ids.has(x.ex)), ...sets];
}

// The exercises planned for a day, for the "add a missed exercise" list.
export const DAY_LIST = day => DAYS[day]?.list || [];

export function liftKcal(sec, weight, units) {
  return Math.round(LIFT_MET * kgOf(Number(weight) || 0, units) * (Math.min(sec, 5400) / 3600));
}

// ---- guided routines (primer and stretches) --------------------------------

// Steps: ready (get into position), hold, relax, rest, stretch, manual, test.
const ready = (ex, side, sec = 6, voice = 'next') => ({ kind: 'ready', ex, side, sec, voice });

function holds(out, ex, n, side, setLabel) {
  for (let i = 1; i <= n; i++) {
    out.push({ kind: 'hold', ex, side, sec: 10, voice: 'hold', label: `${setLabel} · hold ${i} of ${n}` });
    if (i < n) out.push({ kind: 'relax', ex, side, sec: 3, voice: 'relax' });
  }
}

// short = a shorter primer for days that would run past your time limit:
// 2 holds, then 1, instead of 3-2-1.
export function primerSteps({ weak, test, warm, short = false }) {
  const s = [];
  const sets = short ? [2, 1] : [3, 2, 1];
  const sideName = { left: 'Left', right: 'Right' };

  if (warm) s.push({ kind: 'warm', ex: 'warm', sec: 300, voice: 'next', beep: true, label: 'Cardio machine or brisk treadmill walk' });
  s.push(ready('plank', null));
  sets.forEach((n, k) => {
    if (k) s.push({ kind: 'rest', ex: 'plank', sec: 8, label: 'Short rest, knees down' });
    holds(s, 'plank', n, null, `Set ${k + 1}`);
  });

  if (test) {
    s.push(ready('sideplank', 'left', 10));
    s.push({ kind: 'test', ex: 'sideplank', side: 'left', cap: 90 });
    s.push({ kind: 'rest', ex: 'sideplank', sec: 30, label: 'Rest, then the right side' });
    s.push(ready('sideplank', 'right', 6, 'switch'));
    s.push({ kind: 'test', ex: 'sideplank', side: 'right', cap: 90 });
  } else {
    s.push(ready('sideplank', 'left'));
    sets.forEach((n, k) => {
      if (k) s.push({ kind: 'rest', ex: 'sideplank', side: 'left', sec: 8, label: 'Next set, left side' });
      holds(s, 'sideplank', n, 'left', `${sideName.left} · set ${k + 1}`);
      s.push(ready('sideplank', 'right', 5, 'switch'));
      holds(s, 'sideplank', n, 'right', `${sideName.right} · set ${k + 1}`);
    });
    if (weak) {
      s.push(ready('sideplank', weak, 5, 'switch'));
      // Nov 30: 3 holds (was 2) until the sides are within 5%.
      holds(s, 'sideplank', 3, weak, `Extra set · ${sideName[weak].toLowerCase()} side`);
    }
  }

  s.push(ready('birddog', null));
  sets.forEach((n, k) => {
    if (k) s.push({ kind: 'rest', ex: 'birddog', sec: 8, label: 'Short rest' });
    for (let i = 1; i <= n; i++) {
      if (i > 1) s.push({ kind: 'relax', ex: 'birddog', sec: 3, voice: 'switch', label: 'Back to the left arm' });
      s.push({ kind: 'hold', ex: 'birddog', side: 'left', sec: 10, voice: 'hold', label: `Set ${k + 1} · left arm, right leg` });
      s.push({ kind: 'relax', ex: 'birddog', sec: 3, voice: 'switch', label: 'Switch to the right arm' });
      s.push({ kind: 'hold', ex: 'birddog', side: 'right', sec: 10, voice: 'hold', label: `Set ${k + 1} · right arm, left leg` });
    }
  });

  s.push(ready('extrot', null, 4));
  s.push({ kind: 'manual', ex: 'extrot', label: '15 slow reps each arm' });
  return s.map(x => ({ ...x, lib: 'primer' }));
}

// Every stretch gets time to get into position, and to switch sides.
const GET_IN = 6, SWITCH = 5, BEND = 3;
const hold = (ex, side, sec, label) => ({ kind: 'stretch', ex, side, sec, voice: 'hold', beep: true, label });

function stretch(out, ex, sec, extra) {
  out.push({ kind: 'ready', ex, side: 'left', sec: GET_IN, voice: 'next', label: 'Get into position, left side' });
  out.push(hold(ex, 'left', sec, 'Left side'));
  out.push({ kind: 'ready', ex, side: 'right', sec: SWITCH, voice: 'switch', label: 'Switch to the right side' });
  out.push(hold(ex, 'right', sec, 'Right side'));
  if (extra) {
    out.push({ kind: 'ready', ex, side: extra.side, sec: SWITCH, voice: 'switch', label: `Back to the ${extra.side} side` });
    out.push(hold(ex, extra.side, extra.sec, `A little extra on the ${extra.side} side`));
  }
}

// Both calf stretches on one leg (straight knee, then bend it), then the other leg.
function calves(out, sec) {
  for (const side of ['left', 'right']) {
    out.push({ kind: 'ready', ex: 'calfwall', side, sec: side === 'left' ? GET_IN : SWITCH, voice: side === 'left' ? 'next' : 'switch', label: `Get into position, ${side} leg back` });
    out.push(hold('calfwall', side, sec, `${side === 'left' ? 'Left' : 'Right'} calf, knee straight`));
    out.push({ kind: 'ready', ex: 'soleuswall', side, sec: BEND, voice: null, label: 'Now bend that back knee' });
    out.push(hold('soleuswall', side, sec, `${side === 'left' ? 'Left' : 'Right'} calf, knee bent`));
  }
}

// hip = going easy on a sore outer hip, which leaves out the glute stretch.
export function runStretchSteps({ hip = false } = {}) {
  const s = [];
  calves(s, 30);
  stretch(s, 'hipflexor', 30);
  if (!hip) stretch(s, 'figure4', 30);
  return s.map(x => ({ ...x, lib: 'stretch' }));
}

export function dayStretchSteps(day, tight, { hip = false } = {}) {
  const s = [];
  calves(s, 20);
  stretch(s, 'hipflexor', 30);
  if (!hip) stretch(s, 'figure4', 30);
  stretch(s, 'sidereach', 30, { side: tight || 'left', sec: 15 });
  stretch(s, DAYS[day].stretch, 30);
  return s.map(x => ({ ...x, lib: 'stretch' }));
}

export const stepInfo = st => (st.lib === 'primer' ? PRIMER : STRETCH)[st.ex];

export const stepsSeconds = steps => steps.reduce((a, s) => a + (s.sec || (s.kind === 'test' ? 50 : s.kind === 'manual' ? 60 : 0)), 0);

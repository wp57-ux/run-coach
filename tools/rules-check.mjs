// Checks the lifting and cardio rules without a browser:
//   node tools/rules-check.mjs
// Generic numbers only (the repo is public).
import { pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const imp = f => import(pathToFileURL(resolve(root, f)));
const L = await imp('js/lift.js');
const LD = await imp('js/lift-data.js');
const B = await imp('js/bike.js');
const { FIGURES } = await imp('js/drawings.js');
const { DEFAULTS } = await imp('js/store.js');

let fails = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) fails++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`);
};
const DAY = 864e5;
const now = Date.parse('2026-12-01T18:00:00Z');
const iso = t => new Date(t).toISOString();
const fresh = (extra = {}) => {
  const s = JSON.parse(JSON.stringify(DEFAULTS));
  s.lift.hipCare = false;
  Object.assign(s.lift, extra);
  return s;
};
const exs = plan => plan.blocks.map(b => b.items[0].ex);
const plan = (s, day, st = {}) => L.buildLift(s, { ...L.liftStatus(s, now), ...st, day }, { day });

// ---- the days (Nov 30: legs, then back, then chest) ----
let s = fresh();
eq('day A: legs first', exs(plan(s, 'A')), ['legpress', 'csrow', 'chestpress', 'backext', 'latraise']);
eq('day A rests: rows and leg press 90', plan(s, 'A').blocks.map(b => b.rest), [90, 90, 45, 45, 45]);
eq('day B: legs first, arms at the end (EZ-bar curl)', exs(plan(s, 'B')), ['legcurl', 'pulldown', 'shoulderpress', 'facepull', 'suitcase', 'pushdown', 'ezcurl']);
eq('the two curls look and read differently', [LD.JUMP_NAME.hammercurl !== LD.JUMP_NAME.ezcurl, LD.EX.hammercurl.fig !== LD.EX.ezcurl.fig, LD.EX.hammercurl.name !== LD.EX.ezcurl.name], [true, true, true]);
eq('no two exercises on a day share a short name', ['A', 'B', 'C'].map(d => { const n = LD.DAYS[d].list.map(t => LD.JUMP_NAME[t.ex]); return new Set(n).size === n.length; }), [true, true, true]);
eq('day B arms optional', plan(s, 'B').blocks.map(b => b.optional), [false, false, false, false, false, true, true]);
eq('trimmed day B drops the arms', exs(L.buildLift(s, { ...L.liftStatus(s, now), day: 'B' }, { day: 'B', trim: true })).length, 5);
eq('day C: legs first, triceps before biceps', exs(plan(s, 'C')), ['bss', 'dbrow', 'assistdip', 'hipabd', 'pushdown', 'hammercurl']);
eq('day C extras optional', plan(s, 'C').blocks.map(b => b.optional), [false, false, false, false, true, true]);
eq('Bulgarian split squat rests 90', plan(s, 'C').blocks.find(b => b.items[0].ex === 'bss').rest, 90);
eq('no calf exercise on any day', ['A', 'B', 'C'].some(d => exs(plan(s, d)).some(x => L.CALVES.has(x))), false);
eq('hip care leaves out the leg push-out', exs(plan(fresh({ hipCare: true }), 'C')).includes('hipabd'), false);
eq('phase 2 on changes nothing (folded in)', ['A', 'B', 'C'].map(d => exs(plan(fresh({ phase2: true }), d, { phase2: true }))), ['A', 'B', 'C'].map(d => exs(plan(s, d))));
eq('no Romanian deadlift on any day', ['A', 'B', 'C'].some(d => exs(plan(s, d)).includes('rdl')), false);

// ---- swaps ----
eq('leg curl can swap to the Romanian deadlift', LD.EX.legcurl.alts.includes('rdl'), true);
eq('dumbbell row: back-safe swap first', [LD.EX.dbrow.alts[0], LD.EX.dbrow.safe, LD.EX.dbrow.back, LD.EX.dbrow.perSide], ['csrow', 'csrow', 'load', true]);
eq('back extension swaps to the glute bridge and back', [LD.EX.backext.alts, LD.EX.glutebridge.alts], [['glutebridge'], ['backext']]);
eq('Bulgarian split squat swaps back to the split squat', LD.EX.bss.alts, ['splitsquat']);
eq('cable row and chest-supported row can swap to the dumbbell row', [LD.EX.cablerow.alts.includes('dbrow'), LD.EX.csrow.alts.includes('dbrow')], [true, true]);
eq('a remembered swap is used', exs(plan(fresh({ swaps: { dbrow: 'csrow' } }), 'C'))[1], 'csrow');
eq('every exercise on a day has a short name', [...new Set(Object.values(LD.DAYS).flatMap(d => d.list.map(t => t.ex)))].filter(x => !LD.JUMP_NAME[x]), []);
eq('every exercise has a drawing', Object.entries(LD.EX).filter(([, e]) => !FIGURES[e.fig]).map(([id]) => id), []);
eq('every alternate exists', Object.entries(LD.EX).flatMap(([id, e]) => e.alts.filter(a => !LD.EX[a]).map(a => `${id}->${a}`)), []);

// ---- sore back ----
const red = { reset: true, backColor: 'red' };
eq('red back day A: back extension out, leg extension in', exs(plan(s, 'A', red)), ['legext', 'csrow', 'chestpress', 'latraise']);
eq('red back day C: machine row and leg extension', exs(plan(s, 'C', red)), ['legext', 'csrow', 'assistdip', 'hipabd', 'pushdown', 'hammercurl']);

// ---- side plank: 3 extra holds on the weak side ----
const holdsOn = (steps, side) => steps.filter(x => x.ex === 'sideplank' && x.side === side && x.kind === 'hold').length;
const st = L.primerSteps({ weak: 'left', test: false, warm: false });
const even = L.primerSteps({ weak: null, test: false, warm: false });
eq('weak left side: 3 extra holds', holdsOn(st, 'left') - holdsOn(even, 'left'), 3);
s = fresh();
s.planks.push({ at: iso(now - 10 * DAY), left: 43, right: 52 });
eq('left side picked as weak from the test', L.weakSide(s), 'left');

// ---- time ----
const mins = d => L.liftMinutes(plan(s, d));
console.log('lift minutes A/B/C:', ['A', 'B', 'C'].map(mins).join(' / '), '| B and C with extras:', ['B', 'C'].map(d => L.liftMinutes(plan(s, d), { optional: true })).join(' / '));

// ---- add-sets links know the new exercise ----
const code = Buffer.from(JSON.stringify({ d: 'C', s: [['dbrow', 40, 10, 2]] })).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
eq('add link with the dumbbell row parses', L.parseAddCode(`#add=${code}`)?.sets.map(x => x.ex), ['dbrow']);

// ---- elliptical ----
const m = 'elliptical';
eq('elliptical and StairMaster never over 15 min (alone, after a lift, setup)', ['elliptical', 'stairs'].every(mm => B.MACHINES[mm].stages.every(x => [false, true].every(setup => [false, true].every(afterLift => B.bikeTotals(B.bikeSegments(x.n, mm, { setup, afterLift })).totalSec <= 15 * 60)))), true);
eq('a session cut to fit is named for what it is', [B.trimmedName(1, m, B.bikeSegments(1, m)), B.trimmedName(2, 'stairs', B.bikeSegments(2, 'stairs'))], ['9 min steady', null]);
eq('elliptical hard 115%, easy 60%', [B.zoneTarget('hard', 150, 'watts', m), B.zoneTarget('easy', 150, 'watts', m)], [175, 90]);
eq('bike hard stays 135%', B.zoneTarget('hard', 160, 'watts', 'bike'), 215);
eq('after a lift: 2 min warm-up', B.bikeSegments(4, m, { afterLift: true })[0].sec / 60, 2);

// ---- StairMaster and heart rate (Dec 19) ----
const sm = 'stairs';
eq('StairMaster builds 8 → 10 → 12 steady minutes: 11, 13, 15 min in all', B.STAIR_STAGES.map(x => Math.round(B.bikeTotals(B.bikeSegments(x.n, sm)).totalSec / 60)), [11, 13, 15]);
eq('StairMaster is the same length after a lift', B.STAIR_STAGES.map(x => B.bikeTotals(B.bikeSegments(x.n, sm, { afterLift: true })).totalSec === B.bikeTotals(B.bikeSegments(x.n, sm)).totalSec), [true, true, true]);
eq('StairMaster targets by level or feel only', B.MACHINES[sm].units, ['level', 'feel']);
eq('StairMaster unit defaults to levels', B.unitOf({ bike: { machine: sm } }), 'level');
eq('heart-rate zone: max 208 − 0.7 × age, 65–77% in 5s, talk-test shift', [B.hrZone({ age: 40 }), B.hrZone({ age: 60, shift: 5 }), B.hrZone({ age: null })], [{ max: 180, low: 115, high: 140 }, { max: 166, low: 115, high: 135 }, null]);
eq('climbing fitness = floors per 1,000 heartbeats', [B.floorsPerBeats({ floors: 50, hr: { avg: 128 }, totalSec: 900 }), B.floorsPerBeats({ floors: 50, totalSec: 900 })], [26, null]);
eq('new users start with no age and no shift', DEFAULTS.hr, { age: null, shift: 0 });
eq('heart-rate calories (Keytel 2005), lb or kg, none without age or below 80 bpm', [B.hrKcal(130, 600, 90, 'metric', 40), B.hrKcal(130, 600, 200, 'imperial', 40), B.hrKcal(130, 600, 90, 'metric', null), B.hrKcal(70, 600, 90, 'metric', 40), B.hrKcal(130, 600, null, 'metric', 40)], [126, 127, null, null, null]);

// ---- balance holds and slow lowering (Dec 19) ----
eq('balance holds never before leg work, carries or big-rest lifts', ['legpress', 'legcurl', 'bss', 'splitsquat', 'hipabd', 'csrow', 'suitcase', 'rdl'].some(x => LD.BALANCE_OK.has(x)), false);
eq('every balance exercise exists', [...LD.BALANCE_OK].every(x => !!LD.EX[x]), true);
eq('balance holds on, easiest level, for new users', [DEFAULTS.lift.balanceOn, DEFAULTS.lift.balance], [true, 1]);
eq('slow lowering on leg press and split squats', ['legpress', 'bss', 'splitsquat'].map(x => LD.EX[x].tempo), ['3 s down', '3 s down', '3 s down']);

// ---- farmer's walks (Dec 29) ----
const cy = 'carry';
const L200 = B.carryLoads(200, 'imperial');
eq('weights per hand from body weight: 40%, 50%, 75% in all, on 5s', L200, { step: 5, start: 40, half: 50, goal: 75 });
eq('metric weights land on 2.5s', B.carryLoads(90, 'metric'), { step: 2.5, start: 17.5, half: 22.5, goal: 32.5 });
eq('the plan: rounds first, then weight', B.carryPlan(L200).map(x => `${B.bikeStage(x.stage, cy).rounds}@${x.load}`), ['6@40', '8@40', '8@50', '10@50', '10@55', '10@60', '10@65', '10@70', '10@75']);
eq('after a lift: 6, 8, 10 min', B.CARRY_STAGES.map(x => B.bikeTotals(B.bikeSegments(x.n, cy, { afterLift: true })).totalSec / 60), [6, 8, 10]);
eq('on its own: 2 min walk first, never over 15', B.CARRY_STAGES.map(x => B.bikeTotals(B.bikeSegments(x.n, cy)).totalSec / 60), [7.5, 9.5, 11.5]);
eq('30 s on, 30 s off, ends on a carry', B.bikeSegments(1, cy, { afterLift: true }).slice(-3).map(x => [x.type, x.sec, x.clip]), [['carry', 30, 'fwgo'], ['rest', 30, 'fwrest'], ['carry', 30, 'fwlast']]);
const cs = (d, load, extra = {}) => ({ mode: 'bike', machine: cy, at: iso(now - d * DAY), load, units: 'imperial', weight: 200, rounds: 6, prelim: 'green', morning: 'same', ...extra });
const cp = (list, ov = []) => { const x = fresh(); x.profile.weight = 200; x.sessions = list; x.bike.overrides = ov; const p = B.bikeProgression(x, now, cy); return [p.stage, p.load, p.streak, p.goal]; };
eq('first time: 6 rounds at 40', cp([]), [1, 40, 0, false]);
eq('two greens: 8 rounds', cp([cs(7, 40), cs(4, 40)]), [2, 40, 0, false]);
eq('four greens: 50 lb', cp([cs(12, 40), cs(9, 40), cs(6, 40), cs(3, 40)]), [2, 50, 0, false]);
eq('no step before the next-morning check', cp([cs(4, 40), cs(0, 40, { morning: null })]), [1, 40, 1, false]);
eq('grip gave out (amber): same again', cp([cs(4, 40), cs(2, 40, { prelim: 'amber' })]), [1, 40, 0, false]);
eq('red: lighter', cp([cs(4, 40), cs(2, 40, { prelim: 'red' })]), [1, 35, 0, false]);
eq('went heavier and it was green: builds on that', cp([cs(4, 50), cs(2, 50)]), [2, 50, 0, false]);
eq('went heavier and grip gave out: back to the plan', cp([cs(2, 60, { prelim: 'amber' })]), [1, 40, 0, false]);
eq('two full sessions at the goal weight: goal', cp([cs(6, 75), cs(3, 75)], [{ machine: cy, at: iso(now - 9 * DAY), stage: 3, load: 75, units: 'imperial' }]), [3, 75, 2, true]);
eq('over two weeks off: one step back', cp([cs(24, 40), cs(20, 40)]), [1, 40, 0, false]);
{ const x = fresh(); x.profile.weight = 180; x.sessions = [cs(4, 40)]; eq('losing weight never lowers the targets', B.bikeProgression(x, now, cy).L.goal, 75); }
const cm = (day, stx = {}, same = false, ses = [], on = true) => { const x = fresh(); x.bike.machine = 'stairs'; x.bike.carries = on; x.sessions = ses; const p = B.cardioMachine(x, { shoulders: 'fine', reset: false, last: null, ...stx }, day, same, now); return p.swap ? `${p.key}/${p.swap}` : p.key; };
eq('day A StairMaster, B and C farmer’s walks', ['A', 'B', 'C'].map(d => cm(d)), ['stairs', cy, cy]);
eq('switched off: StairMaster every day', ['A', 'B', 'C'].map(d => cm(d, {}, false, [], false)), ['stairs', 'stairs', 'stairs']);
eq('no carrying on a back reset day, a 3+ back today, or painful shoulders', [cm('B', { reset: true }), cm('B', { last: { back: 3 } }, true), cm('C', { shoulders: 'painful' }), cm('B', { last: { back: 2 } }, true)], ['stairs/back', 'stairs/back', 'stairs/shoulders', cy]);
eq('not two days running', [cm('C', {}, false, [cs(1, 40)]), cm('C', {}, false, [cs(2, 40)])], ['stairs/recent', cy]);
eq('farmer’s walks never touch the StairMaster plan', (() => { const x = fresh(); x.bike.machine = 'stairs'; x.sessions = [cs(4, 40), cs(2, 40)]; return B.bikeProgression(x, now).stage; })(), 1);
eq('calories: 6 rounds and 10 rounds, 200 lb', [B.carryKcal({ ready: 30, carry: 180, rest: 150 }, 40, 200, 'imperial'), B.carryKcal({ ready: 30, carry: 300, rest: 270 }, 50, 200, 'imperial')], [45, 78]);

// ---- the gym's real weights (Dec 31) ----
{
  const lb = 'imperial', ok = { backColor: 'green', shoulders: 'fine' };
  const did = (ex, sets) => { const t = fresh(); t.profile.units = lb; t.lifts = [{ at: iso(now - 3 * DAY), day: 'B', back: 0, prelim: 'green', morning: 'same', shoulders: 'fine', sets: sets.map(([w, reps, rir]) => ({ ex, w, reps, rir })) }]; return t; };
  const tg = (ex, sets, st = ok) => { const r = L.target(did(ex, sets), ex, st); return [r.w, r.change, ...(r.goal ? [r.goal] : [])]; };
  const nx = (ex, w, reps, rir) => { const r = L.nextSet(ex, { w, reps, rir }, ok, lb); return [r.w, r.why]; };
  const walk = (ex, w, n) => [...Array(n)].map(() => (w = L.stepLoad(ex, w, 1, lb)));
  eq('EZ bar goes 20, 30, 40, 50, 60', walk('ezcurl', 10, 5), [20, 30, 40, 50, 60]);
  eq('leg press: 20s, plus 5 on each', walk('legpress', 160, 4), [165, 180, 185, 200]);
  eq('cable: 7.5 steps, plus 5 on each', walk('pushdown', 35, 6), [40, 42.5, 47.5, 50, 55, 57.5]);
  eq('cable steps down the same way', [L.stepLoad('facepull', 50, -1, lb), L.stepLoad('facepull', 47.5, -1, lb)], [47.5, 42.5]);
  eq('how to load it', [L.loadParts('pushdown', 47.5, lb), L.loadParts('pushdown', 50, lb), L.loadParts('legpress', 165, lb), L.loadParts('ezcurl', 50, lb)], [{ pin: 42.5, add: 5 }, null, { pin: 160, add: 5 }, null]);
  eq('old in-between weights land on real ones', [L.nearLoad('facepull', 45, lb), L.nearLoad('legpress', 170, lb), L.nearLoad('legpress', 150, lb)], [42.5, 165, 145]);
  eq('EZ bar: more reps before the 10 lb jump', tg('ezcurl', [[50, 15, 1], [50, 15, 1]]), [50, 'reps', 16]);
  eq('EZ bar: then the jump', tg('ezcurl', [[50, 16, 1], [50, 16, 1]]), [60, 'up']);
  eq('EZ bar: one tired last set is not a 10 lb drop', tg('ezcurl', [[50, 12, 1], [50, 7, 0]]), [50, 'same']);
  eq('EZ bar: short from the first set drops', tg('ezcurl', [[50, 8, 0], [50, 6, 0]]), [40, 'down']);
  eq('EZ bar mid-workout: stays put when empty, waits for the jump', [nx('ezcurl', 50, 11, 0), nx('ezcurl', 50, 15, 2), nx('ezcurl', 50, 14, 4)], [[50, 'stay'], [60, 'top'], [60, 'left4']]);
  eq('leg press up from 165 is 180', tg('legpress', [[165, 15, 1], [165, 15, 1], [165, 15, 1]]), [180, 'up']);
  eq('finished on the heavier one with a rep to spare: use it for every set', [tg('pushdown', [[35, 15, 2], [40, 12, 1]]), tg('facepull', [[42.5, 15, 2], [50, 12, 1]])], [[40, 'mixed'], [50, 'mixed']]);
  eq('ran out on the heavier one: still a weight that holds', tg('pushdown', [[35, 15, 2], [40, 10, 0]]), [35, 'mixed']);
  eq('sore back holds the leg press', tg('legpress', [[180, 15, 1], [180, 15, 1]], { backColor: 'amber', shoulders: 'fine' }), [180, 'held']);
  eq('other machines still go up by 5', [tg('legcurl', [[115, 15, 1], [115, 15, 1]]), L.stepLoad('pulldown', 130, 1, lb), L.stepLoad('latraise', 12.5, 1, lb)], [[120, 'up'], 135, 15]);
  eq('kilos keep plain steps', [L.loadsOf('ezcurl', 'metric'), L.stepLoad('ezcurl', 20, 1, 'metric')], [null, 22.5]);
  eq('every suggestion exists', Object.keys(LD.EX).filter(id => L.loadsOf(id, lb)).every(id => { for (let w = 20; w <= 110; w += 2.5) for (const reps of [6, 10, 13, 16]) for (const rir of [0, 1, 2, 4]) { const all = L.loadsOf(id, lb); if (!all.includes(L.target(did(id, [[w, reps, rir], [w, reps, rir]]), id, ok).w)) return false; } return true; }), true);
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);

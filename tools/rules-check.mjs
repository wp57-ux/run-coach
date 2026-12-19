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
eq('elliptical never over 21 min (setup too)', B.ELLIPTICAL_STAGES.every(x => [false, true].every(setup => B.bikeTotals(B.bikeSegments(x.n, m, { setup })).totalSec <= 21 * 60)), true);
eq('elliptical hard 115%, easy 60%', [B.zoneTarget('hard', 150, 'watts', m), B.zoneTarget('easy', 150, 'watts', m)], [175, 90]);
eq('bike hard stays 135%', B.zoneTarget('hard', 160, 'watts', 'bike'), 215);
const segs4 = o => B.bikeSegments(4, m, o);
eq('after a lift: 2 min warm-up, same intervals', [segs4({ afterLift: true })[0].sec / 60, segs4({ afterLift: true }).length], [2, segs4({}).length]);
eq('elliptical after a lift is 2 min shorter at every stage', B.ELLIPTICAL_STAGES.map(x => (B.bikeTotals(B.bikeSegments(x.n, m)).totalSec - B.bikeTotals(B.bikeSegments(x.n, m, { afterLift: true })).totalSec) / 60), B.ELLIPTICAL_STAGES.map(() => 2));

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);

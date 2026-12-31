import * as store from './store.js';
import {
  STAGES, MAX_STAGE, stageInfo, buildSegments, progression, prelimColor, finalColor,
  needsMorning, daysBetween, dayStart,
} from './plan.js';
import { planTotals, sessionTotals } from './calories.js';
import { AudioCoach } from './audio.js';
import { Workout } from './workout.js';
import { EX, GEAR, JUMP_NAME, BALANCE_OK } from './lift-data.js';
import * as Lift from './lift.js';
import * as Bike from './bike.js';
import * as Hr from './hr.js';
import { Guide } from './guide.js';
import * as Sync from './sync.js';

// The drawings are nice to have: if they ever fail to load, the app still works.
const { figure } = await import('./drawings.js').catch(() => ({ figure: () => '' }));

// Shown in Settings, so you can tell which version your phone is running.
// Keep in step with VERSION in sw.js.
const APP_VERSION = '28 · Dec 31';

// ?fast=60 runs workouts 60× faster, for testing.
const TIME_SCALE = Math.min(120, Math.max(1, Number(new URLSearchParams(location.search).get('fast')) || 1));
const LB_PER_KG = 2.20462262, KM_PER_MI = 1.609344;
const CARRY_WHERE = ['Back', 'Shoulder', 'Knee', 'Shin', 'Calf / Achilles', 'Hip', 'Other'];
const WHERE = ['Knee', 'Shin', 'Calf / Achilles', 'Hip', 'Back', 'Other'];
const TYPE_LABEL = { warmup: 'Warm up', run: 'Run', walk: 'Walk', cooldown: 'Cool down', easy: 'Easy', steady: 'Steady', strong: 'Strong', hard: 'Hard', carry: 'Carry', rest: 'Rest', ready: 'Get set' };
const THEME = { base: '#0c0e0d', run: '#c9f23a', walk: '#1a47d1', easy: '#27313b', steady: '#c9f23a', strong: '#ffb43d', hard: '#ff5a47', ezone: '#1a47d1' };
const WORK_TYPES = ['run', 'steady', 'strong', 'hard', 'carry'];
const LIMITS = {
  imperial: { weight: [60, 700], walk: [1, 5], run: [2.5, 12] },
  metric: { weight: [30, 320], walk: [1.5, 8], run: [4, 20] },
};

let state = store.load();
if (store.TEST) document.body.classList.add('test');
// Oct 2026: assisted dips were logged in the push-up boxes before they had
// their own exercise. Push-up bar notches are small numbers; assist weights aren't.
for (const s of state.lifts) for (const x of s.sets || []) if (x.ex === 'pushup' && x.w > 25) x.ex = 'assistdip';
// Dec 19: the "cable curl" on day B is really done with an EZ bar, so those
// sets move to the EZ-bar curl (once).
if (!state.lift.dec19) {
  for (const s of state.lifts) for (const x of s.sets || []) {
    if (x.ex === 'cablecurl') x.ex = 'ezcurl';
    if (x.orig === 'cablecurl') x.orig = 'ezcurl';
  }
  const sw = state.lift.swaps || {};
  if (sw.cablecurl) { sw.ezcurl = sw.cablecurl; delete sw.cablecurl; }
  for (const k of Object.keys(sw)) if (sw[k] === 'cablecurl') sw[k] = 'ezcurl';
  state.lift.dec19 = true;
}
// Oct 30: lateral raises are dumbbell only, so drop any old swap to the machine.
delete state.lift.swaps.latraise;
// Oct 30: the bike hurts your outer hip. Elliptical from now on (Settings has the
// bike), and go easy on that hip until you say it has settled.
state.bike.machine ||= 'elliptical';
state.lift.hipCare ??= true;
// Dec 19: cardio is the StairMaster now, at an easy heart rate, to get ready
// for May's 8-hour orienteering; 15 minutes at most. Once.
if (!state.lift.dec19b) {
  if (state.cardio === 'bike') state.bike.machine = 'stairs';
  state.lift.dec19b = true;
}
// Dec 29: farmer's walks on lift days B and C, the StairMaster on day A.
state.bike.carries ??= true;
// Nov 30: your outer hip has settled, so the leg push-out and figure-4 stretch
// come back. Phase 2 is folded into the days now, so no offer for it. Once.
if (!state.lift.nov30) {
  state.lift.hipCare = false;
  state.lift.phase2 = false;
  state.lift.nov30 = true;
}
// Nov 5: you asked for 45 s rests. Set once, so you can still change it in Settings.
if (!state.lift.rest45) {
  state.lift.rest = 45;
  state.lift.rest45 = true;
}
let view = 'today';
let wk = null;        // workout in progress
let draft = null;     // finished workout awaiting its check-in
let hurt = null;      // "something hurts" sheet state
let installEvt = null;
let wakeLock = null;
let chartMetric = 'kcal';
const audio = new AudioCoach(() => state);

// ---- helpers ---------------------------------------------------------------

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const round1 = n => Math.round(n * 10) / 10;
const getPath = (o, p) => p.split('.').reduce((a, k) => a?.[k], o);
const setPath = (o, p, v) => { const ks = p.split('.'); const last = ks.pop(); ks.reduce((a, k) => a[k], o)[last] = v; };

const units = () => state.profile.units;
const imp = () => units() === 'imperial';
const limits = () => LIMITS[units()];
const spUnit = () => (imp() ? 'mph' : 'km/h');
const dUnit = () => (imp() ? 'mi' : 'km');
const wUnit = () => (imp() ? 'lb' : 'kg');
const distVal = km => (imp() ? km / KM_PER_MI : km);
const fmtDist = (km, dp = 2) => `${distVal(km || 0).toFixed(dp)} ${dUnit()}`;
const fmtClock = ms => { const s = Math.max(0, Math.ceil(ms / 1000 - 1e-6)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const fmtElapsed = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const fmtMins = sec => { const m = sec / 60; return Number.isInteger(m) ? String(m) : m.toFixed(1); };
const fmtDay = t => new Date(t).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const fmtTime = t => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const isStandalone = () => matchMedia('(display-mode: standalone)').matches;
const zone = n => (n <= 2 ? 'zg' : n <= 4 ? 'za' : 'zr');

function persist() {
  if (!store.save(state)) toast('Couldn’t save. Is the phone’s storage full?');
  else Sync.schedule(() => state);
}

let toastTimer;
function toast(msg, ms = 2800) {
  const t = $('#toast');
  t.innerHTML = msg;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), ms);
}

function setTheme(c) { $('meta[name=theme-color]').setAttribute('content', c); }

function showScreen(html) {
  const s = $('#screen');
  s.innerHTML = html;
  s.classList.add('on');
  s.scrollTop = 0;
  document.body.classList.add('locked');
}

function hideScreen() {
  const s = $('#screen');
  s.classList.remove('on');
  s.innerHTML = '';
  document.body.classList.remove('locked');
  setTheme(THEME.base);
}

function openSheet(html, dismissable = true) {
  const s = $('#sheet');
  s.onclick = null;
  s.innerHTML = `<div class="sheet-back" ${dismissable ? 'data-act="sheet-close"' : ''}></div><div class="sheet-card" role="dialog" aria-modal="true">${html}</div>`;
  s.classList.add('on');
}

function closeSheet() {
  const s = $('#sheet');
  s.classList.remove('on');
  s.innerHTML = '';
  s.onclick = null;
}

function ask(title, body, buttons) {
  return new Promise(resolve => {
    const s = $('#sheet');
    s.innerHTML = `<div class="sheet-back" data-ans="-1"></div>
      <div class="sheet-card" role="alertdialog" aria-modal="true">
        <h3>${title}</h3>${body ? `<p>${body}</p>` : ''}
        <div class="sheet-btns">${buttons.map((b, i) => `<button class="btn ${b.cls || ''}" data-ans="${i}">${b.label}</button>`).join('')}</div>
      </div>`;
    s.classList.add('on');
    s.onclick = e => {
      const el = e.target.closest('[data-ans]');
      if (!el) return;
      const i = +el.dataset.ans;
      closeSheet();
      resolve(i < 0 ? undefined : buttons[i].value);
    };
  });
}

function restInfo(prog, now) {
  if (prog.lastT === null) return null;
  const since = daysBetween(prog.lastT, now);
  if (prog.lastRedT !== null && prog.lastRedT === prog.lastT && since < 3) {
    const until = new Date(dayStart(prog.lastT));
    until.setDate(until.getDate() + 3);
    return { kind: 'red', until: until.getTime() };
  }
  if (since < 2) return { kind: 'b2b', since };
  return null;
}

// ---- pieces ----------------------------------------------------------------

const headerHTML = sub => `<header class="top"><div class="brand">Run<i>/</i>Coach</div><div class="date">${esc(sub)}</div></header>`;

const card = (tone, title, body, actions = '') =>
  `<div class="card ${tone}"><h3>${title}</h3><p>${body}</p>${actions ? `<div class="row">${actions}</div>` : ''}</div>`;

function roadHTML(stage, goal, bike = false, m = mach(), max = bike ? m.stages.length : MAX_STAGE) {
  let cells = '';
  for (let n = 1; n <= max; n++) {
    const cls = goal || n < stage ? 'done' : n === stage ? 'now' : '';
    cells += `<span class="${cls}">${n === max ? (bike ? '★' : '5K') : n}</span>`;
  }
  return `<div class="road-wrap">
    <div class="road-head"><span class="eyebrow">${bike ? `${m.name} plan` : 'Road to 5K'}</span><span class="eyebrow">${bike && m.key === 'carry' ? 'Step' : 'Stage'} ${stage} of ${max}</span></div>
    <div class="road" style="grid-template-columns:repeat(${max},1fr)">${cells}</div>
  </div>`;
}

// ---- cardio: run or bike ----------------------------------------------------

const isBike = () => state.cardio === 'bike';
// Dec 29: the cardio depends on the lift day it goes with (farmer's walks on B
// and C), so mach() is today's machine and baseMach() the one picked in
// Settings. A workout in progress keeps the machine it started with.
let afterLiftDay = null;   // { day, t }: the lift just finished, until its cardio is done
function cardioPick(now = Date.now()) {
  const st = liftCtx(now);
  const after = afterLiftDay && now - afterLiftDay.t < 6 * 3600e3 ? afterLiftDay.day : null;
  const same = !!after || st.liftedToday;
  return Bike.cardioMachine(state, st, after ?? (st.liftedToday ? st.last.day : st.day), same, now);
}
const machKey = () => wk?.machine ?? (isBike() ? cardioPick().key : Bike.machineKey(state));
const mach = () => Bike.MACHINES[machKey()];
const baseMach = () => Bike.machineOf(state);
const baseUnit = () => Bike.unitOf(state);
const isCarry = s => s?.machine === 'carry';
const fmtLoad = (load, u = units()) => `${round1(load)} ${u === 'imperial' ? 'lb' : 'kg'}`;
const carryName = ({ stage, load }) => `${Bike.bikeStage(stage, 'carry').rounds} rounds at ${fmtLoad(load)} each hand`;
const machOf = s => Bike.MACHINES[s?.machine] || Bike.MACHINES.bike;
const nounOf = s => (s?.mode === 'bike' ? machOf(s).noun : 'run');

const carryRoadHTML = prog => {
  const plan = Bike.carryPlan(prog.L);
  return roadHTML(Bike.carryAt(prog, plan) + 1, prog.goal, true, Bike.MACHINES.carry, plan.length);
};

// Everything Today and the workout need about the next run or ride.
function cardioCtx(now = Date.now(), { afterLift = false } = {}) {
  if (!isBike()) {
    const prog = progression(state, now);
    const segs = buildSegments(prog.stage, state.treadmill, units());
    const plan = planTotals(segs);
    const est = sessionTotals(plan, state.treadmill, state.profile.weight, units());
    return { bike: false, noun: 'run', prog, info: stageInfo(prog.stage), segs, totalMin: Math.round(plan.totalSec / 60), plan, est, kcal: est.kcal, rest: restInfo(prog, now) };
  }
  const m = mach();
  if (m.key === 'carry') return carryCtx(now, m, afterLift);
  const prog = Bike.bikeProgression(state, now, m.key);
  const unit = bunit();
  const setup = unit !== 'feel' && !prog.power;
  const segs = Bike.bikeSegments(prog.stage, m.key, { setup, afterLift });
  const t = Bike.bikeTotals(segs);
  const power = unit !== 'feel' ? prog.power : null;
  // Cut to fit the 15-minute limit? Then the name says what you'll really do.
  const info = Bike.bikeStage(prog.stage, m.key), cut = Bike.trimmedName(prog.stage, m.key, segs);
  return {
    bike: true, noun: m.noun, prog, info: cut ? { ...info, name: cut } : info, segs, power, unit, zone: m.hr ? Bike.hrZone(state.hr) : null,
    totalMin: Math.round(t.totalSec / 60), workSec: t.workSec,
    kcal: Bike.bikeKcal(Bike.planSecByType(segs), unit === 'watts' ? power : null, state.profile.weight, units(), m.key),
    rest: Bike.bikeRest(prog, now), setup, afterLift,
  };
}

// The same for a farmer's walk. An amber back holds the weight where it was.
function carryCtx(now, m, afterLift) {
  const prog = Bike.bikeProgression(state, now, 'carry');
  const segs = Bike.bikeSegments(prog.stage, 'carry', { afterLift });
  const t = Bike.bikeTotals(segs);
  const held = liftCtx(now).amber && prog.lastLoad !== null && prog.load > prog.lastLoad;
  const load = held ? prog.lastLoad : prog.load;
  const info = Bike.bikeStage(prog.stage, 'carry');
  return {
    bike: true, carry: true, noun: m.noun, prog, info, segs, load, held, rounds: info.rounds, power: null, unit: 'load', zone: null,
    totalMin: Math.round(t.totalSec / 60), workSec: t.workSec,
    kcal: Bike.carryKcal(Bike.planSecByType(segs), load, state.profile.weight, units()),
    rest: Bike.bikeRest(prog, now), setup: false, afterLift,
  };
}

const bunit = () => Bike.unitOf(state, machKey());
const zoneW = (zone, power, unit = bunit()) => Bike.zoneTarget(zone, power, unit, machKey());
// "level 11" or "120 W"
const fmtP = (v, unit = bunit()) => (unit === 'level' ? `level ${v}` : `${v} W`);
const STEADY_WORD = { level: 'steady level', watts: 'steady power' };
const steadyStat = (p, unit) => `<div><dt>${unit === 'level' ? 'Level' : 'Steady'}</dt><dd>${p ?? '–'}<small>${p && unit === 'watts' ? 'W' : ''}</small></dd></div>`;

function bikeTargetsHTML(power, unit = bunit()) {
  if (!power) return '';
  return mach().shown.map(z => `${Bike.ZONES[z].label.toLowerCase()} <b>${fmtP(zoneW(z, power, unit), unit)}</b>`).join(' · ');
}

// The zones a session uses, hardest first (warm-up and cool-down are easy).
const TGT_ORDER = ['hard', 'strong', 'steady', 'easy'];
const usedZones = segs => TGT_ORDER.filter(z => segs.some(s => Bike.zoneOf(s.type) === z));

// Big numbers in the session card: what to aim for in each part.
function bikeTargetsStatsHTML(segs, power, unit = bunit()) {
  if (!power || unit === 'feel') return '';
  const u = unit === 'watts' ? 'W' : '';
  const cells = usedZones(segs).map(z => {
    const v = zoneW(z, power, unit);
    return `<div><dt>${z === 'easy' ? 'Easy' : Bike.ZONES[z].label}</dt><dd>${unit === 'level' ? `L${v}` : v}<small>${u}</small></dd></div>`;
  }).join('');
  return `<p class="eyebrow tgts-k">Aim for</p><dl class="stats tgts">${cells}</dl>`;
}

// Warm-up: start easy and build toward about 80% of steady.
const warmTop = (power, unit) => (unit === 'level' ? Math.max(1, power - 2) : Math.round(power * 0.8 / 5) * 5);

// The big number on the workout screen for this part.
function segTarget(seg) {
  if (wk?.machine === 'carry') return seg.type === 'warmup' ? 'No weights' : `${fmtLoad(wk.load)} each hand`;
  if (wk?.zone && seg.type === 'steady') return `${wk.zone.low}–${wk.zone.high} bpm`;
  if (wk?.mode !== 'bike' || !wk.unit || wk.unit === 'feel') return '';
  if (wk.setup && seg.type === 'steady') return 'Find it';
  if (!wk.power) return '';
  const z = Bike.zoneOf(seg.type);
  const v = zoneW(z, wk.power, wk.unit);
  if (seg.type === 'warmup') return wk.unit === 'level' ? `level ${v} → ${warmTop(wk.power, wk.unit)}` : `${v} → ${warmTop(wk.power, wk.unit)} W`;
  return fmtP(v, wk.unit);
}

function bikeHeroHTML(c) {
  const { prog, info, power } = c;
  const m = mach();
  const tip = c.setup
    ? c.unit === 'level'
      ? `This ${m.noun} sets your <b>steady level</b>. In the steady part, pick the level where you’re breathing harder but can still talk in short sentences, and remember it for the check-in.`
      : `This ${m.noun} sets your <b>steady power</b>. In the steady part, settle on an effort where you’re breathing harder but can still talk in short sentences, then note the watts on the screen.`
    : power ? (c.unit === 'watts' ? 'Go by the watts on the screen, not the METs.' : '') : m.feelHelp;
  const z = c.zone;
  const hrTip = !m.hr ? '' : z
    ? `Steady part: keep your heart rate at <b>${z.low}–${z.high}</b>, where you can just talk in full sentences. Change the level to stay there.${power ? '' : ' Note the level you settle on for the check-in.'}${Hr.supported() ? '' : ' This phone can’t connect to an armband, so go by the talk test.'}`
    : 'Add your age in Settings › Heart rate to get your heart-rate zone. Until then, climb at a pace where you can just talk in full sentences.';
  return `<section class="hero">
      <div class="hero-top"><span class="eyebrow">Next ${m.noun} · Stage ${prog.stage}</span>${c.setup ? `<span class="tag">Setup ${m.noun}</span>` : info.milestone ? `<span class="tag">${esc(info.milestone)}</span>` : ''}</div>
      <h1>${esc(info.name)}</h1>
      ${matrixHTML(c.segs)}
      <div class="legend"><span class="walk">Easy</span><span class="run">Steady</span>${m.shown.includes('strong') ? '<span class="strong">Strong</span>' : ''}${m.shown.includes('hard') ? '<span class="hard">Hard</span>' : ''}<span class="easy">Warm-up / cool-down</span></div>
      <dl class="stats">
        <div><dt>Total</dt><dd>${c.totalMin}<small>min</small></dd></div>
        <div><dt>Working</dt><dd>${fmtMins(c.workSec)}<small>min</small></dd></div>
        <div><dt>Burn</dt><dd>${c.kcal}<small>kcal</small></dd></div>
        ${m.hr ? '' : steadyStat(power, c.unit)}
      </dl>
      ${m.hr ? stairAimHTML(c) : c.setup ? '' : bikeTargetsStatsHTML(c.segs, power, c.unit)}
      ${streakHTML(prog, true)}
      <p class="hint">${m.hr ? hrTip : tip} ${m.form}</p>
    </section>`;
}

function carryHeroHTML(c) {
  const { prog } = c, m = mach();
  return `<section class="hero">
      <div class="hero-top"><span class="eyebrow">Next ${m.noun}</span>${c.info.milestone ? `<span class="tag">${esc(c.info.milestone)}</span>` : ''}</div>
      <h1>${c.rounds} rounds<br>${fmtLoad(c.load)} each hand</h1>
      ${matrixHTML(c.segs)}
      <div class="legend"><span class="run">Carry 30 s</span><span class="walk">Rest 30 s</span><span class="easy">${c.afterLift ? 'Get set' : 'Warm-up walk'}</span></div>
      <dl class="stats">
        <div><dt>Total</dt><dd>${c.totalMin}<small>min</small></dd></div>
        <div><dt>Rounds</dt><dd>${c.rounds}</dd></div>
        <div><dt>Each hand</dt><dd>${round1(c.load)}<small>${wUnit()}</small></dd></div>
        <div><dt>Burn</dt><dd>${c.kcal}<small>kcal</small></dd></div>
      </dl>
      ${streakHTML(prog, true)}
      <p class="hint">${c.held ? '<b>Same weight as last time</b> while your back settles. ' : ''}${m.form}</p>
    </section>`;
}

// Why it's not farmer's walks on a day that normally has them.
const SWAP_WHY = {
  back: 'Your last back score says no heavy carrying today. Farmer’s walks come back once your back is fine.',
  shoulders: 'Your shoulders were painful last time, so no heavy carrying today.',
  recent: 'You did farmer’s walks yesterday. Your grip and back do better with a day in between.',
};
const swapHTML = swap => (swap ? card('info', `${esc(mach().name)} instead of farmer’s walks`, SWAP_WHY[swap]) : '');

// The StairMaster aims by heart rate; the level is only where you start.
function stairAimHTML(c) {
  const z = c.zone;
  const start = c.power && c.unit === 'level' ? c.power : null;
  if (!z && !start) return '';
  return `<p class="eyebrow tgts-k">Aim for</p><dl class="stats tgts">${z ? `<div><dt>Heart rate</dt><dd>${z.low}–${z.high}<small>bpm</small></dd></div>` : ''}${start ? `<div><dt>Start at</dt><dd>L${start}</dd></div>` : ''}</dl>`;
}

function runHeroHTML(c) {
  const { prog, info, plan, est } = c;
  return `<section class="hero">
      <div class="hero-top"><span class="eyebrow">Next run · Stage ${prog.stage}</span>${info.milestone ? `<span class="tag">${esc(info.milestone)}</span>` : ''}</div>
      <h1>${esc(info.name)}</h1>
      ${matrixHTML(c.segs)}
      <div class="legend"><span class="run">Run</span><span class="walk">Walk</span><span class="easy">Warm-up / cool-down</span></div>
      <dl class="stats">
        <div><dt>Total</dt><dd>${Math.round(plan.totalSec / 60)}<small>min</small></dd></div>
        <div><dt>Running</dt><dd>${fmtMins(plan.runSec)}<small>min</small></dd></div>
        <div><dt>Burn</dt><dd>${est.kcal}<small>kcal</small></dd></div>
        <div><dt>Distance</dt><dd>${distVal(est.distKm).toFixed(1)}<small>${dUnit()}</small></dd></div>
      </dl>
      ${streakHTML(prog)}
      <p class="hint">Treadmill: walk <b>${state.treadmill.walkSpeed} ${spUnit()}</b> · run <b>${state.treadmill.runSpeed} ${spUnit()}</b> · incline <b>${state.treadmill.incline}%</b>. Run at an easy pace: you should be able to talk in full sentences.</p>
    </section>`;
}

// Treadmill-console style dot-matrix profile: one column per minute (per 30 s
// for farmer's walks, so every round shows).
const matrixCols = (segs, total) => Math.max(1, Math.round(total / (segs.some(s => s.type === 'carry') ? 30 : 60)));
function matrixHTML(segs, pos = null) {
  const total = segs.reduce((a, s) => a + s.sec, 0);
  const cols = matrixCols(segs, total);
  const colSec = total / cols;
  const bounds = [];
  let acc = 0;
  for (const s of segs) { acc += s.sec; bounds.push(acc); }
  let html = '';
  for (let c = 0; c < cols; c++) {
    const mid = (c + 0.5) * colSec;
    const i = bounds.findIndex(b => mid < b);
    const type = segs[i < 0 ? segs.length - 1 : i].type;
    const h = { run: 7, hard: 7, strong: 6, steady: 5, walk: 3, easy: 3, carry: 6 }[type] || 2;
    let cls = '';
    if (pos !== null) {
      const p = pos / 1000;
      cls = p >= (c + 1) * colSec ? ' past' : p >= c * colSec ? ' now' : '';
    }
    html += `<i class="col ${type}${cls}" style="--h:${h}"><b></b></i>`;
  }
  return `<div class="matrix" style="--cols:${cols}" aria-hidden="true">${html}</div>`;
}

function matrixCol(segs, pos) {
  const total = segs.reduce((a, s) => a + s.sec, 0);
  const cols = matrixCols(segs, total);
  return Math.min(cols - 1, Math.floor(pos / 1000 / (total / cols)));
}

function streakHTML(prog, bike = false) {
  if (prog.goal) return '';
  const dots = [0, 1].map(i => `<i class="${i < prog.streak ? 'on' : ''}"></i>`).join('');
  const top = bike ? mach().stages.length : MAX_STAGE;
  const what = bike ? mach().noun : 'run';
  if (bike && mach().key === 'carry') {
    const to = prog.up ? `to move up to ${carryName(prog.up)}` : 'and you’ve reached the goal';
    return `<div class="streak">${dots}<span>${prog.streak ? '1 more green' : '2 greens in a row'} ${to}</span></div>`;
  }
  const text = prog.stage === top
    ? (bike ? (prog.streak ? `1 more green ${what} at stage ${top} and you’ve done it` : `2 green ${what}s at stage ${top} and you’ve done it`)
      : (prog.streak ? '1 more green 5K and you’ve done it' : '2 green 5Ks in a row and you’ve done it'))
    : (prog.streak ? `1 more green ${what} to move up` : `2 green ${what}s in a row to move up`);
  return `<div class="streak">${dots}<span>${text}</span></div>`;
}

function morningHTML(s, ago) {
  return `<div class="card morning">
    <span class="eyebrow">Morning check</span>
    <h3>How does your body feel?</h3>
    <p>Compared with before your ${nounOf(s)} ${ago === 1 ? 'yesterday' : 'on ' + fmtDay(s.at)}: knees, ${s.mode === 'bike' ? 'Achilles' : 'shins'}, hips, back.</p>
    <div class="choices">
      <button class="choice green" data-act="morning" data-v="same"><b>Same or better</b><small>Nothing new</small></button>
      <button class="choice amber" data-act="morning" data-v="slightly"><b>A bit worse</b><small>Stiffer, achy</small></button>
      <button class="choice red" data-act="morning" data-v="clearly"><b>Clearly worse</b><small>Sore, painful</small></button>
    </div>
  </div>`;
}

const toggleHTML = (path, label, sub = '') => {
  const on = !!getPath(state, path);
  return `<button class="toggle" role="switch" aria-checked="${on}" data-act="toggle" data-path="${path}">
    <span><b>${label}</b>${sub ? `<small>${sub}</small>` : ''}</span><i></i></button>`;
};

const numField = (label, bind, value, unit, min, max, step) =>
  `<label class="field"><span>${label}</span><div class="inp"><input data-bind="${bind}" type="number" inputmode="decimal" min="${min}" max="${max}" step="${step}" value="${value ?? ''}"><em>${unit}</em></div></label>`;

// ---- views -----------------------------------------------------------------

function render() {
  if (!state.onboarded) {
    if (!$('#onboard')) showScreen(onboardHTML());
    return;
  }
  $('#view').innerHTML = view === 'progress' ? progressHTML() : view === 'settings' ? settingsHTML() : todayHTML();
  $$('#tabs [data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === view));
}

function todayHTML() {
  const now = Date.now();
  const lst = liftCtx(now);
  const first = liftFirst(lst);
  const c = cardioCtx(now, { afterLift: first || (isBike() && lst.liftedToday) });
  const { prog, rest } = c;
  const pending = state.sessions.find(needsMorning);
  const active = store.loadActive();
  const lpending = state.lifts.find(s => Lift.liftNeedsMorning(s) && daysBetween(s.at, now) >= 1);
  const cards = [];
  let block = '';

  if (active) {
    block = 'Log or discard your unfinished workout first.';
    cards.push(card('amber', active.kind === 'draft' ? 'Finish your check-in' : 'Unfinished workout',
      `From ${fmtDay(active.startedAt)}, ${fmtTime(active.startedAt)}. Log what you did so the plan stays accurate.`,
      `<button class="btn primary" data-act="recover-log">Log it</button><button class="btn ghost" data-act="recover-drop">Discard</button>`));
  }
  if (pending) {
    const ago = daysBetween(pending.at, now);
    if (ago >= 1) {
      block ||= 'Answer the morning check first.';
      cards.push(morningHTML(pending, ago));
    } else if (nounOf(pending) === c.noun) {
      block ||= `Your next ${c.noun} unlocks after tomorrow morning’s check-in.`;
      cards.push(card('info', 'Check in tomorrow morning', 'Open the app tomorrow and say how your body feels. That decides whether today counts as green.'));
    }
  }
  if (lpending) {
    block ||= 'Answer the back check first.';
    cards.push(backMorningHTML(lpending, daysBetween(lpending.at, now)));
  }
  if (lst.reds >= 2) cards.push(card('red', 'Two red back days in a row', 'Worth getting your back looked at by a physio. Lifts stay on reset days until your back check-ins settle.'));
  if (lst.painful >= 2) cards.push(card('red', 'Shoulders painful twice in a row', 'Worth getting your shoulders looked at by a physio. Presses and raises stay on the gentlest options for now.'));
  if (lst.phase2Ready) {
    cards.push(card('green', 'Phase 2 unlocked', 'Six weeks without a red back day. Ready for three upgrades: dumbbell Romanian deadlift, Bulgarian split squat and the 45° back extension? You can turn them off any time in Settings.',
      '<button class="btn primary" data-act="p2" data-v="1">Add them</button><button class="btn ghost" data-act="p2" data-v="0">Not now</button>'));
  }
  if (c.bike && !active) cards.push(swapHTML(cardioPick(now).swap));
  if (prog.goal) {
    cards.push(c.carry
      ? card('green', `10 rounds at ${fmtLoad(prog.load)}. Done.`, 'That’s about three quarters of your body weight for a full session. Keep it there, or go heavier when you want to: type the weight you used at the check-in and the plan follows.')
      : c.bike
      ? card('green', `Stage ${mach().stages.length}. Done.`, `${mach().goal}. ${mach().keepGoing}`)
      : card('green', '5K. Done.', 'Two green 5Ks in a row. Keep running stage 12 two or three times a week to hold onto it.'));
  }
  if (prog.reds >= 2) cards.push(card('red', 'Two red days in a row', 'Worth getting this looked at by a physio before you push on. The plan keeps you at an easier stage in the meantime.'));
  if (rest?.kind === 'red') {
    cards.push(card('red', 'Rest up', `Your last ${c.noun} was a red day. Take it easy until <b>${fmtDay(rest.until)}</b>. Walking is fine.`));
  } else if (rest?.kind === 'b2b' && !pending) {
    cards.push(card('info', 'Rest day', `You ran ${rest.since === 0 ? 'today' : 'yesterday'}. Leave a day between runs. Shins and Achilles need about 48 hours to recover.`));
  }
  if (prog.layoff) {
    cards.push(card('amber', 'Welcome back', `It’s been ${daysBetween(prog.lastT, now)} days since your last ${c.noun}, so you’ve stepped back one ${c.carry ? 'step' : 'stage'}. Easy does it.`));
  }
  if (installEvt && !isStandalone()) {
    cards.push(card('info', 'Put it on your home screen', 'Opens full-screen and works offline at the gym.', `<button class="btn primary" data-act="install">Install app</button>`));
  }

  return `
    ${headerHTML(fmtDay(now))}
    ${c.carry ? carryRoadHTML(prog) : roadHTML(prog.stage, prog.goal, c.bike)}
    ${cards.join('')}
    ${c.carry ? carryHeroHTML(c) : c.bike ? bikeHeroHTML(c) : runHeroHTML(c)}
    ${safeHTML(() => liftCardHTML(lst, block))}
    <div class="startbar">
      ${block ? `<p class="blocked">${block}</p>` : ''}
      <button class="start" data-act="start" ${block ? 'disabled' : ''}><span>Start</span><small>${c.carry ? `${first ? `Day ${lst.day}, then carries` : 'Farmer’s walks'} · ${c.totalMin} min` : first ? `Day ${lst.day}, then stage ${prog.stage} · ${c.totalMin} min` : `Stage ${prog.stage} · ${c.totalMin} min${lst.liftedToday ? '' : ` + Day ${lst.day}`}`}</small></button>
    </div>`;
}

function weekStart(t) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

const cardioSec = s => (s.mode === 'bike' ? s.workSec : s.runSec) || 0;

const sumOf = arr => ({
  n: arr.length,
  run: arr.reduce((a, s) => a + cardioSec(s), 0),
  km: arr.reduce((a, s) => a + (s.distKm || 0), 0),
  kcal: arr.reduce((a, s) => a + (s.kcal || 0), 0),
});

const MORNING_LABEL = { same: 'same or better', slightly: 'a bit worse', clearly: 'clearly worse' };

function cardioRowHTML(s) {
  const c = finalColor(s);
  const dot = c === 'pending' ? `pending ${s.prelim}` : c;
  const bike = s.mode === 'bike';
  const p = s.setPower || s.power;
  const detail = isCarry(s)
    ? `<p>Farmer’s walk · ${s.rounds} rounds at <b>${fmtLoad(s.load, s.units)}</b> each hand · ${Math.round(s.totalSec / 60)} min total${s.hr?.avg ? ` · ♥ ${s.hr.avg} average, ${s.hr.max} highest` : ''}${s.completed ? '' : ' · <b>stopped early</b>'}</p>`
    : bike
    ? `<p>${machOf(s).label} · ${Math.round(s.totalSec / 60)} min total${p && Bike.sessionUnit(s) !== 'feel' ? ` · steady ${fmtP(p, Bike.sessionUnit(s))}${s.setPower ? ' (setup)' : ''}` : ''}${s.completed ? '' : ' · <b>stopped early</b>'}</p>`
    : `<p>${fmtDist(s.distKm)} · ${Math.round((s.runSec + s.walkSec) / 60)} min total${s.completed ? '' : ' · <b>stopped early</b>'}</p>`;
  return `<details class="hist">
      <summary><i class="dot ${dot}"></i><span class="h-d">${fmtDay(s.at)}</span><span class="h-s">${bike ? machOf(s).name[0] : 'S'}${s.stage}</span><span class="h-r">${isCarry(s) ? `${s.rounds} × ${fmtLoad(s.load, s.units)}` : `${fmtMins(Math.round(cardioSec(s) / 6) * 6)}′ ${nounOf(s)}`}</span><span class="h-k">${s.kcal} kcal</span></summary>
      <div class="h-b">
        ${detail}
        <p>Pain ${s.pain}/10${s.where?.length ? ` (${s.where.map(esc).join(', ')})` : ''}${s.worseDuring ? ' · got worse' : ''}${s.limping ? ' · limping' : ''} · felt ${esc(s.effort)}</p>
        <p>Next morning: ${s.morning ? MORNING_LABEL[s.morning] : s.prelim === 'red' ? 'n/a' : 'not answered yet'}</p>
        ${s.notes ? `<p class="h-n">“${esc(s.notes)}”</p>` : ''}
        <button class="btn ghost small" data-act="del" data-id="${s.id}">Delete this ${nounOf(s)}</button>
      </div>
    </details>`;
}

function powerHTML(prog) {
  const unit = baseUnit();
  if (unit === 'feel') return '';
  const title = unit === 'level' ? 'Steady level' : 'Steady power';
  const u = unit === 'watts' ? 'W' : '';
  const ps = prog.powers || [];
  if (!ps.length) return `<section class="group"><h2>${title}</h2><p class="note">Your first ${baseMach().noun} sets it.</p></section>`;
  return `<section class="group"><h2>${title}</h2>
      <div class="plank">
        <div><small>Now</small><b>${prog.power}<i>${u}</i></b></div>
        <div><small>First ${baseMach().noun}</small><b>${ps[0].power}<i>${u}</i></b></div>
        <div><small>Change</small><b class="${prog.power > ps[0].power ? 'ok' : ''}">${prog.power >= ps[0].power ? '+' : ''}${prog.power - ps[0].power}<i>${u}</i></b></div>
      </div>
      ${ps.length > 1 ? `<div class="power-spark">${sparkSVG(ps.slice(-20).map(x => x.power))}</div>` : ''}
      <p class="note">${baseMach().hr ? 'Each climb starts at the level you logged last time. Your heart rate decides where you go from there.' : unit === 'level'
        ? `${baseMach().Nouns} that feel easy move you up a level once the next-morning check confirms them. Hard ones take a level off.`
        : `${baseMach().Nouns} that feel easy add 5 W once the next-morning check confirms them. Hard ones take 5 W off.`}</p>
    </section>`;
}

// Dec 19: floors per 1,000 heartbeats, climb by climb.
function climbHTML() {
  const pts = sortedCardio().filter(s => s.mode === 'bike' && s.machine === 'stairs').map(s => ({ s, v: Bike.floorsPerBeats(s) })).filter(p => p.v !== null);
  const z = Bike.hrZone(state.hr);
  const zoneLine = z ? `Your steady zone: <b>${z.low}–${z.high} bpm</b> (estimated max ${z.max}).` : 'Add your age in Settings to get your heart-rate zone.';
  if (!pts.length) return `<section class="group"><h2>Climbing fitness</h2><p class="note">Floors per 1,000 heartbeats. Log floors and heart rate after a climb and it starts here: the more you climb at the same heart rate, the fitter you are. ${zoneLine}</p></section>`;
  const first = pts[0], last = pts.at(-1), ch = Math.round((last.v - first.v) * 10) / 10;
  return `<section class="group"><h2>Climbing fitness</h2>
      <div class="plank">
        <div><small>Now</small><b>${last.v}</b></div>
        <div><small>First climb</small><b>${first.v}</b></div>
        <div><small>Change</small><b class="${ch > 0 ? 'ok' : ''}">${ch >= 0 ? '+' : ''}${ch}</b></div>
      </div>
      ${pts.length > 1 ? `<div class="power-spark">${sparkSVG(pts.slice(-20).map(p => p.v))}</div>` : ''}
      <p class="note">Floors per 1,000 heartbeats: it goes up when you climb more at the same heart rate. Last climb: <b>${last.s.floors}</b> floors at <b>${last.s.hr.avg}</b> bpm. ${zoneLine}</p>
    </section>`;
}

function progressHTML() {
  const now = Date.now();
  const bike = isBike();
  const prog = bike ? Bike.bikeProgression(state, now) : progression(state, now);
  const info = bike ? Bike.bikeStage(prog.stage, baseMach().key) : stageInfo(prog.stage);
  const list = [...state.sessions].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const isRide = x => x.mode === 'bike';

  const ws = weekStart(now);
  const weeks = [];
  for (let i = 7; i >= 0; i--) {
    const s = new Date(ws); s.setDate(s.getDate() - 7 * i);
    const e = new Date(s); e.setDate(e.getDate() + 7);
    const within = x => { const t = Date.parse(x.at); return t >= s.getTime() && t < e.getTime(); };
    const ins = list.filter(within);
    const runs = sumOf(ins.filter(x => !isRide(x)));
    const rides = sumOf(ins.filter(isRide));
    const lw = state.lifts.filter(within);
    weeks.push({ start: s.getTime(), runs, rides, lifts: lw.length, min: (bike ? rides : runs).run, kcal: runs.kcal + rides.kcal + lw.reduce((a, x) => a + (x.kcal || 0), 0) });
  }
  const cur = weeks[weeks.length - 1];
  const allRuns = sumOf(list.filter(x => !isRide(x)));
  const allRides = sumOf(list.filter(isRide));
  const liftKcalAll = state.lifts.reduce((a, x) => a + (x.kcal || 0), 0);
  const val = w => (chartMetric === 'kcal' ? w.kcal : Math.round(w.min / 60));
  const max = Math.max(1, ...weeks.map(val));
  const bars = weeks.map((w, i) => {
    const v = val(w);
    const label = new Date(w.start).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' });
    return `<div class="bar${i === weeks.length - 1 ? ' cur' : ''}"><span class="bv">${v || ''}</span><i style="--p:${v / max}"></i><span class="bl">${label}</span></div>`;
  }).join('');

  const planRows = (bike ? baseMach().stages : STAGES).map(s => {
    const cls = prog.goal || s.n < prog.stage ? 'done' : s.n === prog.stage ? 'now' : '';
    const mins = bike ? Math.round(Bike.bikeTotals(Bike.bikeSegments(s.n, baseMach().key)).totalSec / 60) : Math.round(planTotals(buildSegments(s.n, state.treadmill, units())).totalSec / 60);
    return `<li class="${cls}"><b>${s.n}</b><span>${esc(s.name)}</span><em>${mins} min</em></li>`;
  }).join('');

  const allParts = [
    allRides.n ? `<b>${allRides.n}</b> cardio ${allRides.n === 1 ? 'session' : 'sessions'} · <b>${Math.round(allRides.run / 60)}</b> min working` : '',
    allRuns.n ? `<b>${allRuns.n}</b> ${allRuns.n === 1 ? 'run' : 'runs'} · <b>${Math.round(allRuns.run / 60)}</b> min running · <b>${distVal(allRuns.km).toFixed(1)}</b> ${dUnit()}` : '',
    `<b>${state.lifts.length}</b> ${state.lifts.length === 1 ? 'lift' : 'lifts'}`,
    `<b>${(allRuns.kcal + allRides.kcal + liftKcalAll).toLocaleString()}</b> kcal`,
  ].filter(Boolean).join(' · ');

  return `
    ${headerHTML('Progress')}
    <section class="big-stage">
      <div class="bs-num">${prog.stage}<small>/${bike ? baseMach().stages.length : MAX_STAGE}</small></div>
      <div><span class="eyebrow">${bike ? `${baseMach().name} stage` : 'Current stage'}</span><p>${esc(info.name)}</p></div>
    </section>
    ${roadHTML(prog.stage, prog.goal, bike, baseMach())}
    <section class="group"><h2>This week</h2>
      <dl class="stats">
        ${bike
          ? `<div><dt>Cardio</dt><dd>${cur.rides.n}</dd></div><div><dt>Lifts</dt><dd>${cur.lifts}</dd></div><div><dt>Working</dt><dd>${Math.round(cur.rides.run / 60)}<small>min</small></dd></div>`
          : `<div><dt>Runs</dt><dd>${cur.runs.n}</dd></div><div><dt>Lifts</dt><dd>${cur.lifts}</dd></div><div><dt>Distance</dt><dd>${distVal(cur.runs.km).toFixed(1)}<small>${dUnit()}</small></dd></div>`}
        <div><dt>Burn</dt><dd>${cur.kcal}<small>kcal</small></dd></div>
      </dl>
    </section>
    ${bike && (state.bike.carries || state.sessions.some(isCarry)) ? safeHTML(carryProgressHTML) : ''}
    ${bike && baseMach().hr ? climbHTML() : ''}
    ${bike ? powerHTML(prog) : ''}
    <section class="group">
      <div class="gh"><h2>Last 8 weeks</h2>
        <div class="seg small">
          <button data-act="metric" data-v="kcal" aria-pressed="${chartMetric === 'kcal'}">kcal</button>
          <button data-act="metric" data-v="run" aria-pressed="${chartMetric === 'run'}">${bike ? 'cardio' : 'run'} min</button>
        </div>
      </div>
      <div class="chart">${bars}</div>
    </section>
    <section class="group"><h2>All time</h2>
      <p class="alltime">${allParts}</p>
    </section>
    <section class="group"><h2>Cardio history</h2>
      ${list.map(cardioRowHTML).join('') || `<p class="note">No ${bike ? baseMach().nouns : 'runs'} yet. Your first one will show up here.</p>`}
    </section>
    ${safeHTML(strengthHTML)}
    <section class="group"><h2>The ${bike ? baseMach().lc : 'run'} plan</h2>
      <p class="note">${bike
        ? baseMach().planNote
        : 'Every run starts with a 5-minute brisk walk. You move up after 2 green runs in a row, repeat on amber, and drop back one on red.'}</p>
      ${bike && prog.power ? `<p class="note">Your targets now, at every stage: ${TGT_ORDER.filter(z => baseMach().shown.includes(z)).map(z => `${Bike.ZONES[z].label.toLowerCase()} <b>${fmtP(Bike.zoneTarget(z, prog.power, baseUnit(), baseMach().key), baseUnit())}</b>`).join(' · ')}. They go up as your steady ${baseUnit() === 'level' ? 'level' : 'watts'} climb${baseUnit() === 'level' ? 's' : ''}.</p>` : ''}
      <ol class="planlist">${planRows}</ol>
    </section>`;
}

function bikeSettingsHTML() {
  const bp = Bike.bikeProgression(state);
  const unit = baseUnit(), U = Bike.UNITS[unit], m = baseMach();
  const seg = [['level', 'Levels'], ['watts', 'Watts'], ['feel', 'By feel']].filter(([v]) => (m.units || ['level', 'watts', 'feel']).includes(v))
    .map(([v, l]) => `<button data-act="bike-unit" data-v="${v}" aria-pressed="${unit === v}">${l}</button>`).join('');
  const help = {
    level: m.levelHelp,
    watts: m.wattsHelp,
    feel: m.feelHelp,
  }[unit];
  return `<section class="group"><h2>${m.name}</h2>
      <div class="field"><span>Targets in</span><div class="seg">${seg}</div><small>${help}</small></div>
      ${U ? `
      <label class="field"><span>${unit === 'level' ? 'Steady level' : 'Steady power'}</span>
        <div class="row power-row"><div class="inp"><input id="powerIn" type="number" inputmode="numeric" min="${U.min}" max="${U.max}" step="${U.step}" placeholder="Set on your first ${m.noun}" value="${bp.power ?? ''}"><em>${unit === 'level' ? 'level' : 'W'}</em></div>
        <button class="btn" data-act="power-set">Set</button></div></label>
      <button class="btn wide" data-act="power-redo">Redo the setup ${m.noun} next time</button>` : ''}
    </section>
    ${carrySettingsHTML()}
    ${m.hr ? hrSettingsHTML() : ''}`;
}

function carrySettingsHTML() {
  const p = Bike.bikeProgression(state, Date.now(), 'carry'), u = units();
  return `<section class="group"><h2>Farmer’s walks</h2>
      ${toggleHTML('bike.carries', 'Farmer’s walks on Days B and C', `Off = ${esc(baseMach().name)} every day`)}
      <label class="field"><span>Weight in each hand</span>
        <div class="row power-row"><div class="inp"><input id="loadIn" type="number" inputmode="decimal" min="${Bike.CARRY_MIN[u]}" max="${Bike.CARRY_MAX[u]}" step="${u === 'imperial' ? 5 : 2.5}" value="${round1(p.load)}"><em>${wUnit()}</em></div>
        <button class="btn" data-act="carry-load">Set</button></div>
        <small>Goes up by itself as sessions come back green. Goal: ${fmtLoad(p.L.goal)} each hand, about three quarters of your body weight in all.</small></label>
      <div class="field"><span>Rounds</span>
        <div class="seg">${Bike.CARRY_STAGES.map(s => `<button data-act="carry-stage" data-v="${s.n}" aria-pressed="${s.n === p.stage}">${s.rounds}</button>`).join('')}</div>
        <small>30 s walking, 30 s rest. Changing it by hand resets the green count.</small></div>
    </section>`;
}

// Weight per hand, session by session, and every step to the goal.
function carryProgressHTML() {
  const p = Bike.bikeProgression(state, Date.now(), 'carry');
  const first = p.loads[0]?.load ?? p.load, ch = round1(p.load - first);
  const steps = Bike.carryPlan(p.L);
  const now = Bike.carryAt(p, steps);
  const rows = steps.map((s, i) => `<li class="${p.goal || i < now ? 'done' : i === now ? 'now' : ''}"><b>${i + 1}</b><span>${Bike.bikeStage(s.stage, 'carry').rounds} rounds</span><em>${fmtLoad(s.load)} each hand</em></li>`).join('');
  return `<section class="group"><h2>Farmer’s walks</h2>
      <div class="plank">
        <div><small>Each hand</small><b>${round1(p.load)}<i>${wUnit()}</i></b></div>
        <div><small>Rounds</small><b>${Bike.bikeStage(p.stage, 'carry').rounds}</b></div>
        ${p.loads.length ? `<div><small>Since first</small><b class="${ch > 0 ? 'ok' : ''}">${ch >= 0 ? '+' : ''}${ch}<i>${wUnit()}</i></b></div>` : `<div><small>Goal</small><b>${round1(p.L.goal)}<i>${wUnit()}</i></b></div>`}
      </div>
      ${new Set(p.loads.map(x => x.load)).size > 1 ? `<div class="power-spark">${sparkSVG(p.loads.slice(-20).map(x => x.load))}</div>` : ''}
      <p class="note">${Bike.MACHINES.carry.planNote}</p>
      <ol class="planlist">${rows}</ol>
    </section>`;
}

function hrSettingsHTML() {
  const z = Bike.hrZone(state.hr);
  return `<section class="group"><h2>Heart rate</h2>
      ${numField('Age', 'hr.age', state.hr.age, 'years', 15, 90, 1)}
      <div class="field"><span>Steady zone</span>
        <div class="row hr-zone"><button class="btn" data-act="hr-shift" data-v="-5">− 5</button><b id="hrZone">${z ? `${z.low}–${z.high} bpm` : 'Add your age'}</b><button class="btn" data-act="hr-shift" data-v="5">+ 5</button></div>
        <small>Starts at 65–77% of your estimated max (208 − 0.7 × age), where you can just talk in full sentences. After each climb, your answer to “Could you talk in full sentences?” nudges it 5 beats.</small></div>
      <div class="field"><span>Armband</span><div id="hrStatus">${hrStatusHTML()}</div>
        <small>Any Bluetooth heart-rate armband, like the Polar Verity Sense, in Chrome on Android. Put it on, then connect here or on the climb screen. With your age and weight, climb calories come from your heart rate too.</small></div>
    </section>`;
}

function hrStatusHTML() {
  if (!Hr.supported()) return '<p class="note">This browser can’t connect to an armband. Chrome on Android can.</p>';
  if (!Hr.connected()) return '<button class="btn wide" data-act="hr-connect">♥ Connect armband</button>';
  const b = Hr.current();
  return `<p class="note">Connected: <b>${esc(Hr.deviceName())}</b>${b ? ` · ♥ <b>${b}</b> bpm` : ''}</p><button class="btn small" data-act="hr-off">Disconnect</button>`;
}

// Live heart rate on the climb screen and in Settings.
Hr.onChange(() => { hrUI(); const s = $('#hrStatus'); if (s) s.innerHTML = hrStatusHTML(); });

// "5 lifts and 1 cardio session"
const historyText = (lifts, sessions) => `${lifts} lift${lifts === 1 ? '' : 's'} and ${sessions} cardio session${sessions === 1 ? '' : 's'}`;

function cloudHTML() {
  const c = Sync.config();
  if (!c?.key) return `<section class="group"><h2>Cloud copy</h2>
      <p class="note">Off. Ask Claude for a setup link: it keeps a private copy of your rides, lifts and check-ins, so they survive a lost phone and Claude can track them.</p>
    </section>`;
  const when = c.last ? `${fmtDay(c.last)}, ${fmtTime(c.last)}` : 'not yet';
  const why = { offline: ' · it tries again when you’re back online', key: ' · the key was refused, ask Claude for a new link', failed: ' · it tries again shortly' }[c.error] || '';
  return `<section class="group"><h2>Cloud copy</h2>
      ${c.conflict
        ? `<p class="note warn">The cloud copy has more history than this phone: ${historyText(c.conflict.lifts, c.conflict.sessions)}, from ${fmtDay(c.conflict.savedAt)}. Copying is paused so nothing gets lost.</p>
      <div class="row"><button class="btn primary" data-act="cloud-restore">Restore from the cloud</button><button class="btn" data-act="cloud-force">Keep this phone’s data</button></div>`
        : `<p class="note">On. Last copied: <b>${when}</b>${why}. Only this phone and your PC have the key.</p>
      <div class="row"><button class="btn" data-act="cloud-now">Copy now</button><button class="btn" data-act="cloud-restore">Restore from the cloud</button></div>`}
      <button class="btn ghost wide" data-act="cloud-off">Turn off on this phone</button>
    </section>`;
}

function settingsHTML() {
  const a = state.audio, m = state.metronome, t = state.treadmill, L = limits();
  const bike = isBike();
  const prog = bike ? Bike.bikeProgression(state) : progression(state);
  return `
    ${headerHTML('Settings')}
    ${store.TEST ? `<section class="group"><h2>Test copy</h2>
      <p class="note">Nothing here touches your real Run Coach. Refresh to try new things with your latest real rides and lifts.</p>
      <button class="btn wide" data-act="test-refresh">Refresh from my real data</button>
    </section>` : ''}
    <section class="group"><h2>You</h2>
      <div class="seg">
        <button data-act="units" data-v="imperial" aria-pressed="${imp()}">mph · lb · mi</button>
        <button data-act="units" data-v="metric" aria-pressed="${!imp()}">km/h · kg · km</button>
      </div>
      ${numField('Weight', 'profile.weight', state.profile.weight, wUnit(), L.weight[0], L.weight[1], 0.1)}
      <p class="note">Only used for calorie estimates. Update it now and then.</p>
    </section>

    <section class="group"><h2>Cardio</h2>
      <div class="seg">
        <button data-act="cardio" data-v="stairs" aria-pressed="${bike && baseMach().key === 'stairs'}">Stairs</button>
        <button data-act="cardio" data-v="elliptical" aria-pressed="${bike && baseMach().key === 'elliptical'}">Elliptical</button>
        <button data-act="cardio" data-v="bike" aria-pressed="${bike && baseMach().key === 'bike'}">Bike</button>
        <button data-act="cardio" data-v="run" aria-pressed="${!bike}">Run</button>
      </div>
      <p class="note">Each plan keeps its own stage and history, so you can switch back any time.</p>
    </section>

    ${bike ? bikeSettingsHTML() : `<section class="group"><h2>Treadmill</h2>
      <div class="grid3">
        ${numField('Walk', 'treadmill.walkSpeed', t.walkSpeed, spUnit(), L.walk[0], L.walk[1], 0.1)}
        ${numField('Run', 'treadmill.runSpeed', t.runSpeed, spUnit(), L.run[0], L.run[1], 0.1)}
        ${numField('Incline', 'treadmill.incline', t.incline, '%', 0, 15, 0.5)}
      </div>
      <p class="note">0–1% incline is kindest to calves and Achilles. Stage 12’s length is worked out from your run speed.</p>
    </section>`}

    <section class="group"><h2>Sound</h2>
      <label class="field"><span>Cue volume <output id="volOut">${Math.round(a.volume * 100)}%</output></span>
        <input type="range" min="0" max="100" step="5" value="${Math.round(a.volume * 100)}" data-bind="audio.volume" data-scale="100" data-out="volOut"></label>
      <p class="note">A share of your phone’s media volume. Still too quiet? Turn the phone up.</p>
      <div class="field"><span>With music playing</span>
        <div class="seg">
          <button data-act="set" data-path="audio.style" data-v="duck" aria-pressed="${a.style === 'duck'}">Lower my music</button>
          <button data-act="set" data-path="audio.style" data-v="mix" aria-pressed="${a.style === 'mix'}">Play over it</button>
        </div>
        <small>If a cue ever stops your music instead of lowering it, switch to “Play over it”.</small>
      </div>
      ${toggleHTML('audio.voice', 'Voice cues', '“Run”, “Walk”, “One minute to go”')}
      ${toggleHTML('audio.beeps', 'Countdown beeps', '3-2-1 before every switch')}
      ${toggleHTML('audio.updates', '5-minute updates', 'On long runs: “Ten minutes”')}
      ${toggleHTML('audio.vibrate', 'Vibrate on switch', 'Two long buzzes = run, three short = walk')}
      <button class="btn wide" data-act="test-sound">▶&nbsp; Test sound</button>
    </section>

    ${bike ? '' : `<section class="group"><h2>Cadence metronome</h2>
      <p class="note">Slightly quicker, shorter steps take load off knees and hips. First find your natural rhythm, then set the tick about 5% faster.</p>

      <div class="howto">
        <span class="eyebrow">Find your natural rhythm</span>
        <ol>
          <li>Leave the metronome <b>off</b> and do a normal run.</li>
          <li>In any run block, when the big clock reads <b>2:00</b>, start counting every time your <b>right foot</b> lands. Stop when it reads <b>1:30</b>. That’s 30 seconds.</li>
          <li>Run as you normally would while you count. Don’t speed up your feet.</li>
          <li>After the run, type the number in below.</li>
        </ol>
      </div>
      <label class="field"><span>Right-foot landings in 30 seconds</span>
        <div class="inp"><input id="footCount" type="number" inputmode="numeric" min="25" max="55" step="1" placeholder="e.g. 38" value="${m.natural ? Math.round(m.natural / 4) : ''}"><em>landings</em></div></label>
      <div class="count-read" id="countRead">${countReadHTML(m.natural)}</div>

      ${toggleHTML('metronome.on', 'Metronome during runs')}
      <div class="field"><span>Plays during</span>
        <div class="seg">
          <button data-act="set" data-path="metronome.scope" data-v="first" aria-pressed="${m.scope === 'first'}">First run block</button>
          <button data-act="set" data-path="metronome.scope" data-v="all" aria-pressed="${m.scope === 'all'}">Every run block</button>
        </div>
        <small>Start with the first block for a week or two. Once the rhythm feels natural, switch to every block.</small>
      </div>
      <div class="bpm">
        <button class="btn round" data-act="bpm" data-d="-1" aria-label="Slower">−</button>
        <div><b id="bpmVal">${m.bpm}</b><small>steps / min</small><em id="bpmRel">${bpmRelHTML()}</em></div>
        <button class="btn round" data-act="bpm" data-d="1" aria-label="Faster">+</button>
      </div>
      <label class="field"><span>Metronome volume <output id="mvolOut">${Math.round(m.volume * 100)}%</output></span>
        <input type="range" min="0" max="100" step="5" value="${Math.round(m.volume * 100)}" data-bind="metronome.volume" data-scale="100" data-out="mvolOut"></label>
      <button class="btn wide" data-act="test-metro">▶&nbsp; Test metronome</button>
      <p class="note" style="margin-top:14px">Match your steps to the tick by making each step a little shorter. Let your foot land the way it normally does. Deliberately running on your toes strains the calves and Achilles. Stay within 10% of your natural rhythm.</p>
    </section>`}

    <section class="group"><h2>Lifting</h2>
      <div class="field"><span>Next lift day</span>
        <div class="seg">${Lift.ORDER.map(d => `<button data-act="lift-day" data-v="${d}" aria-pressed="${d === liftCtx().day}">Day ${d}</button>`).join('')}</div>
        <small>Normally automatic: A → B → C, picking up where you left off.</small></div>
      <div class="field"><span>Your limit for a whole gym visit</span>
        <div class="seg">${[60, 70, 80, 90].map(v => `<button data-act="set-num" data-path="lift.maxMin" data-v="${v}" aria-pressed="${maxMin() === v}">${v} min</button>`).join('')}</div>
        <small>Cardio, primer, lift and stretch together. Over it, the lift drops to 2 sets each, then the primer and stretches get shorter.</small></div>
      <div class="field"><span>Rest between sets</span>
        <div class="seg">${Lift.REST_CHOICES.map(v => `<button data-act="set-num" data-path="lift.rest" data-v="${v}" aria-pressed="${Lift.mainRest(state) === v}">${v} s</button>`).join('')}</div>
        <small>For the 3-set exercises. The 2-set ones rest 60 s, or 45 s if you pick 45. Leg press, rows and split squats always get at least 90 s. Skip rest any time.</small></div>
      ${toggleHTML('lift.balanceOn', 'Balance holds in rests', 'One foot for 30 s in the rests between upper-body sets, for your ankles on rough ground')}
      ${toggleHTML('lift.hipCare', 'Go easy on my outer hip', 'Leaves out the leg push-out machine and the figure-4 stretch. Turn it off once your hip has settled.')}
      ${Object.keys(state.lift.swaps).length ? `<button class="btn wide" data-act="swaps-reset">Undo my exercise swaps (${Object.keys(state.lift.swaps).length})</button>` : ''}
      <button class="btn wide" data-act="plank-redo">${state.lift.plankDue ? 'Side plank test is due next lift' : 'Side plank test next lift'}</button>
    </section>

    <section class="group"><h2>Plan</h2>
      <label class="field"><span>Current ${bike ? baseMach().lc : 'run'} stage</span>
        <select id="stageSel">${(bike ? baseMach().stages : STAGES).map(s => `<option value="${s.n}" ${s.n === prog.stage ? 'selected' : ''}>Stage ${s.n}: ${esc(s.name)}</option>`).join('')}</select>
        <small>Moving yourself by hand resets the green count.</small></label>
    </section>

    <section class="group"><h2>Add sets from Claude</h2>
      <p class="note">Did a link from Claude open in the wrong place? Copy the link and paste it here.</p>
      <label class="field"><input id="addCode" type="text" autocomplete="off" placeholder="Paste the link"></label>
      <button class="btn wide" data-act="add-paste">Add these sets</button>
    </section>

    ${cloudHTML()}

    <section class="group"><h2>Your data</h2>
      <p class="note">Your runs and lifts are stored only on this phone. Export a backup now and then, because clearing Chrome’s data would wipe them.</p>
      <div class="row"><button class="btn" data-act="export">Export backup</button><button class="btn" data-act="import">Import backup</button></div>
      <input type="file" id="importFile" accept="application/json,.json" hidden>
      <button class="btn danger wide" data-act="reset">Erase everything</button>
    </section>
    ${installEvt && !isStandalone() ? `<button class="btn primary wide" data-act="install">Install app</button>` : ''}
    <p class="foot">Run Coach version ${APP_VERSION}${store.TEST ? ' (test copy)' : ''} · calorie and distance numbers are estimates.<br>Not medical advice. If something keeps hurting, see a physio.</p>`;
}

function onboardHTML() {
  const t = state.treadmill;
  return `<div class="onboard">
    <div class="brand big">Run<i>/</i>Coach</div>
    <p class="lede">A run/walk coach built for one person: you. Set it up once. Everything stays on this phone.</p>
    <form id="onboard" class="form" autocomplete="off" novalidate>
      <fieldset><legend>Units</legend>
        <div class="seg">
          <label><input type="radio" name="units" value="imperial" ${imp() ? 'checked' : ''}><span>mph · lb · mi</span></label>
          <label><input type="radio" name="units" value="metric" ${imp() ? '' : 'checked'}><span>km/h · kg · km</span></label>
        </div>
      </fieldset>
      <label class="field"><span>Your weight</span>
        <div class="inp"><input name="weight" type="number" inputmode="decimal" step="0.1" placeholder="e.g. 180" value="${state.profile.weight ?? ''}"><em data-u="w">${wUnit()}</em></div>
        <small>Only used to estimate calories.</small></label>
      <div class="grid3">
        <label class="field"><span>Walk speed</span><div class="inp"><input name="walkSpeed" type="number" inputmode="decimal" step="0.1" value="${t.walkSpeed}"><em data-u="s">${spUnit()}</em></div></label>
        <label class="field"><span>Run speed</span><div class="inp"><input name="runSpeed" type="number" inputmode="decimal" step="0.1" value="${t.runSpeed}"><em data-u="s">${spUnit()}</em></div></label>
        <label class="field"><span>Incline</span><div class="inp"><input name="incline" type="number" inputmode="decimal" step="0.5" value="${t.incline}"><em>%</em></div></label>
      </div>
      <p class="note">Your usual treadmill settings. You can change them any time, even after a run.</p>
      <label class="field"><span>Start at</span>
        <select name="stage">${STAGES.map(s => `<option value="${s.n}" ${s.n === (state.startStage || 1) ? 'selected' : ''}>Stage ${s.n}: ${esc(s.name)}</option>`).join('')}</select>
        <small>Stage 1 is 5 × (run 3 / walk 2), which you can already do comfortably.</small></label>
      <button class="start inline" type="submit"><span>Let’s go</span></button>
    </form>
  </div>`;
}

// ---- workout ---------------------------------------------------------------

function workoutHTML() {
  return `<div class="wk" data-type="warmup">
    <div class="wk-flash"></div>
    <header class="wk-top">
      <div class="wk-id"><b>${wk.machine === 'carry' ? mach().label : `${wk.mode === 'bike' ? `${mach().label} · ` : ''}Stage ${wk.stage}`}</b><span id="wkEl">0:00</span></div>
      ${TIME_SCALE > 1 ? `<span class="wk-fast">×${TIME_SCALE} test</span>` : ''}
      <button class="wk-end" data-act="wk-end">End</button>
    </header>
    <div class="wk-main">
      <div class="wk-phase" id="wkPhase">Warm up</div>
      <div class="wk-target" id="wkTarget"></div>
      <div class="wk-hr" id="wkHr" ${wk.hr ? '' : 'hidden'}></div>
      <div class="wk-clock" id="wkClock"></div>
      <div class="wk-hint" id="wkHint"></div>
      <div class="wk-next" id="wkNext"></div>
    </div>
    <div class="wk-prof" id="wkProf"></div>
    <div class="wk-meta"><span id="wkLeft"></span><span id="wkMetro"></span><span id="wkKcal"></span></div>
    <div class="wk-ctrl">
      <button class="wk-btn hurt" data-act="wk-hurt"><i></i>Hurts</button>
      <button class="wk-btn main" data-act="wk-pause" id="wkPause">Pause</button>
      <button class="wk-btn" data-act="wk-skip">Skip ›</button>
    </div>
  </div>`;
}

function segHint(seg) {
  if (wk?.machine === 'carry') {
    const of = Bike.bikeStage(wk.stage, 'carry').rounds;
    if (seg.type === 'warmup') return 'Easy walk to warm up. Set your dumbbells on a bench or rack.';
    if (seg.type === 'ready') return 'Set your dumbbells on a bench or rack, not the floor. Ready now? Tap Skip.';
    return seg.type === 'carry' ? `Round <b>${seg.round} of ${of}</b><br>Stand tall · short steps · keep breathing`
      : `<b>${seg.round} of ${of}</b> done<br>Shake your hands out and breathe`;
  }
  if (wk?.mode === 'bike') {
    const z = Bike.zoneOf(seg.type);
    if (wk.zone && seg.type === 'steady') return `${wk.power ? `Start at <b>level ${wk.power}</b>, then change` : 'Pick a level and change'} it to stay in your zone. ${mach().zones.steady.talk}`;
    if (wk.setup && seg.type === 'steady') return wk.unit === 'level'
      ? 'Find your steady level: <b>breathing harder, still talking in short sentences</b>' + (mach().rpm ? `,${mach().rpm}` : '') + '. Remember the level.'
      : 'Find your steady effort: <b>breathing harder, still talking in short sentences</b>. Note the watts you settle on.';
    const w = zoneW(z, wk.power, wk.unit);
    const talk = mach().zones[z].talk;
    // A setup session has no steady value yet, so go by the one you just found.
    if (!w && wk.setup && wk.unit === 'watts' && z === 'hard') return `About <b>${Math.round((mach().zones.hard.pct - 1) * 100)}% more watts</b> than you held in the steady part · ${talk}`;
    if (!w && wk.setup && wk.unit === 'watts' && z === 'easy' && seg.type === 'easy') return `About <b>60%</b> of your steady watts · ${talk}`;
    if (w && seg.type === 'warmup') return `Start easy and build to about <b>${fmtP(warmTop(wk.power, wk.unit), wk.unit)}</b> by the end.`;
    return w ? `${wk.unit === 'level' && mach().rpm ? `${mach().rpm.trim()} · ` : ''}${talk}` : talk;
  }
  const t = state.treadmill;
  if (seg.fiveK) return `<b>${t.runSpeed} ${spUnit()}</b> · stop at <b>${imp() ? '3.11 mi' : '5.00 km'}</b> on the display, then tap Skip`;
  const sp = seg.type === 'run' ? t.runSpeed : t.walkSpeed;
  return `Treadmill <b>${sp} ${spUnit()}</b> · ${t.incline}% incline`;
}

const msToSec = o => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, Math.round(v / 1000)]));

async function startWorkout(c) {
  const segs = c.segs;
  const w = new Workout(segs, { scale: TIME_SCALE });
  wk = {
    w, mode: c.bike ? 'bike' : 'run', stage: c.prog.stage, segs, power: c.power || null, unit: c.unit || null, setup: !!c.setup,
    machine: c.bike ? mach().key : null, load: c.load ?? null,
    zone: c.zone || null, hr: c.bike && (mach().hr || mach().showHr) ? newHr() : null,
    startedAt: Date.now(), maxPain: 0, where: new Set(), endedForPain: false, col: -1, clock: '', snapAt: 0, timer: null,
  };
  w.on('cue', onCue);
  w.on('segment', onSegment);
  w.on('done', () => finishWorkout(true));
  showScreen(workoutHTML());
  requestWakeLock();
  if (wk.hr) { hrUI(); Hr.reconnect(); }
  history.pushState({ wk: 1 }, '');
  try { await Promise.race([audio.unlock(), new Promise(r => setTimeout(r, 1500))]); } catch {}
  if (!wk || wk.w !== w) return;
  w.start();
  updateWorkoutUI();
  wk.timer = setInterval(loop, 100);
}

function loop() {
  if (!wk) return;
  wk.w.tick();
  if (!wk) return;
  updateWorkoutUI();
  hrTick();
  if (Date.now() - wk.snapAt > 5000) {
    wk.snapAt = Date.now();
    store.saveActive(snapshot());
  }
}

// ---- heart rate (Dec 19) ----
const newHr = () => ({ sum: 0, sec: 0, ssum: 0, ssec: 0, inSec: 0, max: 0, last: Date.now(), hi: 0, lo: 0, cueAt: 0 });

// Under the big target: your heart rate now, or a button to connect.
function hrUI() {
  const el = $('#wkHr');
  if (!el || !wk?.hr) return;
  const bpm = Hr.current(), z = wk.zone;
  const steady = wk.segs[Math.min(wk.w.idx, wk.segs.length - 1)]?.type === 'steady';
  let key, html;
  // Farmer's walks don't steer by heart rate, so there it only shows when an armband is on.
  if (wk.machine === 'carry' && !Hr.connected()) { key = 'none'; html = ''; }
  else if (!Hr.supported()) { key = 'na'; html = '<small>No armband on this phone: go by the talk test.</small>'; }
  else if (!Hr.connected()) { key = 'off'; html = '<button class="btn wk-hrbtn" data-act="hr-connect">♥ Connect armband</button>'; }
  else if (!bpm) { key = 'wait'; html = '<span class="wk-bpm">♥ …</span><small>Waiting for your heart rate</small>'; }
  else {
    const where = !z || !steady ? '' : bpm > z.high ? 'high' : bpm < z.low ? 'low' : 'in';
    key = `${bpm}|${where}`;
    const say = { in: `In your zone · ${z?.low}–${z?.high}`, high: 'Above your zone · drop a level', low: 'Below your zone · up a level', '': 'bpm' }[where];
    html = `<span class="wk-bpm" data-z="${where}">♥ ${bpm}</span><small>${say}</small>`;
  }
  if (el.dataset.k !== key) { el.dataset.k = key; el.innerHTML = html; }
}

// Once a second: averages for the check-in, and a nudge if you drift out of
// your zone in the steady part (after 90 s, when your heart rate has
// settled; too high for 20 s or too low for 40 s; at most once a minute).
function hrTick() {
  const h = wk?.hr;
  if (!h) return;
  const now = Date.now(), dt = (now - h.last) / 1000;
  if (dt < 1) return;
  h.last = now;
  hrUI();
  const w = wk.w, bpm = Hr.current();
  if (!bpm || w.paused || !w.running || dt > 5) return;
  const i = Math.min(w.idx, wk.segs.length - 1);
  h.sum += bpm * dt; h.sec += dt; h.max = Math.max(h.max, bpm);
  if (wk.segs[i].type !== 'steady') { h.hi = h.lo = 0; return; }
  h.ssum += bpm * dt; h.ssec += dt;
  const z = wk.zone;
  if (!z) return;
  if (bpm >= z.low && bpm <= z.high) h.inSec += dt;
  if ((w.pos - w.bounds[i]) / 1000 < 90) return;
  h.hi = bpm > z.high ? h.hi + dt : 0;
  h.lo = bpm < z.low ? h.lo + dt : 0;
  if (now - h.cueAt < 60000 || (h.hi < 20 && h.lo < 40)) return;
  audio.say(h.hi >= 20 ? 'hrhigh' : 'hrlow');
  audio.vibrate([200, 100, 200]);
  h.cueAt = now; h.hi = h.lo = 0;
}

const hrSummary = (h, z) => (h && h.sec >= 30 ? {
  avg: Math.round(h.sum / h.sec), steady: h.ssec >= 30 ? Math.round(h.ssum / h.ssec) : null, max: Math.round(h.max),
  inPct: z && h.ssec >= 30 ? Math.round(h.inSec / h.ssec * 100) : null, armband: true,
} : null);

// Calories for a ride or climb (Dec 19): from your heart rate when there is
// one, else the machine's screen if you typed it in, else effort rates.
function bikeBurn(d, power) {
  if (isCarry(d)) return { kcal: Bike.carryKcal(d.byType, d.load, d.weight, d.units), from: 'effort' };
  const hk = d.hr?.avg ? Bike.hrKcal(d.hr.avg, d.totalSec, d.weight, d.units, state.hr.age) : null;
  if (hk !== null) return { kcal: hk, from: 'hr' };
  if (d.kcalBike != null) return { kcal: d.kcalBike, from: 'screen' };
  return { kcal: Bike.bikeKcal(d.byType, Bike.sessionUnit(d) === 'watts' ? power : null, d.weight, d.units, d.machine), from: 'effort' };
}

function snapshot() {
  const w = wk.w;
  return {
    kind: 'workout', mode: wk.mode, machine: wk.machine, load: wk.load, stage: wk.stage, segs: wk.segs, power: wk.power, unit: wk.unit, setup: wk.setup, startedAt: wk.startedAt,
    spent: { ...w.spent }, byType: { ...w.byType }, pos: w.pos, maxPain: wk.maxPain, where: [...wk.where], hr: wk.hr, zone: wk.zone,
  };
}

function updateWorkoutUI() {
  const root = $('.wk');
  if (!wk || !root) return;
  const w = wk.w;
  const i = Math.min(w.idx, w.segs.length - 1);
  const clock = fmtClock(w.bounds[i + 1] - w.pos);
  if (clock !== wk.clock) {
    wk.clock = clock;
    $('#wkClock').innerHTML = clock.split('').map(ch => (ch === ':' ? '<i>:</i>' : `<span>${ch}</span>`)).join('');
  }
  $('#wkEl').textContent = fmtElapsed(w.pos);
  $('#wkLeft').textContent = `${fmtClock(w.total - w.pos)} left`;
  const hh = wk.hr;
  const hk = wk.machine === 'carry' ? Bike.carryKcal(msToSec(w.byType), wk.load, state.profile.weight, units()) : hh && hh.sec >= 30 ? Bike.hrKcal(hh.sum / hh.sec, Object.values(msToSec(w.byType)).reduce((a, b) => a + b, 0), state.profile.weight, units(), state.hr.age) : null;
  const k = hk ?? (wk.mode === 'bike'
    ? Bike.bikeKcal(msToSec(w.byType), wk.unit === 'watts' ? wk.power : null, state.profile.weight, units(), mach().key)
    : sessionTotals({ runSec: w.spent.run / 1000, walkSec: w.spent.walk / 1000 }, state.treadmill, state.profile.weight, units()).kcal);
  $('#wkKcal').textContent = `${k} kcal`;
  const col = matrixCol(wk.segs, w.pos);
  if (col !== wk.col) {
    wk.col = col;
    $('#wkProf').innerHTML = matrixHTML(wk.segs, w.pos);
  }
  root.classList.toggle('paused', w.paused);
  $('#wkPause').textContent = w.paused ? 'Resume' : 'Pause';
}

function onSegment(i) {
  const root = $('.wk');
  if (!wk || !root) return;
  const seg = wk.segs[i];
  root.dataset.type = seg.type;
  root.classList.remove('flashing');
  void root.offsetWidth;
  root.classList.add('flashing');
  $('#wkPhase').textContent = seg.fiveK ? 'Run 5K' : TYPE_LABEL[seg.type];
  $('#wkTarget').textContent = segTarget(seg);
  $('#wkHint').innerHTML = segHint(seg);
  const nx = wk.segs[i + 1];
  const nxW = nx && wk.mode === 'bike' && wk.machine !== 'carry' ? zoneW(Bike.zoneOf(nx.type), wk.power, wk.unit) : null;
  $('#wkNext').textContent = nx ? `Next · ${TYPE_LABEL[nx.type]} ${fmtClock(nx.sec * 1000)}${nxW ? ` · ${fmtP(nxW, wk.unit)}` : ''}` : 'Last block';
  setTheme({ run: THEME.run, walk: THEME.walk, steady: THEME.steady, strong: THEME.strong, hard: THEME.hard, easy: THEME.ezone, carry: THEME.steady, rest: THEME.ezone }[seg.type] || THEME.easy);
  syncMetro();
}

// Phone locked or in your pocket mid-workout: the browser pauses the timer, but
// sound queued on the audio clock still plays (same trick as the lift rests).
// So every cue left goes on that clock, and comes off again when you look.
function queueWkCues() {
  const w = wk?.w;
  if (!w || wk.queued || w.paused || !w.running) return;
  const at = c => Date.now() + (c.at - w.pos) / TIME_SCALE;
  const name = c => (c.kind === 'countdown' ? (state.audio.beeps ? 'countdown' : null)
    : c.kind === 'done' ? (state.audio.voice ? 'done' : null)
    : c.kind === 'voice' && state.audio.voice && !(c.update && !state.audio.updates) ? c.clip : null);
  wk.queued = new Map();
  for (const c of w.cues.slice(w.ci)) {
    const n = name(c), h = n && audio.schedule(n, at(c));
    if (h) wk.queued.set(c, h);
  }
}

function unqueueWkCues() {
  if (!wk?.queued) return;
  for (const h of wk.queued.values()) if (Date.now() < h.at) audio.cancel(h);
  wk.queued = null;
}

function onCue(c) {
  if (wk?.queued?.has(c)) return;   // already played on the audio clock
  if (c.kind === 'countdown') audio.countdown();
  else if (c.kind === 'vibe') audio.vibrate(WORK_TYPES.includes(c.type) ? [400, 150, 400] : [150, 100, 150, 100, 150]);
  else if (c.kind === 'voice') {
    if (c.update && !state.audio.updates) return;
    audio.say(c.clip);
  } else if (c.kind === 'done') {
    audio.say('done');
    audio.vibrate([700]);
  }
}

function syncMetro() {
  const m = state.metronome;
  const idx = wk?.w.idx;
  const inScope = m.scope === 'all' || idx === wk?.segs.findIndex(s => s.type === 'run');
  const on = !!wk && m.on && inScope && !wk.w.paused && wk.w.running && wk.segs[idx]?.type === 'run';
  if (on) audio.metroStart(m.bpm);
  else audio.metroStop();
  const label = $('#wkMetro');
  if (label) label.textContent = on ? `♩ ${m.bpm}` : '';
}

async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
  } catch (e) {
    console.warn('Wake lock unavailable', e);
  }
}

function releaseWakeLock() {
  try { wakeLock?.release(); } catch {}
  wakeLock = null;
}

function draftFrom(x) {
  const runSec = Math.round(x.spent.run / 1000);
  const walkSec = Math.round(x.spent.walk / 1000);
  const plannedRunSec = x.segs.filter(s => s.type === 'run').reduce((a, s) => a + s.sec, 0);
  return {
    id: uid(),
    at: new Date(x.startedAt).toISOString(),
    endedAt: new Date().toISOString(),
    stage: x.stage,
    plannedSec: x.segs.reduce((a, s) => a + s.sec, 0),
    plannedRunSec,
    runSec,
    walkSec,
    completed: !x.endedForPain && runSec >= plannedRunSec * 0.9,
    endedForPain: !!x.endedForPain,
    pain: x.maxPain > 0 ? x.maxPain : null,
    where: x.where || [],
    worseDuring: false,
    limping: false,
    effort: null,
    notes: '',
    speeds: { ...state.treadmill },
    units: units(),
    weight: state.profile.weight,
  };
}

function bikeDraftFrom(x) {
  const byType = msToSec(x.byType);
  const machine = x.machine || baseMach().key;
  const carry = machine === 'carry';
  const workSec = Object.entries(byType).filter(([k]) => Bike.isWork(k)).reduce((a, [, v]) => a + v, 0);
  const plannedWorkSec = x.segs.filter(s => Bike.isWork(s.type)).reduce((a, s) => a + s.sec, 0);
  return {
    id: uid(),
    mode: 'bike',
    machine,
    ...(carry ? { load: x.load, target: x.load, rounds: Math.round((byType.carry || 0) / Bike.CARRY_ON), plannedRounds: x.segs.filter(s => s.type === 'carry').length } : {}),
    at: new Date(x.startedAt).toISOString(),
    endedAt: new Date().toISOString(),
    stage: x.stage,
    plannedSec: x.segs.reduce((a, s) => a + s.sec, 0),
    plannedWorkSec,
    workSec,
    totalSec: Object.values(byType).reduce((a, v) => a + v, 0),
    byType,
    completed: !x.endedForPain && workSec >= plannedWorkSec * 0.9,
    endedForPain: !!x.endedForPain,
    pain: x.maxPain > 0 ? x.maxPain : null,
    where: x.where || [],
    worseDuring: false,
    limping: false,
    effort: null,
    notes: '',
    power: x.power || null,
    setup: !!x.setup,
    setPower: null,
    hr: hrSummary(x.hr, x.zone),
    zone: x.zone ? { low: x.zone.low, high: x.zone.high } : null,
    floors: null,
    unit: x.unit || Bike.unitOf(state, machine),
    watts: (x.unit || Bike.unitOf(state, machine)) === 'watts',
    units: units(),
    weight: state.profile.weight,
  };
}

const checkinFor = d => (isCarry(d) ? carryCheckinHTML() : d.mode === 'bike' ? bikeCheckinHTML() : checkinHTML());

function finishWorkout(natural) {
  if (!wk) return;
  const w = wk.w;
  if (!natural) w.end();
  clearInterval(wk.timer);
  audio.metroStop();
  releaseWakeLock();
  const x = { machine: wk.machine, load: wk.load, stage: wk.stage, segs: wk.segs, startedAt: wk.startedAt, spent: w.spent, byType: w.byType, power: wk.power, unit: wk.unit, setup: wk.setup, maxPain: wk.maxPain, where: [...wk.where], endedForPain: wk.endedForPain, hr: wk.hr, zone: wk.zone };
  draft = wk.mode === 'bike' ? bikeDraftFrom(x) : draftFrom(x);
  wk = null;
  store.saveActive({ kind: 'draft', startedAt: draft.at, draft });
  if (history.state?.wk) history.back();
  closeSheet();
  setTheme(THEME.base);
  showScreen(checkinFor(draft));
}

function hurtHTML() {
  const p = hurt.pain;
  const bike = wk?.mode === 'bike';
  return `<h3>${wk?.machine === 'carry' ? 'Put the weights down' : bike ? 'Ease right off' : 'Slow to a walk'}</h3>
    <p>${bike ? mach().ease : 'Bring the treadmill down to walking speed.'} The timer is paused.</p>
    <span class="eyebrow">How bad is it right now?</span>
    <div class="painpad">${[...Array(11)].map((_, n) => `<button class="pp ${zone(n)}" data-act="hurt-pain" data-v="${n}" aria-pressed="${p === n}">${n}</button>`).join('')}</div>
    <span class="eyebrow">Where?</span>
    <div class="chips">${(wk?.machine === 'carry' ? CARRY_WHERE : WHERE).map(x => `<button class="chip" data-act="hurt-where" data-v="${x}" aria-pressed="${hurt.where.has(x)}">${x}</button>`).join('')}</div>
    ${p >= 5 ? `<p class="stop">That’s a red day. Stop here${bike ? '' : ', walk it off,'} and log it.</p>` : ''}
    ${p >= 3 && p < 5 ? `<p class="note warn">${bike ? mach().easeShort : 'Walk'} for a minute. If it settles, carry on. If it doesn’t, end it here.</p>` : ''}
    <div class="sheet-btns">
      ${p !== null && p < 5 ? '<button class="btn primary" data-act="hurt-resume">Carry on</button>' : ''}
      <button class="btn ${p >= 5 ? 'danger' : ''}" data-act="hurt-end" ${p === null ? 'disabled' : ''}>End workout</button>
    </div>`;
}

function recordHurt() {
  wk.maxPain = Math.max(wk.maxPain, hurt.pain);
  hurt.where.forEach(x => wk.where.add(x));
}

// ---- check-in & result -----------------------------------------------------

function checkinHTML() {
  const d = draft, L = limits();
  const tot = sessionTotals(d, d.speeds, d.weight, d.units);
  return `<div class="ci">
    <header class="ci-head">
      <span class="eyebrow">Stage ${d.stage} · ${fmtTime(d.at)}</span>
      <h1>How did that go?</h1>
      <dl class="stats">
        <div><dt>Time</dt><dd>${Math.round((d.runSec + d.walkSec) / 60)}<small>min</small></dd></div>
        <div><dt>Running</dt><dd>${fmtMins(Math.round(d.runSec / 6) * 6)}<small>min</small></dd></div>
        <div><dt>Burn</dt><dd id="ciK">${tot.kcal}<small>kcal</small></dd></div>
        <div><dt>Distance</dt><dd id="ciD">${distVal(tot.distKm).toFixed(2)}<small>${dUnit()}</small></dd></div>
      </dl>
      ${d.completed ? '' : '<p class="note warn" style="margin:14px 0 0">You stopped short, so this one can’t count as green. That’s fine.</p>'}
    </header>

    <section class="q"><h2>Worst pain during the run</h2>
      <p class="note">0 = nothing at all. Count any ache, not just “injury”.</p>
      <div class="painpad">${[...Array(11)].map((_, n) => `<button class="pp ${zone(n)}" data-act="ci-pain" data-v="${n}" aria-pressed="${d.pain === n}">${n}</button>`).join('')}</div>
      <div class="scale-key"><span class="g">0–2 fine</span><span class="a">3–4 careful</span><span class="r">5+ stop</span></div>
    </section>

    <section class="q" id="ciWhere" ${d.pain ? '' : 'hidden'}><h2>Where?</h2>
      <div class="chips">${WHERE.map(x => `<button class="chip" data-act="ci-where" data-v="${x}" aria-pressed="${d.where.includes(x)}">${x}</button>`).join('')}</div>
      <div class="chips flags">
        <button class="chip" data-act="ci-flag" data-v="worseDuring" aria-pressed="${d.worseDuring}">Got worse as I kept going</button>
        <button class="chip" data-act="ci-flag" data-v="limping" aria-pressed="${d.limping}">Limping or changed my stride</button>
      </div>
    </section>

    <section class="q"><h2>How hard did it feel?</h2>
      <div class="choices">
        <button class="choice" data-act="ci-effort" data-v="easy" aria-pressed="${d.effort === 'easy'}"><b>Easy</b><small>Could chat in full sentences</small></button>
        <button class="choice" data-act="ci-effort" data-v="ok" aria-pressed="${d.effort === 'ok'}"><b>OK</b><small>Short sentences</small></button>
        <button class="choice" data-act="ci-effort" data-v="hard" aria-pressed="${d.effort === 'hard'}"><b>Hard</b><small>A few words at a time</small></button>
      </div>
    </section>

    <details class="q more"><summary>Different treadmill numbers today?</summary>
      <div class="grid3">
        <label class="field"><span>Walk</span><div class="inp"><input id="ciWalk" type="number" inputmode="decimal" min="${L.walk[0]}" max="${L.walk[1]}" step="0.1" value="${d.speeds.walkSpeed}"><em>${spUnit()}</em></div></label>
        <label class="field"><span>Run</span><div class="inp"><input id="ciRun" type="number" inputmode="decimal" min="${L.run[0]}" max="${L.run[1]}" step="0.1" value="${d.speeds.runSpeed}"><em>${spUnit()}</em></div></label>
        <label class="field"><span>Incline</span><div class="inp"><input id="ciInc" type="number" inputmode="decimal" min="0" max="15" step="0.5" value="${d.speeds.incline}"><em>%</em></div></label>
      </div>
      <label class="check"><input type="checkbox" id="ciKeep" checked> Use these next time too</label>
    </details>

    <section class="q"><h2>Notes <small>optional</small></h2>
      <textarea id="ciNotes" rows="2" maxlength="500" placeholder="Left knee twinge at minute 12, new shoes…">${esc(d.notes)}</textarea>
    </section>

    <button class="start inline" data-act="ci-save"><span>Save</span></button>
  </div>`;
}

function carryCheckinHTML() {
  const d = draft, u = d.units;
  return `<div class="ci">
    <header class="ci-head">
      <span class="eyebrow">Farmer’s walk · ${fmtTime(d.at)}</span>
      <h1>How did that go?</h1>
      <dl class="stats">
        <div><dt>Time</dt><dd>${Math.round(d.totalSec / 60)}<small>min</small></dd></div>
        <div><dt>Rounds</dt><dd>${d.rounds}<small>/${d.plannedRounds}</small></dd></div>
        <div><dt>Burn</dt><dd id="ciK">${bikeBurn(d).kcal}<small>kcal</small></dd></div>
        ${d.hr?.avg ? `<div><dt>Heart</dt><dd>${d.hr.avg}<small>bpm</small></dd></div>` : ''}
      </dl>
      ${d.completed ? '' : '<p class="note warn" style="margin:14px 0 0">You stopped short, so this one can’t count as green. That’s fine.</p>'}
    </header>

    <section class="q"><h2>Weight in each hand</h2>
      <p class="note">What you really carried. Your next session builds on it.</p>
      <div class="inp ci-w"><input id="ciLoad" type="number" inputmode="decimal" min="${Bike.CARRY_MIN[u]}" max="${Bike.CARRY_MAX[u]}" step="0.5" value="${round1(d.load)}"><em>${u === 'imperial' ? 'lb' : 'kg'}</em></div>
    </section>

    <section class="q"><h2>How was your grip?</h2>
      <div class="choices">
${[['easy', 'Easy', 'Could have gone heavier'], ['ok', 'Held on', 'Every round, start to finish'], ['hard', 'Gave out', 'Put them down early']].map(([v, t, s]) => `        <button class="choice" data-act="ci-effort" data-v="${v}" aria-pressed="${d.effort === v}"><b>${t}</b><small>${s}</small></button>`).join('\n')}
      </div>
    </section>

    <section class="q"><h2>Worst pain during it</h2>
      <p class="note">0 = nothing at all. Count any ache: back, shoulders, hips, knees. Tired forearms don’t count.</p>
      <div class="painpad">${[...Array(11)].map((_, n) => `<button class="pp ${zone(n)}" data-act="ci-pain" data-v="${n}" aria-pressed="${d.pain === n}">${n}</button>`).join('')}</div>
      <div class="scale-key"><span class="g">0–2 fine</span><span class="a">3–4 careful</span><span class="r">5+ stop</span></div>
    </section>

    <section class="q" id="ciWhere" ${d.pain ? '' : 'hidden'}><h2>Where?</h2>
      <div class="chips">${CARRY_WHERE.map(x => `<button class="chip" data-act="ci-where" data-v="${x}" aria-pressed="${d.where.includes(x)}">${x}</button>`).join('')}</div>
      <div class="chips flags">
        <button class="chip" data-act="ci-flag" data-v="worseDuring" aria-pressed="${d.worseDuring}">Got worse as I kept going</button>
      </div>
    </section>

    <section class="q"><h2>Notes <small>optional</small></h2>
      <textarea id="ciNotes" rows="2" maxlength="500" placeholder="${Bike.MACHINES.carry.notesHint}">${esc(d.notes)}</textarea>
    </section>

    <button class="start inline" data-act="ci-save"><span>Save</span></button>
  </div>`;
}

const loadOk = (v, u) => v >= Bike.CARRY_MIN[u] && v <= Bike.CARRY_MAX[u];

function saveCarry(d) {
  const el = $('#ciLoad'), v = Number(el.value);
  if (el.value === '' || !loadOk(v, d.units)) return toast(`Enter the weight in each hand, ${Bike.CARRY_MIN[d.units]} to ${Bike.CARRY_MAX[d.units]}`);
  d.load = v;
  d.notes = $('#ciNotes').value.trim().slice(0, 500);
  if (d.pain === 0) { d.where = []; d.worseDuring = false; }
  const burn = bikeBurn(d);
  d.kcal = burn.kcal; d.kcalFrom = burn.from;
  d.prelim = prelimColor(d);
  const before = Bike.bikeProgression(state, Date.now(), 'carry');
  state.sessions.push(d);
  persist();
  store.clearActive();
  draft = null;
  afterLiftDay = null;
  showScreen(carryResultHTML(d, before));
}

function carryResultHTML(s, before) {
  const c = s.prelim;
  const sim = JSON.parse(JSON.stringify(state));
  if (c !== 'red') sim.sessions.find(x => x.id === s.id).morning = 'same';
  const after = Bike.bikeProgression(sim, Date.now(), 'carry');
  const next = `<b>${carryName(after)}</b>`;
  let title, body;
  if (c === 'green') {
    title = 'Green';
    if (after.goal && !before.goal) body = 'If tomorrow morning feels normal, that’s two full sessions at your goal weight. <b>Goal reached.</b>';
    else if (after.goal) body = 'Another full session at your goal weight. Tomorrow morning’s check-in confirms it.';
    else if (after.streak === 0) body = `If you feel normal tomorrow morning, you move up to ${next}.`;
    else body = `Every round held. Tomorrow morning’s check-in confirms it, then one more green moves you up to <b>${carryName(after.up || after)}</b>.`;
  } else if (c === 'amber') {
    title = 'Amber';
    const why = !s.completed ? 'You stopped before the last round. ' : s.pain >= 3 ? `Pain reached ${s.pain}/10. ` : 'Your grip gave out. ';
    body = `${why}Next time you repeat ${next}. That’s the plan working, not a setback.`;
  } else {
    title = 'Red';
    body = `Take 2 days off farmer’s walks. Easy walking is fine. Next time drops back to ${next}. If the pain lasts more than a few days or gets worse, get it checked by a physio.`;
  }
  return `<div class="result ${c}">
    <div class="orb"></div>
    <span class="eyebrow">Farmer’s walk logged</span>
    <h1>${title}</h1>
    <p>${body}</p>
    <dl class="stats">
      <div><dt>Rounds</dt><dd>${s.rounds}</dd></div>
      <div><dt>Each hand</dt><dd>${round1(s.load)}<small>${s.units === 'imperial' ? 'lb' : 'kg'}</small></dd></div>
      <div><dt>Burn</dt><dd>${s.kcal}<small>kcal</small></dd></div>
      <div><dt>Pain</dt><dd>${s.pain}<small>/10</small></dd></div>
    </dl>
    ${afterRunHTML()}
  </div>`;
}

function bikeCheckinHTML() {
  const d = draft;
  const unit = Bike.sessionUnit(d), U = Bike.UNITS[unit];
  const p = d.setPower || d.power;
  const kcal = bikeBurn(d, p).kcal;
  const m = machOf(d);
  // The StairMaster asks for the level every time: your next climb starts there.
  const needW = (d.setup || m.hr) && !!U;
  const eff = m.hr
    ? { h: 'Could you talk in full sentences?', easy: ['Easily', 'Could have climbed harder'], ok: ['Just', 'Full sentences, breathing hard'], hard: ['No', 'Only a few words at a time'] }
    : { h: 'How did the targets feel?', easy: ['Easy', 'Could have pushed harder'], ok: ['About right', 'Hard but doable'], hard: ['Hard', 'Struggled to hold them'] };
  return `<div class="ci">
    <header class="ci-head">
      <span class="eyebrow">${m.label} · stage ${d.stage} · ${fmtTime(d.at)}</span>
      <h1>How did that go?</h1>
      <dl class="stats">
        <div><dt>Time</dt><dd>${Math.round(d.totalSec / 60)}<small>min</small></dd></div>
        <div><dt>Working</dt><dd>${fmtMins(Math.round(d.workSec / 6) * 6)}<small>min</small></dd></div>
        <div><dt>Burn</dt><dd id="ciK">${kcal}<small>kcal</small></dd></div>
        ${m.hr ? '' : steadyStat(p, unit)}
      </dl>
      ${d.completed ? '' : '<p class="note warn" style="margin:14px 0 0">You stopped short, so this one can’t count as green. That’s fine.</p>'}
    </header>

    ${needW ? `<section class="q"><h2>${m.hr ? 'Level you climbed at' : `Your steady ${unit === 'level' ? 'level' : 'watts'}`}</h2>
      <p class="note">${unit === 'level' ? m.levelNote : m.wattsNote}${m.hr ? '' : ' Every target from now on is set from this.'}</p>
      <div class="inp ci-w"><input id="ciW" type="number" inputmode="numeric" min="${U.min}" max="${U.max}" step="${U.step}" placeholder="${unit === 'level' ? 'e.g. 11' : m.wattsEg}" value="${d.setPower ?? (m.hr ? d.power ?? '' : '')}"><em>${unit === 'level' ? 'level' : 'W'}</em></div>
    </section>` : ''}

    ${m.hr ? `<section class="q"><h2>Floors climbed</h2>
      <p class="note">From the StairMaster’s screen at the end. With your heart rate, it shows your climbing fitness.</p>
      <div class="inp ci-w"><input id="ciFloors" type="number" inputmode="numeric" min="1" max="400" step="1" placeholder="e.g. 45" value="${d.floors ?? ''}"><em>floors</em></div>
    </section>
    <section class="q"><h2>Average heart rate</h2>
      <p class="note">${d.hr?.armband ? `From your armband${d.hr.inPct !== null ? `: ${d.hr.inPct}% of the steady climb in your zone` : ''}, highest ${d.hr.max}.` : 'From your armband or watch. Leave it blank if you don’t have one yet.'}</p>
      <div class="inp ci-w"><input id="ciHr" type="number" inputmode="numeric" min="60" max="220" step="1" placeholder="e.g. 125" value="${d.hr?.avg ?? ''}"><em>bpm</em></div>
    </section>` : ''}

    ${m.hr && d.hr?.armband ? '' : `<section class="q"><h2>Calories on the ${m.lc}’s screen <small>optional</small></h2>
      <p class="note">${m.calNote}</p>
      <div class="inp ci-w"><input id="ciCal" type="number" inputmode="numeric" min="10" max="2000" step="1" placeholder="e.g. 250" value="${d.kcalBike ?? ''}"><em>kcal</em></div>
    </section>`}

    <section class="q"><h2>Worst pain during the ${m.noun}</h2>
      <p class="note">0 = nothing at all. Count any ache: knees, Achilles, hips, back.</p>
      <div class="painpad">${[...Array(11)].map((_, n) => `<button class="pp ${zone(n)}" data-act="ci-pain" data-v="${n}" aria-pressed="${d.pain === n}">${n}</button>`).join('')}</div>
      <div class="scale-key"><span class="g">0–2 fine</span><span class="a">3–4 careful</span><span class="r">5+ stop</span></div>
    </section>

    <section class="q" id="ciWhere" ${d.pain ? '' : 'hidden'}><h2>Where?</h2>
      <div class="chips">${WHERE.map(x => `<button class="chip" data-act="ci-where" data-v="${x}" aria-pressed="${d.where.includes(x)}">${x}</button>`).join('')}</div>
      <div class="chips flags">
        <button class="chip" data-act="ci-flag" data-v="worseDuring" aria-pressed="${d.worseDuring}">Got worse as I kept going</button>
      </div>
    </section>

    <section class="q"><h2>${eff.h}</h2>
      <div class="choices">
${['easy', 'ok', 'hard'].map(v => `        <button class="choice" data-act="ci-effort" data-v="${v}" aria-pressed="${d.effort === v}"><b>${eff[v][0]}</b><small>${eff[v][1]}</small></button>`).join('\n')}
      </div>
    </section>

    <section class="q"><h2>Notes <small>optional</small></h2>
      <textarea id="ciNotes" rows="2" maxlength="500" placeholder="${m.notesHint}">${esc(d.notes)}</textarea>
    </section>

    <button class="start inline" data-act="ci-save"><span>Save</span></button>
  </div>`;
}

function bikeResultHTML(s, before) {
  const c = s.prelim;
  const unit = Bike.sessionUnit(s);
  const m = machOf(s), top = m.stages.length;
  let title, body;
  if (c === 'green') {
    const sim = JSON.parse(JSON.stringify(state));
    sim.sessions.find(x => x.id === s.id).morning = 'same';
    const after = Bike.bikeProgression(sim, Date.now(), m.key);
    title = 'Green';
    if (after.goal && !before.goal) body = `If tomorrow morning feels normal, that’s your second green ${m.noun} at stage ${top}. <b>Goal reached.</b>`;
    else if (after.stage > before.stage) body = `If you feel normal tomorrow morning, you move up to <b>Stage ${after.stage}: ${esc(Bike.bikeStage(after.stage, m.key).name)}</b>.`;
    else body = 'Pain-free and on target. Tomorrow morning’s check-in confirms it, then one more green moves you up.';
    if (s.setPower) body += m.hr ? ` Your next ${m.noun} starts at <b>${fmtP(s.setPower, unit)}</b>.` : ` Your ${STEADY_WORD[unit]} is set at <b>${fmtP(s.setPower, unit)}</b>.`;
    else if (after.power && before.power && after.power > before.power) body += ` It felt easy, so your ${STEADY_WORD[unit]} goes up to <b>${fmtP(after.power, unit)}</b> once that’s confirmed.`;
  } else if (c === 'amber') {
    title = 'Amber';
    const why = !s.completed ? `You stopped short of the full ${m.noun}. ` : s.pain >= 3 ? `Pain reached ${s.pain}/10. ` : s.effort === 'hard' ? (m.hr ? 'You couldn’t talk in full sentences. ' : 'The targets felt hard. ') : '';
    body = `${why}You’ll repeat Stage ${s.stage} next time.${s.effort === 'hard' && !s.setPower && Bike.UNITS[unit] ? ` Your targets ease off ${unit === 'level' ? 'one level' : '5 W'} once tomorrow’s check is in.` : ''} That’s the plan working, not a setback.`;
    if (s.setPower) body += m.hr ? ` Your next ${m.noun} starts at <b>${fmtP(s.setPower, unit)}</b>.` : ` Your ${STEADY_WORD[unit]} is set at <b>${fmtP(s.setPower, unit)}</b>.`;
  } else {
    title = 'Red';
    body = `Take 2 days off the ${m.lc}. Walking is fine. Your next ${m.noun} drops back to <b>Stage ${Math.max(1, s.stage - 1)}</b>. If the pain lasts more than a few days or gets worse, get it checked by a physio.`;
  }
  const p = s.setPower || s.power;
  if (s.zoneMoved) { const z = Bike.hrZone(state.hr); body += ` Your heart-rate zone moves ${s.zoneMoved > 0 ? 'up' : 'down'} to <b>${z.low}–${z.high}</b>.`; }
  const fpb = m.hr ? Bike.floorsPerBeats(s) : null;
  if (fpb !== null) body += ` Climbing fitness: <b>${fpb}</b> floors per 1,000 heartbeats.`;
  return `<div class="result ${c}">
    <div class="orb"></div>
    <span class="eyebrow">${m.label} · stage ${s.stage} logged</span>
    <h1>${title}</h1>
    <p>${body}</p>
    <dl class="stats">
      ${m.hr ? `<div><dt>Floors</dt><dd>${s.floors ?? '–'}</dd></div><div><dt>Heart</dt><dd>${s.hr?.avg ?? '–'}<small>${s.hr?.avg ? 'bpm' : ''}</small></dd></div>`
        : `<div><dt>Working</dt><dd>${fmtMins(Math.round(s.workSec / 6) * 6)}<small>min</small></dd></div>`}
      <div><dt>Burn</dt><dd>${s.kcal}<small>kcal</small></dd></div>
      <div><dt>Pain</dt><dd>${s.pain}<small>/10</small></dd></div>
      ${m.hr ? '' : steadyStat(p, unit)}
    </dl>
    ${afterRunHTML()}
  </div>`;
}

function resultHTML(s, before) {
  const c = s.prelim;
  let title, body;
  if (c === 'green') {
    const sim = JSON.parse(JSON.stringify(state));
    sim.sessions.find(x => x.id === s.id).morning = 'same';
    const after = progression(sim);
    title = 'Green';
    if (after.goal && !before.goal) body = 'If tomorrow morning feels normal, that’s your second green 5K in a row. <b>Goal reached.</b>';
    else if (after.stage > before.stage) body = `If you feel normal tomorrow morning, you move up to <b>Stage ${after.stage}: ${esc(stageInfo(after.stage).name)}</b>.`;
    else if (before.stage === MAX_STAGE) body = 'Another comfortable run at the top stage. Tomorrow morning’s check-in confirms it.';
    else body = 'Comfortable and pain-free. Tomorrow morning’s check-in confirms it, then one more green moves you up.';
  } else if (c === 'amber') {
    title = 'Amber';
    const why = !s.completed ? 'You stopped short of the full session. ' : s.pain >= 3 ? `Pain reached ${s.pain}/10. ` : s.effort === 'hard' ? 'It felt hard. ' : '';
    body = `${why}You’ll repeat Stage ${s.stage} next time. That’s the plan working, not a setback.`;
  } else {
    title = 'Red';
    body = `Take 2–3 days off running. Walking is fine. Your next run drops back to <b>Stage ${Math.max(1, s.stage - 1)}</b>. If the pain lasts more than a few days or gets worse, get it checked by a physio.`;
  }
  return `<div class="result ${c}">
    <div class="orb"></div>
    <span class="eyebrow">Stage ${s.stage} logged</span>
    <h1>${title}</h1>
    <p>${body}</p>
    <dl class="stats">
      <div><dt>Running</dt><dd>${fmtMins(Math.round(s.runSec / 6) * 6)}<small>min</small></dd></div>
      <div><dt>Distance</dt><dd>${distVal(s.distKm).toFixed(2)}<small>${dUnit()}</small></dd></div>
      <div><dt>Burn</dt><dd>${s.kcal}<small>kcal</small></dd></div>
      <div><dt>Pain</dt><dd>${s.pain}<small>/10</small></dd></div>
    </dl>
    ${afterRunHTML()}
  </div>`;
}

function celebrate(stage, bike = false, key = machKey(), carry = null) {
  const mach = () => Bike.MACHINES[key];
  if (carry) {
    openSheet(`<div class="celebrate">
      <span class="eyebrow">${carry.goal ? 'Goal reached' : 'Moving up'}</span>
      <div class="cel-num">${carry.more ? `${Bike.bikeStage(carry.stage, 'carry').rounds} rounds` : fmtLoad(carry.load)}</div>
      <p>${carry.goal ? `Two full sessions: ${carryName(carry)}` : carryName(carry)}</p>
      ${matrixHTML(Bike.bikeSegments(carry.stage, 'carry', { afterLift: true }))}
      <button class="btn primary wide" data-act="sheet-close">Let’s go</button>
    </div>`);
  } else if (stage) {
    openSheet(`<div class="celebrate">
      <span class="eyebrow">Unlocked</span>
      <div class="cel-num">Stage ${stage}</div>
      <p>${esc(bike ? Bike.bikeStage(stage, mach().key).name : stageInfo(stage).name)}</p>
      ${matrixHTML(bike ? Bike.bikeSegments(stage, mach().key) : buildSegments(stage, state.treadmill, units()))}
      <button class="btn primary wide" data-act="sheet-close">Let’s go</button>
    </div>`);
  } else {
    openSheet(`<div class="celebrate">
      <span class="eyebrow">Goal reached</span>
      <div class="cel-num">${bike ? '★' : '5K'}</div>
      <p>${bike ? `${mach().goal}. Pain-free.` : 'Two green 5Ks in a row. Comfortable, and pain-free.'}</p>
      <button class="btn primary wide" data-act="sheet-close">Nice</button>
    </div>`);
  }
  audio.vibrate([120, 80, 120, 80, 300]);
}

// ---- strength ----------------------------------------------------------------

const LEG_PAIN = ['Knee', 'Shin', 'Calf / Achilles', 'Hip'];
const STEP_LABEL = { ready: 'Get ready', hold: 'Hold', relax: 'Relax', rest: 'Rest', stretch: 'Stretch', manual: 'Your pace', test: 'As long as you can', warm: 'Warm up' };
const SIDE_LABEL = { left: 'Left side', right: 'Right side' };
const SHOULDER_TEXT = { fine: 'fine', sore: 'a bit sore', painful: 'painful' };
const MORNING_TEXT = { same: 'same or better', slightly: 'a bit worse', clearly: 'clearly worse' };

let ls = null;         // lift session in progress, or a stretch-only routine
let guide = null;      // primer / stretch step timer
let restT = null;      // rest between rounds
let lsTimer = null;
let tw = null;         // "something's tweaking" sheet state
let addPack = null;    // sets from a link, waiting for you to confirm

const exName = id => EX[id]?.name ?? id;
const isLevel = id => EX[id].kind === 'level';
const fmtW = (id, w) => (w === null || w === undefined ? '?' : isLevel(id) ? `notch ${w}` : `${w} ${wUnit()}`);
const fmtLeft = s => (s.rir === null || s.rir === undefined ? '' : ` · ${s.rir}${s.rir >= 4 ? '+' : ''} RIR`);
const fmtSet = (id, s) => (EX[id].kind === 'reps' ? `${s.reps}` : EX[id].kind === 'carry' ? fmtW(id, s.w) : isLevel(id) ? `${s.reps} @ notch ${s.w}` : `${s.w} × ${s.reps}`) + fmtLeft(s);
const exShort = id => JUMP_NAME[id] ?? exName(id);
const sortedCardio = () => [...state.sessions].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
const activeItems = b => b.items.filter(i => !ls.skipped.includes(i.ex));
const stepsMin = steps => Math.round(Lift.stepsSeconds(steps) / 60);

function liftCtx(now = Date.now()) {
  const st = Lift.liftStatus(state, now);
  const r = sortedCardio().at(-1);
  st.legsRest = !!r && finalColor(r) === 'red' && (r.where || []).some(w => LEG_PAIN.includes(w));
  st.legsRestAfter = nounOf(r);
  // A red farmer's walk that hurt your back or shoulders counts for the next lift too.
  if (isCarry(r) && finalColor(r) === 'red' && Date.parse(r.at) > (st.lastT ?? 0)) {
    if ((r.where || []).includes('Back')) st.reset = true;
    if ((r.where || []).includes('Shoulder')) st.shoulders = 'painful';
  }
  if (store.TEST) st.liftedToday = false;   // so a lift you logged today can't block trying new things
  return st;
}

// Your whole gym visit has to fit your limit (70 min by default). If it
// wouldn't, the lift drops to 2 sets each, then the primer and stretches get
// shorter. Never fewer exercises.
const CHANGE_MIN = 3;   // off the bike, water, over to the mat
const maxMin = () => state.lift.maxMin || 70;

// Nov 30: on elliptical and bike days you lift first, while you're fresh, then
// do the cardio: warm-up, primer, lift, stretch, cardio. Fat loss is the same
// either way, and you have more left for the weights. Runs still go first.
function liftFirst(st) {
  return isBike() && !st.liftedToday && !store.loadLift();
}

function liftPlanFor(st, withRun, { first = false } = {}) {
  const ride = withRun ? cardioCtx(Date.now(), { afterLift: first }).totalMin : 0;
  let pick = null;
  for (const o of [{ trim: false, short: false }, { trim: true, short: false }, { trim: true, short: true }]) {
    const plan = Lift.buildLift(state, st, { trim: o.trim, noLegs: st.legsRest });
    const primer = stepsMin(Lift.primerSteps({ weak: st.weak, test: st.plankDue, warm: !withRun || first, short: o.short }));
    const hip = { hip: !!state.lift.hipCare };
    const stretch = stepsMin(o.short ? Lift.runStretchSteps(hip) : Lift.dayStretchSteps(st.day, st.weak, hip));
    const lift = Lift.liftMinutes(plan);
    const total = ride + (withRun ? CHANGE_MIN : 0) + primer + lift + stretch;
    pick = { ...o, plan, ride, primer, lift, stretch, total, first, over: total > maxMin() };
    if (!pick.over) break;
  }
  return pick;
}

function backMorningHTML(s, ago) {
  return `<div class="card morning">
    <span class="eyebrow">Back check</span>
    <h3>How’s your back this morning?</h3>
    <p>Compared with before your lift ${ago === 1 ? 'yesterday' : 'on ' + fmtDay(s.at)}.</p>
    <div class="choices">
      <button class="choice green" data-act="lmorning" data-v="same"><b>Same or better</b><small>Usual stiffness</small></button>
      <button class="choice amber" data-act="lmorning" data-v="slightly"><b>Stiffer</b><small>Tighter than usual</small></button>
      <button class="choice red" data-act="lmorning" data-v="clearly"><b>Sore</b><small>Clearly worse</small></button>
    </div>
  </div>`;
}

// A bug in the lift card must never take the run screen down with it.
function safeHTML(fn) {
  try {
    return fn();
  } catch (e) {
    console.error(e);
    return card('red', 'Lift card error', 'Something went wrong showing today’s lift. Your runs are unaffected.');
  }
}

function liftCardHTML(st, block) {
  const saved = store.loadLift();
  if (saved) {
    return card('amber', 'Unfinished lift', `Day ${saved.day} from ${fmtTime(saved.startedAt)}. Pick up where you left off, or check in with what you did.`,
      `<button class="btn primary" data-act="lift-resume">Resume</button><button class="btn" data-act="lift-recover-ci">Check in</button><button class="btn ghost" data-act="lift-drop">Discard</button>`);
  }
  if (st.liftedToday) {
    const c = Lift.liftFinal(st.last);
    return `<section class="lift-card done"><span class="eyebrow">Lift · Day ${st.last.day}</span><h2>Done today</h2>
      <p>${(st.last.sets || []).length} sets · back ${st.last.back}/10${c === 'pending' ? ' · back check tomorrow morning' : ` · ${c}`}</p></section>`;
  }
  const fit = liftPlanFor(st, true, { first: liftFirst(st) });
  const { trim, plan } = fit;
  const rows = plan.blocks.map((b, i) => `<li class="${b.optional ? 'opt' : ''}"><span class="lk">${b.optional ? '+' : i + 1}</span><span>${b.items.map(it => esc(exName(it.ex))).join(' <i>+</i> ')}${b.same ? ' <i>· same machine</i>' : ''}</span><em>${b.optional ? 'if time' : `${b.sets} sets`}</em></li>`).join('');
  const notes = [];
  if (st.reset) notes.push('<b class="r">Back reset day.</b> The primer plus seated, back-supported machines only.');
  else if (st.amber) notes.push('<b class="a">Amber back.</b> No weight increases on lifts that load your back.');
  if (st.shoulders === 'painful') notes.push('<b class="r">Shoulders painful.</b> Presses and raises swapped for the gentlest options.');
  else if (st.shoulders === 'sore') notes.push('<b class="a">Shoulders a bit sore.</b> No weight increases on presses and raises.');
  if (st.legsRest) notes.push(`<b class="a">Legs resting</b> after your red ${st.legsRestAfter}. Upper body only.`);
  if (state.lift.hipCare && Lift.DAY_LIST(st.day).some(t => t.ex === 'hipabd')) notes.push('<b>Outer hip:</b> no leg push-out for now. Settings › Lifting turns it back on.');
  if (st.plankDue) notes.push('<b>Side plank test</b> in today’s primer.');
  const setup = plan.blocks.flatMap(b => b.items).filter(i => Lift.target(state, i.ex, st).setup).length;
  if (setup) notes.push(`<b>Setup:</b> you’ll pick starting weights for ${setup} exercise${setup > 1 ? 's' : ''}.`);
  if (st.early) notes.push('First 2 weeks: finish every set with about 3 reps left in the tank.');
  if (fit.over) notes.push(`<b class="a">About ${fit.total} min, over your ${maxMin()}.</b> Even trimmed, today’s long ${isBike() ? mach().noun : 'run'} plus a lift doesn’t fit. Running low? Do the ${isBike() ? mach().noun : 'run'} today and the lift tomorrow.`);
  else if (fit.short) notes.push(`Trimmed to fit your ${maxMin()} min: 2 sets each, and a shorter primer and stretch.`);
  else if (trim) notes.push(`Trimmed to fit your ${maxMin()} min: 2 sets each.`);
  const days = Lift.ORDER.map(d => `<button data-act="lift-day" data-v="${d}" aria-pressed="${d === st.day}">${d}</button>`).join('');
  return `<section class="lift-card">
    <div class="hero-top"><span class="eyebrow">Lift · Day ${st.day}</span><div class="daypick" role="group" aria-label="Lift day">${days}</div></div>
    <ol class="lift-list">${rows}</ol>
    <p class="lift-meta">${fit.first
      ? `Warm-up and primer ${fit.primer} + lift ${fit.lift} + stretch ${fit.stretch} + ${CHANGE_MIN} between + ${mach().lc} ${fit.ride} ≈ <b>${fit.total} min</b> total`
      : `${isBike() ? mach().label : 'Run'} ${fit.ride} + primer ${fit.primer} + lift ${fit.lift} + stretch ${fit.stretch} + ${CHANGE_MIN} between ≈ <b>${fit.total} min</b> total`}</p>
    ${notes.length ? `<ul class="lift-notes">${notes.map(n => `<li>${n}</li>`).join('')}</ul>` : ''}
    <div class="lift-only${fit.first ? ' two' : ''}"><button class="btn" data-act="lift-only" ${block ? 'disabled' : ''}>Lift only</button>${fit.first
      ? `<button class="btn" data-act="cardio-only" ${block ? 'disabled' : ''}>${esc(mach().label)} only</button>`
      : ''}<small>${!isBike() ? 'Starts with 5 min on the bike. Has leg work, so leave 48 h before your next run.'
      : fit.first ? `Start does the lift first, then the ${esc(mach().lc)}.` : mach().liftOnly}</small></div>
  </section>`;
}

function afterRunHTML() {
  const st = liftCtx();
  if (st.liftedToday || store.loadLift()) return '<button class="start inline" data-act="result-done"><span>Done</span></button>';
  return `<button class="start inline lift-go" data-act="lift-go"><span>Lift</span><small>Day ${st.day} · primer, lift, stretch</small></button>
    <div class="row after-run"><button class="btn" data-act="run-stretch">Stretch · ${stepsMin(Lift.runStretchSteps({ hip: !!state.lift.hipCare }))} min</button><button class="btn ghost" data-act="result-done">Done for today</button></div>`;
}

// -- session ---------------------------------------------------------------------

function saveLs() {
  if (ls && ls.kind !== 'stretch') store.saveLift(ls);
}

function startLsLoop() {
  clearInterval(lsTimer);
  lsTimer = setInterval(lsLoop, 200);
}

function stopLsLoop() {
  clearInterval(lsTimer);
  lsTimer = null;
}

function lsLoop() {
  if (!ls) return stopLsLoop();
  const el = $('#lsEl');
  if (el) el.textContent = fmtElapsed(Date.now() - ls.startedAt);
  if (guide) {
    guide.tick();
    const c = guide && $('#gdClock');
    if (c) c.textContent = clockText();
  }
  if (restT) restTick();
}

function startLift(withRun, { first = false } = {}) {
  const st = liftCtx();
  const { trim, short, plan } = liftPlanFor(st, withRun, { first });
  if (!plan.blocks.length) return toast('Nothing safe to lift today. Rest up.');
  const targets = {};
  for (const b of plan.blocks) for (const i of b.items) targets[i.ex] = Lift.target(state, i.ex, st);
  ls = {
    id: uid(), day: plan.day, withRun, warm: !withRun || first, cardioAfter: first, startedAt: Date.now(), plan, trim, short, noLegs: !!st.legsRest, reset: st.reset,
    st: { backColor: st.backColor, shoulders: st.shoulders }, early: st.early,
    phase: 'primer', ptr: { b: 0, r: 0, k: 0 }, sets: [], skipped: [], setupList: [], tweak: null,
    primer: false, cooldown: false, test: st.plankDue ? {} : null, weak: st.weak, targets, next: {}, cur: null, ci: null,
  };
  history.pushState({ ls: 1 }, '');
  requestWakeLock();
  startLsLoop();
  startGuide('primer');
}

function startGuide(phase) {
  const steps = phase === 'primer' ? Lift.primerSteps({ weak: ls.weak, test: !!ls.test, warm: ls.warm, short: !!ls.short })
    : ls.kind === 'stretch' || ls.short ? Lift.runStretchSteps({ hip: !!state.lift.hipCare }) : Lift.dayStretchSteps(ls.day, ls.weak, { hip: !!state.lift.hipCare });
  ls.phase = phase;
  restT = null;
  guide = new Guide(steps, { scale: TIME_SCALE });
  guide.on('step', st => {
    if (st.voice) audio.say(st.voice);
    if (['hold', 'stretch', 'warm'].includes(st.kind)) audio.vibrate([180]);
    showScreen(guideHTML());
  });
  guide.on('beep', () => audio.countdown());
  guide.on('cap', st => finishTest(st.side));
  guide.on('done', () => phaseDone(phase));
  saveLs();
  guide.start();
}

function phaseDone(phase) {
  guide = null;
  if (ls.kind === 'stretch') return finishRunStretch();
  if (phase === 'primer') {
    ls.primer = true;
    ls.phase = 'lift';
    saveLs();
    return showLift();
  }
  ls.cooldown = true;
  toCheckin();
}

function finishTest(side) {
  if (guide?.step?.kind !== 'test') return;
  ls.test[side] = Math.max(1, Math.round(guide.up / 1000));
  audio.vibrate([300]);
  if (ls.test.left && ls.test.right) {
    state.planks.push({ at: new Date().toISOString(), left: ls.test.left, right: ls.test.right });
    state.lift.plankDue = false;
    persist();
    ls.weak = Lift.weakSide(state);
    toast(`Left ${ls.test.left} s · right ${ls.test.right} s · gap ${Lift.plankGap(state.planks.at(-1))}%`, 4500);
  }
  guide.next();
}

function finishRunStretch() {
  guide = null;
  stopLsLoop();
  releaseWakeLock();
  ls = null;
  hideScreen();
  view = 'today';
  render();
  toast('Stretched. Nice work.');
}

function clockText() {
  const st = guide?.step;
  if (!st || st.kind === 'manual') return '';
  return st.kind === 'test' ? fmtElapsed(guide.up) : fmtClock(guide.left);
}

const lsTopHTML = title => `<header class="ls-top">
    <div class="wk-id"><b>${esc(title)}</b><span id="lsEl">${fmtElapsed(Date.now() - ls.startedAt)}</span></div>
    ${TIME_SCALE > 1 ? `<span class="wk-fast">×${TIME_SCALE} test</span>` : ''}
    <button class="wk-end" data-act="ls-end">${ls.kind === 'stretch' ? 'Stop' : 'End'}</button>
  </header>`;

function guideHTML() {
  const st = guide.step;
  const info = Lift.stepInfo(st);
  const title = ls.phase === 'primer' ? (st.kind === 'warm' ? 'Warm-up' : 'Primer') : 'Stretch';
  const ctrl = st.kind === 'test' ? '<button class="wk-btn main" data-act="gd-stop">Stop</button>'
    : st.kind === 'manual' ? '<button class="wk-btn main" data-act="gd-next">Done ✓</button>'
    : `<button class="wk-btn" data-act="gd-pause" id="gdPause">${guide.paused ? 'Resume' : 'Pause'}</button><button class="wk-btn" data-act="gd-next">Next ›</button>`;
  return `<div class="ls gd k-${st.kind}${guide.paused ? ' paused' : ''}">
    ${lsTopHTML(title)}
    <div class="gd-bar"><i style="width:${Math.round(guide.i / guide.steps.length * 100)}%"></i></div>
    <div class="gd-main">
      ${info.fig ? `<div class="gd-fig">${figure(info.fig)}</div>` : ''}
      <span class="eyebrow">${esc(st.side ? SIDE_LABEL[st.side] : st.kind === 'test' ? 'Side plank test' : title)}</span>
      <h1>${esc(info.name)}</h1>
      <div class="gd-row"><span class="gd-state">${STEP_LABEL[st.kind]}</span><span class="gd-clock" id="gdClock">${clockText()}</span></div>
      ${st.label ? `<p class="gd-label">${esc(st.label)}</p>` : ''}
      ${st.kind === 'test' ? '<p class="gd-label">Stop when your form starts to slip, or at any back discomfort. Caps at 90 s.</p>' : ''}
      <p class="gd-cue">${esc(info.cue)}</p>
      <p class="why"><b>Why it’s good for you:</b> ${esc(info.why)}</p>
    </div>
    <div class="ls-ctrl">${ctrl}</div>
    <button class="ls-skip" data-act="ls-skip-part">Skip ${ls.phase === 'primer' ? 'the primer' : 'the stretches'} ›</button>
    ${ls.phase === 'cooldown' ? '<button class="ls-skip" data-act="ls-back-lift">‹ Back to exercises</button>' : ''}
  </div>`;
}

// -- lifting ---------------------------------------------------------------------

function curItem() {
  const b = ls.plan.blocks[ls.ptr.b];
  const items = activeItems(b);
  return { b, items, item: items[ls.ptr.k] };
}

function setDefaults(ex) {
  const t = ls.targets[ex] || {};
  const nx = ls.next[ex];
  const last = t.last?.[ls.ptr.r] || t.last?.at(-1);
  const w = EX[ex].kind === 'reps' ? null : nx?.w ?? t.w ?? null;
  let reps = nx?.reps ?? (t.setup ? 10 : (t.change === 'same' || t.change === 'reps') && last ? last.reps : EX[ex].reps[0]);
  if (EX[ex].kind === 'carry') reps = 1;
  return { w, reps };
}

function syncCur() {
  if (!ls?.cur) return;
  const w = $('#ls_w'), r = $('#ls_r');
  if (w) ls.cur.w = w.value === '' ? null : parseFloat(w.value);
  if (r) ls.cur.reps = r.value === '' ? null : parseInt(r.value, 10);
}

const restOf = b => b.rest ?? Lift.mainRest(state);

// You can do exercises in any order: tap one in the list to do it now, or put
// a busy machine off until later. Sets done so far always pick up where you left off.
const doneOf = ex => ls.sets.filter(s => s.ex === ex).length;
const blockDone = b => activeItems(b).every(i => doneOf(i.ex) >= b.sets);
const laterList = () => (ls.later ||= []);
const isOpen = (b, bi) => activeItems(b).length > 0 && !blockDone(b) && !laterList().includes(bi);

// The next exercise to do after `from`, in plan order (wrapping round), then
// anything you put off for later. `skip` leaves one exercise out (the one you're finishing).
function nextOpen(from, skip = -1) {
  const bs = ls.plan.blocks, n = bs.length;
  for (let j = 1; j <= n; j++) {
    const bi = (from + j) % n;
    if (bi !== skip && isOpen(bs[bi], bi)) return bi;
  }
  for (const bi of laterList()) if (bi !== skip && activeItems(bs[bi]).length && !blockDone(bs[bi])) return bi;
  return -1;
}

function nextLabel() {
  const p = ls.ptr, b = ls.plan.blocks[p.b];
  if (doneOf(curItem().item.ex) + 1 < b.sets) return `Then rest ${restOf(b)} s`;
  const ni = nextOpen(p.b, p.b);
  return ni >= 0 ? `Then: ${exName(activeItems(ls.plan.blocks[ni])[0].ex)}` : 'Then stretch';
}

// Where "no extra set" takes you.
function leaveLabel() {
  const ni = nextOpen(ls.ptr.b, ls.ptr.b);
  return ni >= 0 ? `on to ${exShort(activeItems(ls.plan.blocks[ni])[0].ex)}` : 'on to the stretches';
}

// Move to exercise bi (or to the stretches when bi is -1).
function goTo(bi, restSec) {
  ls.cur = null;
  if (bi < 0) {
    saveLs();
    return startGuide('cooldown');
  }
  const b = ls.plan.blocks[bi];
  ls.ptr = { b: bi, k: 0, r: doneOf(activeItems(b)[0].ex) };
  ls.later = laterList().filter(x => x !== bi);
  saveLs();
  if (b.optional && !ls.optAsked) return askOptional();
  startRest(Math.min(restSec, 60));
}

// Under the weight box: 'lb', or how to load it ('42.5 + 5 lb').
function loadLabel(ex, w) {
  const p = Lift.loadParts(ex, w, units());
  return p ? `${p.pin} + ${p.add} ${wUnit()}` : wUnit();
}

const stepperHTML = (k, label, v, unit) => `<div class="stp"><span>${label}</span>
  <div class="stp-row">
    <button class="stp-b" data-act="ls-step" data-k="${k}" data-d="-1" aria-label="Less">−</button>
    <input id="ls_${k}" type="number" inputmode="decimal" step="any" min="0" value="${v ?? ''}" placeholder="?">
    <button class="stp-b" data-act="ls-step" data-k="${k}" data-d="1" aria-label="More">+</button>
  </div>${unit ? `<em>${unit}</em>` : ''}</div>`;

// Every exercise, always at the top of the screen. Tap one to do it now.
function jumpHTML() {
  return `<nav class="jump" aria-label="Exercises">
    <p>Machine busy? Tap any exercise to do it now.</p>
    <div class="jump-row">${ls.plan.blocks.map((b, bi) => b.items.map(it => {
    const done = doneOf(it.ex);
    const skipped = ls.skipped.includes(it.ex);
    const complete = done >= b.sets && !skipped;
    const tag = skipped ? 'skipped' : laterList().includes(bi) ? 'later' : complete ? '✓' : done ? `${done}/${b.sets}` : '';
    return `<button class="jump-c${bi === ls.ptr.b ? ' now' : ''}${complete ? ' fin' : ''}${skipped ? ' skip' : ''}" data-act="ls-goto" data-b="${bi}">${esc(exShort(it.ex))}${tag ? `<em>${tag}</em>` : ''}</button>`;
  }).join('')).join('')}</div>
  </nav>`;
}

// What you did last time and what to do today, right under the exercise name.
const TIP_WHY = {
  left4: 'You had 4 or more left, so up a step.',
  top: 'Top of the range with reps to spare, so up a step.',
  same: 'Right where you want to be: same weight.',
  empty: 'Nothing left in the tank, so down a step to stay at 1–3 left.',
  low: 'You ran out below the range, so down a step.',
  stay: 'Nothing left, but the next one down is too light. Same weight, stop a rep sooner.',
};

// After a set: what to try on this one, and why.
function tipHTML(ex, tip, held) {
  const s = tip.from;
  const why = tip.why === 'held' ? `Same weight: no increases while your ${held} ${held === 'shoulders' ? 'are' : 'is'} flagged.` : tip.why === 'reps' ? `Strong set. ${fmtW(ex, tip.nextW)} is a big jump, so add reps here first.` : TIP_WHY[tip.why];
  return `<small class="coach-why">Set ${s.r + 1}: ${esc(fmtSet(ex, s))}. ${esc(why)}</small>`;
}

function coachHTML(ex, b, tgt, tipTgt) {
  const t = ls.targets[ex] || {};
  const e = EX[ex];
  const today = ls.sets.filter(s => s.ex === ex).map(s => fmtSet(ex, s));
  const weights = (t.last || []).map(s => s.w);
  const held = e.press && ls.st.shoulders !== 'fine' ? 'shoulders' : 'back';
  const why = e.kind === 'reps' || e.kind === 'carry' || t.setup ? '' : {
    up: t.easy ? 'You had 4 or more reps left, so up a step.' : 'You hit the top of the range, so up a step.',
    best: 'Based on your best set last time.',
    mixed: `You moved between ${Math.min(...weights)} and ${Math.max(...weights)}. This should hold for ${b.sets === 2 ? 'both' : `all ${b.sets}`} sets.`,
    down: 'You ran out below the range, so down a step.',
    held: `Held there for your ${held}.`,
    same: 'Same weight. Try for one more rep.',
    reps: `Next up is ${fmtW(ex, t.nextW)}, a big jump. Get ${t.goal} reps on every set first.`,
  }[t.change] || '';
  // After the first set, only the matching set from last time, so Done stays on screen.
  const i = t.last ? Math.min(ls.ptr.r, t.last.length - 1) : 0;
  const lastSets = t.last ? (today.length ? [t.last[i]] : t.last) : null;
  return `<div class="coach">
    <div class="coach-row"><span class="coach-k">Last time${today.length && t.last ? `, set ${i + 1}` : ''}${t.lastAt ? ` · ${fmtDay(t.lastAt)}` : ''}</span>
      <p class="coach-sets">${lastSets ? lastSets.map(s => esc(fmtSet(ex, s))).join('<br>') : 'Nothing yet. This is your first time.'}</p></div>
    ${tipTgt ? `<div class="coach-row now"><span class="coach-k">Try this set</span>
      <p class="ex-target">${tipTgt}</p>${tipHTML(ex, ls.tips[ex], held)}</div>`
      : `<div class="coach-row now"><span class="coach-k">Today I’d do</span>
      <p class="ex-target">${tgt}</p>${why ? `<small class="coach-why">${esc(why)}</small>` : ''}</div>`}
    ${today.length && !tipTgt ? `<div class="coach-row"><span class="coach-k">Done so far</span><p class="coach-sets">${today.map(esc).join(', ')}</p></div>` : ''}
  </div>`;
}

function liftHTML() {
  const { b, item } = curItem();
  const ex = item.ex, e = EX[ex], t = ls.targets[ex] || {};
  ls.cur ||= setDefaults(ex);
  const [lo, hi] = e.reps;
  const range = e.kind === 'carry' ? '30–40 m each hand' : `${lo}–${t.goal || hi} reps${e.perSide ? ' each side' : ''}${e.tempo ? `, ${e.tempo}` : ''}`;
  const extraTrip = e.kind === 'carry' && ls.weak ? ` + 1 extra trip with the weight in your ${ls.weak === 'left' ? 'right' : 'left'} hand` : '';
  let tgt;
  if (t.setup && e.kind === 'carry') tgt = `<b>Setup:</b> pick a dumbbell you can carry 30–40 m standing tall, without leaning. ${b.sets} trips each hand${extraTrip}.`;
  else if (t.setup) tgt = '<b>Setup:</b> pick a weight you think you could lift about 12 times, and do 10. You’ll rate it after.';
  else if (e.kind === 'reps') tgt = `Each set: <b>${range}</b>`;
  else {
    const arrow = { up: ' <span class="up">↑</span>', best: ' <span class="up">↑</span>', down: ' <span class="dn">↓</span>' }[t.change] || '';
    tgt = `<b>${fmtW(ex, t.w)}${e.dir === -1 && !isLevel(ex) ? ' of help' : ''}</b>${arrow} × <b>${range}</b>${extraTrip}`;
  }
  const tip = doneOf(ex) ? ls.tips?.[ex] : null;
  const tipArrow = tip ? { left4: ' <span class="up">↑</span>', top: ' <span class="up">↑</span>', empty: ' <span class="dn">↓</span>', low: ' <span class="dn">↓</span>' }[tip.why] || '' : '';
  const tipTgt = tip ? `<b>${fmtW(ex, tip.w)}${e.dir === -1 && !isLevel(ex) ? ' of help' : ''}</b>${tipArrow} × <b>${range}</b>` : '';
  const note = state.lift.notes[ex];
  const effort = e.kind === 'carry' ? '' : ls.early ? 'Leave about 3 reps in the tank.' : 'Leave 1–3 reps in the tank.';
  const extra = ls.ptr.r >= b.sets;
  return `<div class="ls lift">
    ${lsTopHTML(`Day ${ls.day}`)}
    ${jumpHTML()}
    <div class="ex">
      <div class="ex-head"><h1>${esc(e.name)}</h1>${e.alts?.length || EX[item.orig]?.alts?.length ? '<button class="btn small" data-act="ls-swap">Swap</button>' : ''}</div>
      <div class="setbar">${extra ? '<b>Extra set</b>' : `<b>Set ${ls.ptr.r + 1}</b><span>of ${b.sets}</span>`}<span class="dots">${[...Array(b.sets)].map((_, i) => `<i class="${i < ls.ptr.r ? 'on' : i === ls.ptr.r ? 'cur' : ''}"></i>`).join('')}</span></div>
      ${b.same && ls.ptr.r === 0 ? `<p class="ex-same">${esc(b.same)}</p>` : ''}
      ${coachHTML(ex, b, tgt, tipTgt)}
      ${note ? `<p class="ex-note"><b>Your notes:</b> ${esc(note)}</p>` : ''}
      <div class="ex-in">
        ${e.kind !== 'reps' ? stepperHTML('w', isLevel(ex) ? 'Bar notch' : e.dir === -1 ? 'Assist' : 'Weight', ls.cur.w, isLevel(ex) ? 'lower = harder' : loadLabel(ex, ls.cur.w)) : ''}
        ${e.kind !== 'carry' ? stepperHTML('r', e.perSide ? 'Reps each side' : 'Reps', ls.cur.reps, '') : ''}
      </div>
      ${e.kind !== 'carry' ? `<div class="ex-rir"><span>RIR · reps left in the tank</span>
        <div class="rir">${[0, 1, 2, 3, 4].map(n => `<button class="pp ${n <= 1 ? 'zr' : n >= 4 ? 'za' : ''}" data-act="ls-rir" data-v="${n}" aria-pressed="${ls.cur.rir === n}">${n === 4 ? '4+' : n}</button>`).join('')}</div></div>` : ''}
      <button class="start inline" data-act="ls-done"><span>Done ✓</span><small>${esc(nextLabel())}</small></button>
      <div class="ex-tools">
        ${extra ? `<button data-act="ls-leave">No extra set: ${esc(leaveLabel())}</button>` : `<button data-act="ls-later">Machine busy: do it later</button>
        <button data-act="ls-skip">Skip exercise</button>`}
        <button data-act="ls-note">${note ? 'Edit notes' : 'Machine notes'}</button>
        <button class="tw" data-act="ls-tweak"><i></i>Something’s tweaking</button>
      </div>
      <div class="ex-how">
        <h2>How to do it</h2>
        <div class="ex-fig">${figure(e.fig)}</div>
        <p class="ex-cue">${esc(e.cue)} ${effort}${GEAR[e.gear]?.note && units() === 'imperial' ? ` ${GEAR[e.gear].note}` : ''}</p>
        <p class="why"><b>Why it’s good for you:</b> ${esc(e.why)}</p>
      </div>
    </div>
  </div>`;
}

function showLift() {
  ls.phase = 'lift';
  showScreen(liftHTML());
}

// After a set: rest, then the next set, or on to the next exercise.
function advance() {
  const p = ls.ptr, b = ls.plan.blocks[p.b];
  ls.cur = null;
  p.k = 0;
  p.r = doneOf(curItem().item.ex);
  if (p.r < b.sets) { saveLs(); return startRest(restOf(b)); }
  nextBlock(restOf(b));
}

function nextBlock(restSec) {
  goTo(nextOpen(ls.ptr.b, ls.ptr.b), restSec);
}

function askOptional() {
  const opt = ls.plan.blocks.filter(x => x.optional && activeItems(x).length && !blockDone(x));
  const min = Lift.liftMinutes({ blocks: opt }, { optional: true });
  openSheet(`<h3>Got ${min} more minutes?</h3>
    <p>Optional: ${opt.map(x => esc(exName(activeItems(x)[0].ex))).join(', then ')}, ${opt[0].sets} sets each.</p>
    <div class="sheet-btns"><button class="btn" data-act="ls-opt" data-v="0">Skip them</button><button class="btn primary" data-act="ls-opt" data-v="1">Do it</button></div>`, false);
}

function startRest(sec) {
  if (!sec) return showLift();
  restT = { end: Date.now() + sec * 1000 / TIME_SCALE, beeped: false };
  if (state.lift.balanceOn && sec < Lift.BIG_REST && BALANCE_OK.has(curItem().item.ex)) {
    ls.bal = (ls.bal || 0) + 1;
    restT.side = ls.bal % 2 ? 'left' : 'right';
  }
  ls.phase = 'rest';
  showScreen(restHTML());
}

function restLeft() { return (restT.end - Date.now()) * TIME_SCALE; }

// Nov 30: the weight for the next set, big, so you can set up the machine
// while you rest. The tip from your last set, or today's target for a new one.
function restUseHTML(ex, b) {
  const e = EX[ex], t = ls.targets[ex] || {};
  const [lo, hi] = e.reps;
  const range = e.kind === 'carry' ? `${b.sets} trips each hand` : `${lo}–${t.goal || hi} reps${e.perSide ? ' each side' : ''}${e.tempo ? `, ${e.tempo}` : ''}`;
  if (e.kind === 'reps') return `<div class="rest-use"><span class="eyebrow">Do</span><b>${range}</b></div>`;
  const w = setDefaults(ex).w;
  if (w === null || w === undefined) {
    return t.setup ? '<div class="rest-use"><span class="eyebrow">First time</span><small>Pick a weight you could lift about 12 times.</small></div>' : '';
  }
  const up = ' <i class="up">↑</i>', dn = ' <i class="dn">↓</i>';
  const arrow = doneOf(ex)
    ? { left4: up, top: up, empty: dn, low: dn }[ls.tips?.[ex]?.why] || ''
    : { up, best: up, down: dn }[t.change] || '';
  const parts = Lift.loadParts(ex, w, units());
  const wt = w === 0 && !isLevel(ex) && e.dir !== -1 ? 'Bodyweight' : `${fmtW(ex, w)}${e.dir === -1 && !isLevel(ex) ? ' of help' : ''}`;
  return `<div class="rest-use"><span class="eyebrow">Use</span><b>${wt}${arrow}</b><small>× ${range}${parts ? ` · pin at ${parts.pin}, add the ${parts.add}` : ''}</small></div>`;
}

// Dec 19: a balance hold in the rests before upper-body sets, for your
// ankles on rough ground in May. Sides take turns, left first. In a 2014
// review of injury-prevention trials (Lauersen, BJSM), balance training
// cut injuries by about 45%.
const BAL_LEVELS = ['eyes open', 'eyes closed', 'on a folded mat', 'on a folded mat, eyes closed'];
function balanceHTML(side) {
  const lvl = Math.max(1, Math.min(BAL_LEVELS.length, state.lift.balance || 1));
  return `<div class="rest-bal"><p><span class="eyebrow">While you rest</span> Stand on your <b>${side}</b> foot, 30 s, ${BAL_LEVELS[lvl - 1]}</p>
    <div class="rest-bal-k">${lvl > 1 ? '<button class="btn ghost small" data-act="bal-up" data-v="-1">Easier</button>' : ''}${lvl < BAL_LEVELS.length ? '<button class="btn ghost small" data-act="bal-up" data-v="1">Too easy? Harder</button>' : ''}</div></div>`;
}

function restHTML() {
  const { b, item } = curItem();
  const started = doneOf(item.ex) > 0;
  return `<div class="ls rest">
    ${lsTopHTML(`Day ${ls.day}`)}
    ${jumpHTML()}
    <div class="rest-main">
      <span class="eyebrow">Rest</span>
      <div class="rest-clock" id="restClock">${fmtClock(restLeft())}</div>
      <p class="rest-next">${!started
        ? `Next exercise: <b>${esc(exName(item.ex))}</b> · ${b.sets} sets${b.same ? `<br>${esc(b.same)}` : ''}`
        : `Next: <b>${esc(exName(item.ex))}</b> · set ${ls.ptr.r + 1} of ${b.sets}`}</p>
      ${restUseHTML(item.ex, b)}
      ${restT?.side ? balanceHTML(restT.side) : ''}
      <div class="row"><button class="btn" data-act="rest-add">+15 s</button><button class="btn primary" data-act="rest-skip">Skip rest</button></div>
    </div>
  </div>`;
}

// Dec 19: with the screen off, the phone pauses the app, so the end-of-rest
// beeps and "Rest over" never came (or came when you woke the screen). When
// the screen goes off mid-rest they're queued on the sound clock instead;
// when it comes back on, whatever hasn't played yet is dropped and the
// normal timer takes over.
function queueRestCues() {
  if (!restT || restT.queued) return;
  const q = [];
  if (!restT.beeped && state.audio.beeps) q.push(['beep', audio.schedule('countdown', restT.end - 3000 / TIME_SCALE)]);
  if (!restT.voiced && state.audio.voice) q.push(['voice', audio.schedule('restover', restT.end + 700 / TIME_SCALE)]);
  restT.queued = q.filter(([, h]) => h);
}

function unqueueRestCues() {
  if (!restT?.queued) return;
  for (const [kind, h] of restT.queued) {
    if (Date.now() < h.at) audio.cancel(h);
    else if (kind === 'beep') restT.beeped = true;
    else restT.voiced = true;
  }
  restT.queued = null;
}

// A cue already queued on the sound clock plays by itself: don't play it twice.
const restQueued = kind => !!restT?.queued?.some(([k]) => k === kind);

function restTick() {
  const left = restLeft();
  const c = $('#restClock');
  if (c) c.textContent = fmtClock(left);
  if (!restT.beeped && left <= 3000) {
    restT.beeped = true;
    if (!restQueued('beep')) audio.countdown();
  }
  if (left <= 0) {
    const voiced = restT.voiced || restQueued('voice');
    restT = null;
    if (!voiced) setTimeout(() => audio.say('restover'), 700);
    audio.vibrate([300, 120, 300]);
    showLift();
  }
}

// Swap what's left of today for back- or shoulder-safe options.
function applySafe(area) {
  const p = ls.ptr;
  ls.plan.blocks.forEach(b => {
    if (blockDone(b)) return;
    b.items = b.items.map(it => {
      const e = EX[it.ex];
      let to = it.ex;
      if (area === 'back' && e.back === 'load') to = e.safe ?? null;
      if (area === 'shoulder' && e.press && e.shSafe !== it.ex) to = e.shSafe ?? null;
      if (to === it.ex) return it;
      if (!to) {
        ls.skipped.push(it.ex);
        return it;
      }
      ls.targets[to] ||= Lift.target(state, to, ls.st);
      return { ...it, ex: to };
    });
  });
  ls.cur = null;
  afterRemoval();
}

// After skipping or swapping out the current exercise, carry on from the right place.
function afterRemoval() {
  const p = ls.ptr, b = ls.plan.blocks[p.b];
  if (!activeItems(b).length || blockDone(b)) return nextBlock(0);
  p.k = 0;
  p.r = doneOf(activeItems(b)[0].ex);
  saveLs();
  showLift();
}

function tweakHTML() {
  const t = tw;
  return `<h3>Stop this exercise</h3>
    <p>Put the weight down. Where is it, and how bad is it right now?</p>
    <div class="chips">${['back', 'shoulder'].map(a => `<button class="chip" data-act="tw-area" data-v="${a}" aria-pressed="${t.area === a}">${a === 'back' ? 'Back' : 'Shoulder'}</button>`).join('')}</div>
    <div class="painpad">${[...Array(11)].map((_, n) => `<button class="pp ${zone(n)}" data-act="tw-pain" data-v="${n}" aria-pressed="${t.pain === n}">${n}</button>`).join('')}</div>
    ${t.pain >= 5 ? '<p class="stop">That’s a red day. End the lift here and check in.</p>' : t.pain !== null ? `<p class="note">The rest of today switches to ${t.area === 'shoulder' ? 'shoulder' : 'back'}-safe options.</p>` : ''}
    <div class="sheet-btns">
      <button class="btn" data-act="tw-cancel">Cancel</button>
      ${t.pain !== null && t.pain < 5 ? `<button class="btn primary" data-act="tw-safe" ${t.area ? '' : 'disabled'}>Switch &amp; carry on</button>` : ''}
      ${t.pain >= 5 ? `<button class="btn danger" data-act="tw-end" ${t.area ? '' : 'disabled'}>End lift</button>` : ''}
    </div>`;
}

function recordTweak() {
  const ex = curItem().item?.ex || null;
  if (!ls.tweak || tw.pain >= ls.tweak.pain) ls.tweak = { area: tw.area, pain: tw.pain, ex };
}

// -- check-in ----------------------------------------------------------------

function dropLift() {
  guide = null;
  restT = null;
  stopLsLoop();
  releaseWakeLock();
  ls = null;
  store.clearLift();
  closeSheet();
  if (history.state?.ls) history.back();
  hideScreen();
  render();
}

function toCheckin() {
  guide = null;
  restT = null;
  closeSheet();
  ls.phase = 'checkin';
  ls.endedAt ||= Date.now();
  ls.ci ||= { back: null, catch: false, radiating: false, shoulders: null, notes: '' };
  saveLs();
  stopLsLoop();
  releaseWakeLock();
  if (history.state?.ls) history.back();
  showScreen(liftCheckinHTML());
}

function liftCheckinHTML() {
  const c = ls.ci;
  const sec = Math.round((ls.endedAt - ls.startedAt) / 1000);
  return `<div class="ci">
    <header class="ci-head">
      <span class="eyebrow">Day ${ls.day} · ${fmtTime(ls.startedAt)}</span>
      <h1>How’s your back?</h1>
      <dl class="stats">
        <div><dt>Time</dt><dd>${Math.round(sec / 60)}<small>min</small></dd></div>
        <div><dt>Sets</dt><dd>${ls.sets.length}</dd></div>
        <div><dt>Burn</dt><dd>${Lift.liftKcal(sec, state.profile.weight, units())}<small>kcal</small></dd></div>
        <div><dt>Primer</dt><dd>${ls.primer ? '✓' : '–'}</dd></div>
      </dl>
    </header>
    <section class="q"><h2>Back after lifting</h2>
      <p class="note">0 = nothing. Your usual after-workout stiffness counts as 1–2.</p>
      <div class="painpad">${[...Array(11)].map((_, n) => `<button class="pp ${zone(n)}" data-act="lci-back" data-v="${n}" aria-pressed="${c.back === n}">${n}</button>`).join('')}</div>
      <div class="scale-key"><span class="g">0–2 fine</span><span class="a">3–4 careful</span><span class="r">5+ red</span></div>
      <div class="chips flags">
        <button class="chip" data-act="lci-flag" data-v="catch" aria-pressed="${c.catch}">Felt a catch or twinge</button>
        <button class="chip" data-act="lci-flag" data-v="radiating" aria-pressed="${c.radiating}">Pain spreading into my butt or leg</button>
      </div>
    </section>
    <section class="q"><h2>Shoulders</h2>
      <div class="choices">
        <button class="choice" data-act="lci-sh" data-v="fine" aria-pressed="${c.shoulders === 'fine'}"><b>Fine</b><small>Nothing new</small></button>
        <button class="choice" data-act="lci-sh" data-v="sore" aria-pressed="${c.shoulders === 'sore'}"><b>A bit sore</b><small>Achy, not sharp</small></button>
        <button class="choice" data-act="lci-sh" data-v="painful" aria-pressed="${c.shoulders === 'painful'}"><b>Painful</b><small>Sharp or pinching</small></button>
      </div>
    </section>
    <section class="q"><h2>Notes <small>optional</small></h2>
      <textarea id="lciNotes" rows="2" maxlength="500" placeholder="Leg press seat felt off, left shoulder tight on pulldowns…">${esc(c.notes)}</textarea>
    </section>
    <button class="start inline" data-act="lci-save"><span>Save</span></button>
    <button class="ls-skip" data-act="ls-back-lift">‹ Back to exercises</button>
  </div>`;
}

// Cardio already logged today, so the lift result doesn't offer it again.
const cardioToday = () => { const r = sortedCardio().at(-1); return !!r && daysBetween(r.at, Date.now()) === 0; };

// After a lift-first workout: straight on to the cardio.
function cardioNextHTML() {
  const c = cardioCtx(Date.now(), { afterLift: true });
  return `<button class="start inline lift-go" data-act="cardio-after"><span>${c.carry ? 'Carry' : esc(mach().label)}</span><small>${c.carry ? `Farmer’s walks · ${c.rounds} × ${fmtLoad(c.load)}` : `Stage ${c.prog.stage}`} · ${c.totalMin} min</small></button>
    ${cardioPick().swap ? `<p class="note">${SWAP_WHY[cardioPick().swap]}</p>` : ''}
    <div class="row after-run"><button class="btn ghost" data-act="result-done">Done for today</button></div>`;
}

function liftResultHTML(s) {
  const c = s.prelim;
  const st = liftCtx();
  const title = { green: 'Green', amber: 'Amber', red: 'Red' }[c];
  let body;
  if (c === 'green') body = 'Your back stayed quiet. If it feels normal tomorrow morning, weights can go up next time.';
  else if (c === 'amber') body = `Back ${s.back}/10${s.tweak?.area === 'back' ? ' and a tweak' : ''}. Next lift: no weight increases on lifts that load your back. Everything else carries on.`;
  else {
    body = 'Next lift is a back reset day: the primer plus seated, back-supported machines only. If you get numbness, tingling or weakness in a leg, or pain that wakes you at night, get it checked. Any change in bladder or bowel control: go to the ER the same day.';
    if (st.reds >= 2) body += ' <b>Two red back days in a row: worth seeing a physio.</b>';
  }
  const sh = s.shoulders === 'sore' ? '<p class="note warn">Shoulders a bit sore: no weight increases on presses and raises next time.</p>'
    : s.shoulders === 'painful' ? `<p class="note warn">Shoulders painful: presses and raises swap to the gentlest options until they’re fine.${st.painful >= 2 ? ' Twice in a row now: worth seeing a physio.' : ''}</p>` : '';
  const setup = s.setup?.length ? `<p class="note">Starting weights saved for ${s.setup.length} exercise${s.setup.length > 1 ? 's' : ''}.</p>` : '';
  return `<div class="result ${c}">
    <div class="orb"></div>
    <span class="eyebrow">Day ${s.day} logged</span>
    <h1>${title}</h1>
    <p>${body}</p>
    ${sh}${setup}
    <dl class="stats">
      <div><dt>Sets</dt><dd>${s.sets.length}</dd></div>
      <div><dt>Time</dt><dd>${Math.round(s.durSec / 60)}<small>min</small></dd></div>
      <div><dt>Burn</dt><dd>${s.kcal}<small>kcal</small></dd></div>
      <div><dt>Back</dt><dd>${s.back}<small>/10</small></dd></div>
    </dl>
    ${s.cardioAfter && isBike() && !cardioToday() ? cardioNextHTML() : '<button class="start inline" data-act="result-done"><span>Done</span></button>'}
  </div>`;
}

// -- progress ----------------------------------------------------------------

function sparkSVG(vals) {
  if (vals.length < 2) return '<span class="spark"></span>';
  const w = 84, h = 28, min = Math.min(...vals), max = Math.max(...vals);
  const pts = vals.map((v, i) => `${(i / (vals.length - 1) * (w - 4) + 2).toFixed(1)},${(h - 4 - (max === min ? 0.5 : (v - min) / (max - min)) * (h - 8)).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts}"/></svg>`;
}

function topOf(id, sets) {
  const e = EX[id];
  if (e.kind === 'reps') return Math.max(...sets.map(s => s.reps));
  const ws = sets.map(s => s.w).filter(w => w !== null);
  return isLevel(id) || e.dir === -1 ? -Math.min(...ws) : Math.max(...ws);
}

const SHORT = { chestpress: 'chest press', csrow: 'row', cablerow: 'cable row', shoulderpress: 'shoulder press', pulldown: 'pulldown' };
const capFirst = s => s[0].toUpperCase() + s.slice(1);

// Pulling vs pushing, left vs right side, and lifts that are slipping.
function weakSpotsHTML() {
  if (!state.lifts.length) return '';
  const w = Lift.weakSpots(state);
  const items = [];
  for (const p of w.pairs) {
    const pct = Math.round(p.ratio * 100);
    const tone = pct >= 95 ? 'green' : 'amber';
    const pull = SHORT[p.pull.ex], push = SHORT[p.push.ex];
    const status = pct >= 95 ? 'Balanced.' : pct >= 85 ? 'Pulling is a little behind.' : 'Pulling is behind.';
    items.push(`<li><i class="dot ${tone}"></i><div>
      <b>${capFirst(pull)} vs ${push}</b>
      <small>Your ${pull} is <b>${pct}%</b> of your ${push}. ${status}${pct >= 95 ? '' : ' Aim for 100% or more.'}</small>
      <div class="wsbar ${tone}"><i style="width:${Math.min(pct, 130) / 1.3}%"></i><em></em></div>
      <small class="est">Estimated max: ${Math.round(p.pull.e1)} vs ${Math.round(p.push.e1)} ${wUnit()}</small>
    </div></li>`);
  }
  if (w.plank) {
    const ok = w.plank.gap <= 5;
    items.push(`<li><i class="dot ${ok ? 'green' : 'amber'}"></i><div>
      <b>Side plank, left vs right</b>
      <small>${ok ? 'Within 5%: balanced.' : `Your ${w.plank.weak} side is <b>${w.plank.gap}%</b> weaker. Goal: within about 5%. The primer gives it an extra set every lift.`}</small>
    </div></li>`);
  }
  const by = t => Object.keys(w.trends).filter(id => w.trends[id] === t).map(id => esc(exName(id)));
  const down = by('down'), up = by('up'), flat = by('flat');
  if (down.length) {
    items.push(`<li><i class="dot red"></i><div><b>Slipping</b>
      <small>${down.join(', ')}: two sessions in a row under your best. Usually sleep, a long day or too little protein. If it keeps going, lower the weight for a week.</small></div></li>`);
  }
  if (up.length || flat.length) {
    items.push(`<li><i class="dot green"></i><div><b>${up.length ? 'Climbing' : 'Holding'}</b>
      <small>${up.length ? `${up.join(', ')}: new best weight.` : ''}${up.length && flat.length ? ' ' : ''}${flat.length ? `${flat.join(', ')}: holding steady, which counts as a win while you lose weight.` : ''}</small></div></li>`);
  }
  const behind = w.pairs.some(p => p.ratio < 0.95);
  return `<section class="group"><h2>Weak spots</h2>
    ${items.length ? `<ul class="ws">${items.join('')}</ul>` : ''}
    ${behind ? '<p class="note" style="margin-top:10px">To close the gap: your plan already pulls three times a week (row, pulldown, face pull), so push those weights up first. If pulling is still behind in a month, an extra set of rows is the next step.</p>' : ''}
    ${!Object.keys(w.trends).length ? '<p class="note" style="margin-top:10px">Climbing, holding or slipping shows up after your second session of each exercise.</p>' : ''}
    <p class="note">Estimated max = weight × (1 + reps ÷ 30), from your best set in the last 4 weeks. Machines differ, so compare yourself with yourself.</p>
  </section>`;
}

function strengthHTML() {
  const lifts = [...state.lifts].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const pk = state.planks.at(-1), first = state.planks[0];
  const plank = pk
    ? `<div class="plank">
        <div><small>Left</small><b>${pk.left}<i>s</i></b></div>
        <div><small>Right</small><b>${pk.right}<i>s</i></b></div>
        <div><small>Gap</small><b class="${Lift.plankGap(pk) <= 5 ? 'ok' : ''}">${Lift.plankGap(pk)}<i>%</i></b></div>
      </div>
      <p class="note">Goal: within about 5%. ${state.planks.length > 1 ? `First test, ${fmtDay(first.at)}: ${first.left} s / ${first.right} s (${Lift.plankGap(first)}% gap).` : 'Retested every 4 weeks in the primer.'}</p>`
    : '<p class="note">Your first side plank test happens in your first primer.</p>';

  const ids = [...new Set(lifts.flatMap(s => (s.sets || []).map(x => x.ex)))].filter(id => EX[id]);
  const exRows = ids.map(id => {
    const h = Lift.history(state, id);
    const last = h.at(-1);
    return `<li class="exr"><div><b>${esc(exName(id))}</b><small>${fmtDay(last.at)}: ${last.sets.map(s => fmtSet(id, s)).join(', ')}</small></div>${sparkSVG(h.slice(-10).map(x => topOf(id, x.sets)))}</li>`;
  }).join('');

  const rows = lifts.map(s => {
    const c = Lift.liftFinal(s);
    const byEx = [...new Set((s.sets || []).map(x => x.ex))].map(id => `${esc(exName(id))} ${s.sets.filter(x => x.ex === id).map(x => fmtSet(id, x)).join(', ')}`);
    return `<details class="hist">
      <summary><i class="dot ${c === 'pending' ? `pending ${s.prelim}` : c}"></i><span class="h-d">${fmtDay(s.at)}</span><span class="h-s">Day ${s.day}</span><span class="h-r">${(s.sets || []).length} sets</span><span class="h-k">${s.kcal} kcal</span></summary>
      <div class="h-b">
        <p>Back ${s.back}/10${s.catch ? ' · catch' : ''}${s.radiating ? ' · spreading pain' : ''} · shoulders ${SHOULDER_TEXT[s.shoulders] || '–'}${s.tweak ? ` · tweak: ${s.tweak.area} ${s.tweak.pain}/10` : ''}</p>
        <p>Next morning: ${s.morning ? MORNING_TEXT[s.morning] : s.prelim === 'red' ? 'n/a' : 'not answered yet'}</p>
        ${byEx.length ? `<p class="h-sets">${byEx.join('<br>')}</p>` : ''}
        ${s.notes ? `<p class="h-n">“${esc(s.notes)}”</p>` : ''}
        <div class="row" style="gap:6px"><button class="btn small" data-act="ladd" data-id="${s.id}">Add a missed exercise</button><button class="btn ghost small" data-act="ldel" data-id="${s.id}">Delete this lift</button></div>
      </div>
    </details>`;
  }).join('');

  return `
    ${weakSpotsHTML()}
    <section class="group"><h2>Side plank balance</h2>${plank}</section>
    <section class="group"><h2>Strength</h2>
      ${exRows ? `<ul class="exlist">${exRows}</ul><p class="note" style="margin-top:10px">Lines show your best set per session. Holding steady while you lose weight counts as a win.</p>` : '<p class="note">No lifts yet. Your first one will show up here.</p>'}
    </section>
    ${rows ? `<section class="group"><h2>Lift history</h2>${rows}</section>` : ''}`;
}

// ---- settings helpers ------------------------------------------------------

// Right-foot landings in 30 s × 4 = total steps per minute.
function countReadHTML(natural) {
  if (!natural) return '<p class="note">Enter your count to get your target rhythm.</p>';
  const target = Math.min(200, Math.max(120, Math.round(natural * 1.05)));
  return `<div class="cr-row">
      <div><small>Natural</small><b>${natural}</b></div>
      <div><small>Target +5%</small><b>${target}</b></div>
      <button class="btn primary" data-act="count-use" data-n="${natural}">Use ${target}</button>
    </div>`;
}

function bpmRelHTML() {
  const { bpm, natural } = state.metronome;
  if (!natural) return '';
  const pct = Math.round((bpm / natural - 1) * 100);
  const txt = `${pct >= 0 ? '+' : ''}${pct}% vs your natural ${natural}`;
  return pct > 10 ? `<span class="warn">${txt}. That’s too big a jump.</span>` : txt;
}

function setUnits(u) {
  if (u === units()) return;
  const toImp = u === 'imperial';
  const p = state.profile, t = state.treadmill;
  if (p.weight) p.weight = round1(toImp ? p.weight * LB_PER_KG : p.weight / LB_PER_KG);
  t.walkSpeed = round1(toImp ? t.walkSpeed / KM_PER_MI : t.walkSpeed * KM_PER_MI);
  t.runSpeed = round1(toImp ? t.runSpeed / KM_PER_MI : t.runSpeed * KM_PER_MI);
  for (const s of state.lifts) {
    for (const x of s.sets || []) {
      if (x.w !== null && EX[x.ex] && !isLevel(x.ex)) x.w = round1(toImp ? x.w * LB_PER_KG : x.w / LB_PER_KG);
    }
  }
  p.units = u;
}

function commitBind(el, save = true) {
  let v = Number(el.value);
  if (el.type === 'number') {
    if (el.value === '' || !Number.isFinite(v) || v < +el.min || v > +el.max) {
      el.classList.add('bad');
      toast(`Enter a number from ${el.min} to ${el.max}`);
      return;
    }
    el.classList.remove('bad');
  }
  v /= Number(el.dataset.scale) || 1;
  setPath(state, el.dataset.bind, v);
  if (el.dataset.out) $('#' + el.dataset.out).textContent = `${Math.round(v * 100)}%`;
  if (el.dataset.bind === 'hr.age' && $('#hrZone')) { const z = Bike.hrZone(state.hr); $('#hrZone').textContent = z ? `${z.low}–${z.high} bpm` : 'Add your age'; }
  if (save) persist();
}

async function changeStage(n, el) {
  const bike = isBike();
  const prog = bike ? Bike.bikeProgression(state) : progression(state);
  if (n === prog.stage) return;
  const name = bike ? Bike.bikeStage(n, baseMach().key).name : stageInfo(n).name;
  const ok = await ask(`Move to stage ${n}?`, `${esc(name)}. Your green count starts again from zero.`,
    [{ label: 'Cancel', value: false }, { label: 'Move', value: true, cls: 'primary' }]);
  if (!ok) { el.value = String(prog.stage); return; }
  (bike ? state.bike.overrides : state.overrides).push({ at: new Date().toISOString(), stage: n, ...(bike ? { machine: baseMach().key } : {}) });
  persist();
  render();
  toast(`Now on stage ${n}`);
}

async function importFile(file) {
  if (!file) return;
  try {
    const next = store.fromBackup(await file.text());
    const ok = await ask('Replace your data?', `This backup has ${next.sessions.length} runs and ${next.lifts.length} lifts. It replaces everything on this phone.`,
      [{ label: 'Cancel', value: false }, { label: 'Replace', value: true, cls: 'danger' }]);
    if (!ok) return;
    state = next;
    persist();
    render();
    toast('Backup restored');
  } catch {
    toast('That file isn’t a Run Coach backup');
  } finally {
    $('#importFile').value = '';
  }
}

function onboardUnits(u) {
  const f = $('#onboard');
  const toImp = u === 'imperial';
  const conv = (name, fn) => { const el = f.elements[name]; if (el.value !== '') el.value = round1(fn(+el.value)); };
  conv('weight', w => (toImp ? w * LB_PER_KG : w / LB_PER_KG));
  conv('walkSpeed', s => (toImp ? s / KM_PER_MI : s * KM_PER_MI));
  conv('runSpeed', s => (toImp ? s / KM_PER_MI : s * KM_PER_MI));
  $$('[data-u=w]', f).forEach(e => { e.textContent = toImp ? 'lb' : 'kg'; });
  $$('[data-u=s]', f).forEach(e => { e.textContent = toImp ? 'mph' : 'km/h'; });
}

// The cardio itself, after any pain or rest-day questions.
async function startCardio(afterLift = false) {
  const now = Date.now();
  const c = cardioCtx(now, { afterLift });
  const rest = c.rest;
  if (c.bike) {
    if (rest) {
      const ok = await ask('Your body flagged pain', `Your last ${mach().noun} was a red day. The plan says rest until ${fmtDay(rest.until)}.`,
        [{ label: 'Rest instead', value: false, cls: 'primary' }, { label: 'Go anyway', value: true }]);
      if (!ok) return;
    }
    return startWorkout(c);
  }
  if (rest) {
    const ok = await ask(
      rest.kind === 'red' ? 'Your body flagged pain' : 'Rest day?',
      rest.kind === 'red'
        ? `Your last run was a red day. The plan says rest until ${fmtDay(rest.until)}.`
        : `You ran ${rest.since === 0 ? 'today' : 'yesterday'}. Shins and Achilles do better with a day off between runs.`,
      [{ label: 'Rest instead', value: false, cls: 'primary' }, { label: 'Run anyway', value: true }]);
    if (!ok) return;
  } else {
    const st = liftCtx(now);
    if (st.last && !st.last.withRun && !st.last.noLegs && daysBetween(st.lastT, now) === 1) {
      const ok = await ask('Leg work yesterday', 'You lifted with leg work yesterday. Legs do better with 48 hours before a run.',
        [{ label: 'Rest instead', value: false, cls: 'primary' }, { label: 'Run anyway', value: true }]);
      if (!ok) return;
    }
  }
  startWorkout(c);
}

// ---- actions ---------------------------------------------------------------

const actions = {
  async start() {
    audio.unlock();
    const now = Date.now();
    const lst = liftCtx(now);
    if (liftFirst(lst) && liftPlanFor(lst, true, { first: true }).plan.blocks.length) {
      if (lst.lastT !== null && daysBetween(lst.lastT, now) === 1) {
        const v = await ask('You lifted yesterday', 'Muscles do better with a day in between, and every lift works your whole body.',
          [{ label: `${mach().label} only`, value: 'cardio', cls: 'primary' }, { label: 'Lift anyway', value: 'lift' }]);
        if (v === 'cardio') return startCardio(false);
        if (v !== 'lift') return;
      }
      return startLift(true, { first: true });
    }
    return startCardio(isBike() && lst.liftedToday);
  },

  // The cardio after a lift-first workout.
  'cardio-after'() {
    hideScreen();
    view = 'today';
    render();
    audio.unlock();
    startCardio(true);
  },

  'cardio-only'() {
    audio.unlock();
    startCardio(false);
  },

  morning(el) {
    const s = state.sessions.find(needsMorning);
    if (!s) return;
    const bike = s.mode === 'bike';
    const key = s.machine || 'bike';
    const prog = bike ? st => Bike.bikeProgression(st, Date.now(), key) : progression;
    const before = prog(state);
    s.morning = el.dataset.v;
    s.morningAt = new Date().toISOString();
    persist();
    const after = prog(state);
    const c = finalColor(s);
    render();
    const moved = key === 'carry' && c === 'green' && ((after.goal && !before.goal) || (after.streak === 0 && !after.goal));
    if (moved) celebrate(null, true, key, { ...after, more: after.stage > before.stage });
    else if (after.goal && !before.goal) celebrate(null, bike, key);
    else if (after.stage > before.stage) celebrate(after.stage, bike, key);
    else if (c === 'green') {
      const pw = bike && after.power && before.power && after.power > before.power ? (after.unit === 'level' ? ` Steady level up to ${after.power}.` : ` Steady power up to ${after.power} W.`) : '';
      toast(`<b>Green confirmed.</b>${after.streak === 1 ? ' One more to move up.' : ''}${pw}`);
    } else if (c === 'amber') toast(`<b>Amber.</b> Same ${key === 'carry' ? 'weight and rounds' : 'stage'} next time.`);
    else toast(`<b>Red.</b> Rest ${bike ? '2 days' : '2–3 days'}. Dropping back one ${key === 'carry' ? 'step' : 'stage'}.`, 4500);
  },

  async install() {
    if (!installEvt) return;
    installEvt.prompt();
    try { await installEvt.userChoice; } catch {}
    installEvt = null;
    render();
  },

  'recover-log'() {
    const a = store.loadActive();
    if (!a) return render();
    if (a.kind === 'draft') draft = a.draft;
    else {
      const x = { machine: a.machine, load: a.load, stage: a.stage, segs: a.segs, startedAt: a.startedAt, spent: a.spent, byType: a.byType, power: a.power, unit: a.unit, setup: a.setup, maxPain: a.maxPain, where: a.where, endedForPain: false, hr: a.hr, zone: a.zone };
      draft = a.mode === 'bike' ? bikeDraftFrom(x) : draftFrom(x);
      store.saveActive({ kind: 'draft', startedAt: draft.at, draft });
    }
    showScreen(checkinFor(draft));
  },

  async 'recover-drop'() {
    const ok = await ask('Discard it?', 'This workout won’t be logged.', [{ label: 'Keep', value: false, cls: 'primary' }, { label: 'Discard', value: true, cls: 'danger' }]);
    if (ok) { store.clearActive(); render(); }
  },

  // workout controls
  'wk-pause'() {
    if (!wk) return;
    const w = wk.w;
    if (w.paused) { w.resume(); audio.say('resumed'); } else { w.pause(); audio.say('paused'); }
    syncMetro();
    updateWorkoutUI();
  },

  'wk-skip'() {
    if (!wk) return;
    wk.w.skip();
    if (wk) updateWorkoutUI();
  },

  async 'wk-end'() {
    if (!wk) return;
    const ok = await ask('End workout?', 'What you’ve done so far still gets logged.',
      [{ label: 'Keep going', value: false, cls: 'primary' }, { label: 'End & log it', value: true, cls: 'danger' }]);
    if (ok && wk) finishWorkout(false);
  },

  'wk-hurt'() {
    if (!wk) return;
    if (!wk.w.paused) wk.w.pause();
    syncMetro();
    updateWorkoutUI();
    hurt = { pain: null, where: new Set() };
    openSheet(hurtHTML(), false);
  },

  'hurt-pain'(el) {
    hurt.pain = +el.dataset.v;
    $('#sheet .sheet-card').innerHTML = hurtHTML();
  },

  'hurt-where'(el) {
    const v = el.dataset.v;
    if (hurt.where.has(v)) hurt.where.delete(v); else hurt.where.add(v);
    el.setAttribute('aria-pressed', hurt.where.has(v));
  },

  'hurt-resume'() {
    if (!wk || hurt.pain === null) return;
    recordHurt();
    closeSheet();
    wk.w.resume();
    audio.say('resumed');
    syncMetro();
    updateWorkoutUI();
  },

  'hurt-end'() {
    if (!wk || hurt.pain === null) return;
    recordHurt();
    wk.endedForPain = hurt.pain >= 5;
    closeSheet();
    finishWorkout(false);
  },

  // check-in
  'ci-pain'(el) {
    draft.pain = +el.dataset.v;
    $$('[data-act=ci-pain]').forEach(b => b.setAttribute('aria-pressed', b === el));
    $('#ciWhere').hidden = draft.pain === 0;
  },

  'ci-where'(el) {
    const v = el.dataset.v;
    const i = draft.where.indexOf(v);
    if (i < 0) draft.where.push(v); else draft.where.splice(i, 1);
    el.setAttribute('aria-pressed', i < 0);
  },

  'ci-flag'(el) {
    const k = el.dataset.v;
    draft[k] = !draft[k];
    el.setAttribute('aria-pressed', draft[k]);
  },

  async 'hr-connect'() {
    try {
      const name = await Hr.connect();
      toast(`Connected: <b>${esc(name)}</b>`);
    } catch (e) {
      if (e?.name !== 'NotFoundError') toast('Couldn’t connect. Is the armband on and awake?');
    }
    hrUI();
  },

  'hr-off'() { Hr.disconnect(); },

  'hr-shift'(el) {
    if (!Bike.hrZone(state.hr)) return toast('Add your age first');
    state.hr.shift = Math.max(-Bike.HR_SHIFT_MAX, Math.min(Bike.HR_SHIFT_MAX, (state.hr.shift || 0) + Number(el.dataset.v)));
    persist();
    const z = Bike.hrZone(state.hr);
    $('#hrZone').textContent = `${z.low}–${z.high} bpm`;
  },

  'bal-up'(el) {
    state.lift.balance = Math.max(1, Math.min(BAL_LEVELS.length, (state.lift.balance || 1) + Number(el.dataset.v)));
    persist();
    if (restT) showScreen(restHTML());
  },

  'ci-effort'(el) {
    draft.effort = el.dataset.v;
    $$('[data-act=ci-effort]').forEach(b => b.setAttribute('aria-pressed', b === el));
  },

  'ci-save'() {
    const d = draft;
    if (!d) return;
    if (d.pain === null) return toast('Pick your worst pain, 0 to 10');
    if (!d.effort) return toast(isCarry(d) ? 'Pick how your grip was' : 'Pick how hard it felt');
    if (isCarry(d)) return saveCarry(d);
    if (d.mode === 'bike') {
      const unit = Bike.sessionUnit(d), U = Bike.UNITS[unit];
      const wIn = $('#ciW');
      if (wIn && U) {
        const v = Number(wIn.value);
        // After the setup climb the StairMaster's level is optional.
        if (wIn.value === '' && !d.setup) d.setPower = null;
        else if (!(v >= U.min && v <= U.max)) return toast(unit === 'level' ? `Enter the level you used, ${U.min} to ${U.max}` : `Enter the steady watts you held, ${U.min} to ${U.max}`);
        else d.setPower = Math.round(v);
      }
      if (machOf(d).hr) {
        const f = $('#ciFloors').value, h = $('#ciHr').value;
        if (f !== '' && !(+f >= 1 && +f <= 400)) return toast('Floors should be 1 to 400, or leave it blank');
        if (h !== '' && !(+h >= 60 && +h <= 220)) return toast('Heart rate should be 60 to 220, or leave it blank');
        d.floors = f === '' ? null : Math.round(+f);
        if (h === '') d.hr = d.hr?.armband ? d.hr : null;
        else if (Math.round(+h) !== d.hr?.avg) d.hr = { ...(d.hr || {}), avg: Math.round(+h), typed: true };
        // The talk test steers your zone: in it and chatting easily, up 5 beats;
        // in it and unable to talk in full sentences, down 5.
        const z = d.zone, hv = d.hr?.steady ?? d.hr?.avg;
        if (z && hv && hv >= z.low - 5 && hv <= z.high + 5 && d.effort !== 'ok') {
          const was = state.hr.shift || 0;
          const to = Math.max(-Bike.HR_SHIFT_MAX, Math.min(Bike.HR_SHIFT_MAX, was + (d.effort === 'easy' ? 5 : -5)));
          if (to !== was) { state.hr.shift = to; d.zoneMoved = to - was; }
        }
      }
      const calIn = $('#ciCal')?.value ?? '';
      const cal = calIn === '' ? null : Math.round(Number(calIn));
      if (cal !== null && !(cal >= 10 && cal <= 2000)) return toast('Calories should be 10 to 2,000, or leave it blank');
      d.kcalBike = cal;
      d.notes = $('#ciNotes').value.trim().slice(0, 500);
      if (d.pain === 0) { d.where = []; d.worseDuring = false; }
      const burn = bikeBurn(d, d.setPower || d.power);
      d.kcal = burn.kcal; d.kcalFrom = burn.from;
      d.prelim = prelimColor(d);
      const before = Bike.bikeProgression(state, Date.now(), d.machine);
      afterLiftDay = null;
      state.sessions.push(d);
      persist();
      store.clearActive();
      draft = null;
      return showScreen(bikeResultHTML(d, before));
    }
    const L = limits();
    const walk = +$('#ciWalk').value, run = +$('#ciRun').value, inc = +$('#ciInc').value;
    const okNum = (v, [lo, hi]) => Number.isFinite(v) && v >= lo && v <= hi;
    if (!okNum(walk, L.walk) || !okNum(run, L.run) || !okNum(inc, [0, 15])) return toast('Check the treadmill numbers');
    d.speeds = { walkSpeed: walk, runSpeed: run, incline: inc };
    if ($('#ciKeep').checked) state.treadmill = { ...d.speeds };
    d.notes = $('#ciNotes').value.trim().slice(0, 500);
    if (d.pain === 0) { d.where = []; d.worseDuring = false; d.limping = false; }
    Object.assign(d, sessionTotals(d, d.speeds, d.weight, d.units));
    d.prelim = prelimColor(d);
    const before = progression(state);
    state.sessions.push(d);
    persist();
    store.clearActive();
    draft = null;
    showScreen(resultHTML(d, before));
  },

  'result-done'() {
    afterLiftDay = null;
    hideScreen();
    view = 'today';
    render();
    window.scrollTo(0, 0);
    applyUpdate();
  },

  'sheet-close'() { closeSheet(); },

  // settings
  toggle(el) {
    const path = el.dataset.path;
    const v = !getPath(state, path);
    setPath(state, path, v);
    el.setAttribute('aria-checked', v);
    persist();
  },

  cardio(el) {
    const v = el.dataset.v;
    state.cardio = v === 'run' ? 'run' : 'bike';
    if (v !== 'run') state.bike.machine = v;
    persist();
    render();
    toast(`Cardio: <b>${isBike() ? baseMach().lc : 'treadmill run'}</b>`);
  },

  async 'test-refresh'() {
    const ok = await ask('Refresh the test copy?', 'It starts over from a copy of your real data. Anything you did in the test copy is dropped. Your real Run Coach isn’t touched.',
      [{ label: 'Cancel', value: false }, { label: 'Refresh', value: true, cls: 'primary' }]);
    if (!ok) return;
    store.refreshTestCopy();
    location.reload();
  },

  'bike-unit'(el) {
    state.bike[Bike.unitKey(state)] = el.dataset.v;
    persist();
    render();
    toast(baseUnit() === 'feel' ? `${baseMach().name}: going <b>by feel</b>` : `${baseMach().name} targets in <b>${baseUnit() === 'level' ? 'levels' : 'watts'}</b>`);
  },

  'power-set'() {
    const unit = baseUnit(), U = Bike.UNITS[unit];
    const v = Number($('#powerIn').value);
    if (!U || !(v >= U.min && v <= U.max)) return toast(unit === 'level' ? `Enter a level from ${U.min} to ${U.max}` : `Enter watts from ${U.min} to ${U.max}`);
    state.bike.overrides.push({ at: new Date().toISOString(), power: Math.round(v), unit, machine: baseMach().key });
    persist();
    render();
    toast(`${unit === 'level' ? 'Steady level' : 'Steady power'} set to <b>${fmtP(Math.round(v), unit)}</b>`);
  },

  'carry-load'() {
    const u = units(), v = Number($('#loadIn').value);
    if (!loadOk(v, u)) return toast(`Enter a weight from ${Bike.CARRY_MIN[u]} to ${Bike.CARRY_MAX[u]}`);
    state.bike.overrides.push({ at: new Date().toISOString(), machine: 'carry', load: v, units: u });
    persist();
    render();
    toast(`Farmer’s walks: <b>${fmtLoad(v)}</b> each hand`);
  },

  'carry-stage'(el) {
    const n = Number(el.dataset.v);
    if (n === Bike.bikeProgression(state, Date.now(), 'carry').stage) return;
    state.bike.overrides.push({ at: new Date().toISOString(), machine: 'carry', stage: n });
    persist();
    render();
    toast(`Farmer’s walks: <b>${Bike.bikeStage(n, 'carry').rounds} rounds</b>`);
  },

  async 'power-redo'() {
    const ok = await ask(`Redo the setup ${baseMach().noun}?`, baseUnit() === 'level' ? `Your next ${baseMach().noun} finds your steady level again by feel, and you’ll enter the level afterwards.` : 'Your next ride finds your steady power again by feel, and you’ll enter the watts afterwards.',
      [{ label: 'Cancel', value: false }, { label: 'Redo it', value: true, cls: 'primary' }]);
    if (!ok) return;
    state.bike.overrides.push({ at: new Date().toISOString(), power: null, unit: baseUnit(), machine: baseMach().key });
    persist();
    render();
    toast(`Next ${baseMach().noun} is a setup ${baseMach().noun}`);
  },

  set(el) {
    setPath(state, el.dataset.path, el.dataset.v);
    $$(`[data-act=set][data-path="${el.dataset.path}"]`).forEach(b => b.setAttribute('aria-pressed', b === el));
    persist();
  },

  units(el) {
    setUnits(el.dataset.v);
    persist();
    render();
  },

  bpm(el) {
    const m = state.metronome;
    m.bpm = Math.min(200, Math.max(120, m.bpm + Number(el.dataset.d)));
    $('#bpmVal').textContent = m.bpm;
    $('#bpmRel').innerHTML = bpmRelHTML();
    persist();
  },

  'count-use'(el) {
    const m = state.metronome;
    m.natural = Number(el.dataset.n);
    m.bpm = Math.min(200, Math.max(120, Math.round(m.natural * 1.05)));
    persist();
    $('#bpmVal').textContent = m.bpm;
    $('#bpmRel').innerHTML = bpmRelHTML();
    toast(`Metronome set to <b>${m.bpm}</b>. Turn it on when you’re ready.`);
  },

  async 'test-sound'() {
    await audio.unlock();
    audio.say('test', true);
    setTimeout(() => audio.countdown(), 3000);
    setTimeout(() => audio.vibrate([400, 150, 400]), 6000);
  },

  async 'test-metro'() {
    await audio.unlock();
    audio.metroStart(state.metronome.bpm);
    setTimeout(() => { if (!wk) audio.metroStop(); }, 5000);
  },

  export() {
    const blob = new Blob([store.toBackup(state)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `run-coach-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  },

  import() { $('#importFile').click(); },

  async reset() {
    const ok = await ask('Erase everything?', 'All runs and settings on this phone will be deleted. Export a backup first if you might want them.',
      [{ label: 'Cancel', value: false, cls: 'primary' }, { label: 'Erase', value: true, cls: 'danger' }]);
    if (!ok) return;
    store.wipe();
    state = store.load();
    view = 'today';
    $('#view').innerHTML = '';
    render();
  },

  async del(el) {
    const ok = await ask('Delete this run?', 'It’s removed from your history and the plan recalculates.',
      [{ label: 'Keep it', value: false, cls: 'primary' }, { label: 'Delete', value: true, cls: 'danger' }]);
    if (!ok) return;
    state.sessions = state.sessions.filter(s => s.id !== el.dataset.id);
    persist();
    render();
  },

  metric(el) {
    chartMetric = el.dataset.v;
    render();
  },

  'set-num'(el) {
    setPath(state, el.dataset.path, Number(el.dataset.v));
    $$(`[data-act=set-num][data-path="${el.dataset.path}"]`).forEach(b => b.setAttribute('aria-pressed', b === el));
    persist();
  },

  // strength: starting, recovering, today's choices
  'lift-go'() {
    hideScreen();
    render();
    startLift(true);
  },

  async 'lift-only'() {
    audio.unlock();
    const st = liftCtx();
    if (st.lastT !== null && daysBetween(st.lastT, Date.now()) === 1) {
      const ok = await ask('You lifted yesterday', 'Muscles do better with a day in between, and every lift works your whole body.',
        [{ label: 'Rest instead', value: false, cls: 'primary' }, { label: 'Lift anyway', value: true }]);
      if (!ok) return;
    }
    startLift(false);
  },

  'lift-day'(el) {
    state.lift.next = el.dataset.v;
    persist();
    render();
  },

  'run-stretch'() {
    hideScreen();
    render();
    audio.unlock();
    ls = { kind: 'stretch', startedAt: Date.now(), phase: 'cooldown' };
    requestWakeLock();
    startLsLoop();
    startGuide('cooldown');
  },

  'lift-resume'() {
    const a = store.loadLift();
    if (!a) return render();
    audio.unlock();
    ls = { ...a, cur: null };
    restT = null;
    guide = null;
    history.pushState({ ls: 1 }, '');
    requestWakeLock();
    startLsLoop();
    if (ls.phase === 'primer' || ls.phase === 'cooldown') return startGuide(ls.phase);
    if (ls.phase === 'checkin') return toCheckin();
    showLift();
  },

  'lift-recover-ci'() {
    const a = store.loadLift();
    if (!a) return render();
    ls = a;
    toCheckin();
  },

  async 'lift-drop'() {
    const ok = await ask('Discard this lift?', 'It won’t be logged.', [{ label: 'Keep', value: false, cls: 'primary' }, { label: 'Discard', value: true, cls: 'danger' }]);
    if (ok) { store.clearLift(); render(); }
  },

  lmorning(el) {
    const now = Date.now();
    const s = state.lifts.find(x => Lift.liftNeedsMorning(x) && daysBetween(x.at, now) >= 1);
    if (!s) return;
    s.morning = el.dataset.v;
    s.morningAt = new Date().toISOString();
    persist();
    render();
    const c = Lift.liftFinal(s);
    toast(c === 'green' ? '<b>Back: green.</b> Weights can go up next lift.'
      : c === 'amber' ? '<b>Back: amber.</b> No increases on back-loading lifts next time.'
      : '<b>Back: red.</b> Next lift is a back reset day.', 4000);
  },

  p2(el) {
    state.lift.phase2 = el.dataset.v === '1';
    persist();
    render();
    toast(state.lift.phase2 ? 'Phase 2 exercises added' : 'Staying with the current exercises. Change it any time in Settings.');
  },

  'plank-redo'() {
    state.lift.plankDue = true;
    persist();
    render();
    toast('Side plank test in your next primer');
  },

  'swaps-reset'() {
    state.lift.swaps = {};
    persist();
    render();
    toast('Back to the standard exercises');
  },

  async 'cloud-now'() {
    const r = await Sync.push(state, {});
    render();
    toast(r.ok ? 'Copied to the cloud' : r.conflict ? 'Paused: the cloud copy has more history than this phone' : 'Couldn’t reach the cloud. It tries again later.');
  },

  async 'cloud-force'() {
    const ok = await ask('Keep this phone’s data?', 'The cloud copy is replaced with what’s on this phone. Daily copies stay in the cloud for 4 months, so Claude can still recover the old one.',
      [{ label: 'Cancel', value: false }, { label: 'Replace the cloud copy', value: true, cls: 'primary' }]);
    if (!ok) return;
    const r = await Sync.push(state, { force: true });
    render();
    toast(r.ok ? 'Cloud copy replaced' : 'Couldn’t reach the cloud. Try again in a bit.');
  },

  async 'cloud-restore'() {
    if (wk || ls) return toast('Finish your workout first');
    let cloud;
    try { cloud = await Sync.pull(); } catch { return toast('Couldn’t reach the cloud. Try again in a bit.'); }
    if (!cloud || cloud.empty || !cloud.state) return toast('Nothing in the cloud yet');
    const n = s => historyText(s?.lifts?.length || 0, s?.sessions?.length || 0);
    const ok = await ask('Restore from the cloud?', `This phone’s data is replaced with the copy from ${fmtDay(cloud.savedAt)}, ${fmtTime(cloud.savedAt)}: ${n(cloud.state)}. This phone has ${n(state)}.`,
      [{ label: 'Cancel', value: false }, { label: 'Restore', value: true, cls: 'primary' }]);
    if (!ok) return;
    if (!store.save(cloud.state)) return toast('Couldn’t save. Is the phone’s storage full?');
    Sync.restored();
    location.reload();
  },

  async 'cloud-off'() {
    const ok = await ask('Turn off the cloud copy?', 'This phone stops sending copies. The copy already in the cloud stays, and Claude can send a new setup link any time.',
      [{ label: 'Keep it on', value: false, cls: 'primary' }, { label: 'Turn off', value: true }]);
    if (!ok) return;
    Sync.off();
    render();
    toast('Cloud copy off on this phone');
  },

  'add-paste'() {
    const code = $('#addCode').value.trim();
    const pack = Lift.parseAddCode(code);
    if (!pack) return toast('That link didn’t work. Ask Claude for a new one.');
    addSetsSheet(pack);
  },

  'add-save'() {
    if (!addPack) return closeSheet();
    const to = $('#addTo').value;
    let lift = state.lifts.find(x => x.id === to);
    if (!lift) {
      const at = new Date(`${$('#addDate').value}T18:00:00`);
      if (Number.isNaN(at.getTime())) return toast('Pick a date');
      const iso = at.toISOString();
      lift = {
        id: uid(), at: iso, endedAt: iso, day: addPack.day, withRun: false, sets: [], skipped: [], primer: false, cooldown: false, setup: [],
        back: 0, catch: false, radiating: false, shoulders: 'fine', tweak: null, notes: '', durSec: 0, kcal: 0, units: units(), weight: state.profile.weight,
        reset: false, trimmed: false, noLegs: false, prelim: 'green', morning: 'same',
      };
      state.lifts.push(lift);
      if (state.lifts.every(x => Date.parse(x.at) <= at.getTime())) state.lift.next = null;
    }
    Lift.mergeSets(lift, addPack.sets);
    const n = addPack.sets.length;
    addPack = null;
    persist();
    closeSheet();
    render();
    toast(`Added ${n} set${n > 1 ? 's' : ''} to Day ${lift.day} on ${fmtDay(lift.at)}`);
  },

  ladd(el) {
    const s = state.lifts.find(x => x.id === el.dataset.id);
    if (!s) return;
    const day = (Lift.DAY_LIST?.(s.day) || []).map(t => t.ex);
    const opts = [...new Set([...day, ...Object.keys(EX)])].filter(id => EX[id] && !['reps', 'carry'].includes(EX[id].kind) && !Lift.CALVES.has(id));
    openSheet(`<h3>Add a missed exercise</h3>
      <p>To your Day ${s.day} lift on ${fmtDay(s.at)}. Leave rows blank if you did fewer sets.</p>
      <label class="field"><span>Exercise</span><select id="laEx">${opts.map(id => `<option value="${id}">${esc(exName(id))}${day.includes(id) ? '' : ' (not on this day)'}</option>`).join('')}</select></label>
      ${[1, 2, 3].map(n => `<div class="grid3 la-row"><span class="la-n">Set ${n}</span>
        <div class="inp"><input id="laW${n}" type="number" inputmode="decimal" min="0" max="2000" placeholder="weight"><em>${wUnit()}</em></div>
        <div class="inp"><input id="laR${n}" type="number" inputmode="numeric" min="1" max="100" placeholder="reps"><em>reps</em></div>
        <div class="inp"><input id="laL${n}" type="number" inputmode="numeric" min="0" max="10" placeholder="RIR"></div></div>`).join('')}
      <div class="sheet-btns"><button class="btn" data-act="sheet-close">Cancel</button><button class="btn primary" data-act="ladd-save" data-id="${s.id}">Add</button></div>`);
  },

  'ladd-save'(el) {
    const s = state.lifts.find(x => x.id === el.dataset.id);
    if (!s) return closeSheet();
    const ex = $('#laEx').value;
    const sets = [];
    for (const n of [1, 2, 3]) {
      const wv = $(`#laW${n}`).value, rv = $(`#laR${n}`).value;
      if (wv === '' && rv === '') continue;
      const w = Number(wv), reps = Math.round(Number(rv));
      if (!(w >= 0 && w <= 2000) || !(reps >= 1 && reps <= 100)) return toast(`Check set ${n}: weight and reps`);
      const lv = $(`#laL${n}`).value, rir = lv === '' ? undefined : Math.min(4, Math.round(Number(lv)));
      if (rir !== undefined && !(rir >= 0)) return toast(`Check set ${n}: RIR`);
      sets.push({ ex, orig: ex, w, reps, r: sets.length, added: true, ...(rir === undefined ? {} : { rir }) });
    }
    if (!sets.length) return toast('Enter at least one set');
    s.sets = [...(s.sets || []), ...sets];
    persist();
    closeSheet();
    render();
    toast(`Added ${sets.length} set${sets.length > 1 ? 's' : ''} of ${esc(exName(ex))}`);
  },

  async ldel(el) {
    const ok = await ask('Delete this lift?', 'It’s removed from your history, and weight suggestions recalculate.',
      [{ label: 'Keep it', value: false, cls: 'primary' }, { label: 'Delete', value: true, cls: 'danger' }]);
    if (!ok) return;
    state.lifts = state.lifts.filter(s => s.id !== el.dataset.id);
    persist();
    render();
  },

  // primer and stretches
  'gd-pause'() {
    if (!guide) return;
    if (guide.paused) guide.resume(); else guide.pause();
    $('#gdPause').textContent = guide.paused ? 'Resume' : 'Pause';
    $('.gd')?.classList.toggle('paused', guide.paused);
  },

  'gd-next'() { guide?.next(); },

  'gd-stop'() {
    if (guide?.step?.kind === 'test') finishTest(guide.step.side);
  },

  'ls-skip-part'() {
    if (!ls || !guide) return;
    const phase = ls.phase;
    guide = null;
    if (ls.kind === 'stretch') return finishRunStretch();
    if (phase === 'primer') { saveLs(); return showLift(); }
    toCheckin();
  },

  async 'ls-end'() {
    if (!ls) return;
    if (ls.kind === 'stretch') { guide = null; return finishRunStretch(); }
    const running = guide && !guide.paused;
    if (running) guide.pause();
    const btns = [{ label: 'Keep going', value: 'keep', cls: 'primary' }, { label: 'Check in', value: 'ci' }];
    if (!ls.sets.length) btns.push({ label: 'Discard', value: 'drop', cls: 'danger' });
    const v = await ask('End the session?', ls.sets.length ? 'You’ll check in with what you’ve done so far.' : 'Nothing logged yet.', btns);
    if (!ls) return;
    if (v === 'ci') return toCheckin();
    if (v === 'drop') return dropLift();
    if (running && guide) guide.resume();
  },

  // lifting
  'ls-step'(el) {
    if (!ls?.cur) return;
    syncCur();
    const ex = curItem().item.ex;
    const d = Number(el.dataset.d);
    if (el.dataset.k === 'w') {
      const inc = Lift.incOf(ex, units());
      ls.cur.w = Lift.loadsOf(ex, units()) ? Lift.stepLoad(ex, ls.cur.w ?? 0, d, units())
        : Math.max(0, Math.round(((ls.cur.w ?? 0) + d * inc) * 100) / 100);
      $('#ls_w').value = ls.cur.w;
      if (!isLevel(ex)) $('#ls_w').closest('.stp').querySelector('em').textContent = loadLabel(ex, ls.cur.w);
    } else {
      ls.cur.reps = Math.max(0, (ls.cur.reps ?? 0) + d);
      $('#ls_r').value = ls.cur.reps;
    }
  },

  'ls-done'() {
    if (!ls || ls.phase !== 'lift') return;
    syncCur();
    const { item } = curItem();
    const ex = item.ex, e = EX[ex];
    const w = e.kind === 'reps' ? null : ls.cur.w;
    const reps = e.kind === 'carry' ? 1 : ls.cur.reps;
    const rir = ls.cur.rir;
    if (e.kind !== 'reps' && !(Number.isFinite(w) && w >= 0 && w <= 2000)) return toast(isLevel(ex) ? 'Enter the bar notch' : 'Enter the weight you used');
    if (!(Number.isInteger(reps) && reps >= 0 && reps <= 100)) return toast('Enter your reps');
    if (e.kind !== 'carry' && rir === undefined) return toast('Tap your RIR: how many reps were left?');
    const set = { ex, orig: item.orig, w, reps, r: ls.ptr.r, ...(rir === undefined ? {} : { rir }) };
    ls.sets.push(set);
    ls.next[ex] = { w, reps };
    audio.vibrate([60]);
    const tip = ls.targets[ex]?.setup ? null : Lift.nextSet(ex, set, ls.st, units());
    if (tip) {
      ls.next[ex] = { w: tip.w, reps };
      (ls.tips ||= {})[ex] = { ...tip, from: set };
    }
    if (ls.targets[ex]?.setup && e.kind !== 'carry') {
      if (!ls.setupList.includes(ex)) ls.setupList.push(ex);
      if (w !== null) {
        const nw = Lift.setupNext(ex, w, rir, units());
        ls.next[ex] = { w: nw, reps: 10 };
        if (nw !== w) toast(`Next set: <b>${fmtW(ex, nw)}</b>`);
      }
    }
    saveLs();
    advance();
  },

  'ls-rir'(el) {
    if (!ls?.cur) return;
    syncCur();
    ls.cur.rir = Number(el.dataset.v);
    document.querySelectorAll('.ex-rir .pp').forEach(x => x.setAttribute('aria-pressed', String(x === el)));
  },

  'ls-opt'(el) {
    closeSheet();
    ls.optAsked = true;
    if (el.dataset.v === '1') return startRest(45);
    for (const b of ls.plan.blocks) if (b.optional) for (const i of b.items) if (!doneOf(i.ex)) ls.skipped.push(i.ex);
    goTo(nextOpen(ls.ptr.b), 0);
  },

  'ls-skip'() {
    if (!ls || ls.phase !== 'lift') return;
    ls.skipped.push(curItem().item.ex);
    ls.cur = null;
    afterRemoval();
  },

  'ls-leave'() {
    if (!ls || ls.phase !== 'lift') return;
    goTo(nextOpen(ls.ptr.b, ls.ptr.b), 0);
  },

  'ls-later'() {
    if (!ls || ls.phase !== 'lift') return;
    syncCur();
    const bi = ls.ptr.b;
    const next = nextOpen(bi, bi);
    if (next < 0) return toast('Nothing else left to do first. This one’s next.');
    laterList().push(bi);
    toast(`${esc(exName(curItem().item.ex))}: later. It comes back after the others.`);
    goTo(next, 0);
  },

  'ls-goto'(el) {
    if (!ls || !['lift', 'rest'].includes(ls.phase)) return;
    const bi = +el.dataset.b, b = ls.plan.blocks[bi];
    if (!b || (ls.phase === 'lift' && bi === ls.ptr.b)) return;
    if (ls.phase === 'lift') syncCur();
    const wasSkipped = b.items.some(i => ls.skipped.includes(i.ex));
    ls.skipped = ls.skipped.filter(x => !b.items.some(i => i.ex === x));
    if (b.optional) ls.optAsked = true;
    restT = null;
    if (wasSkipped) toast(`${esc(exName(b.items[0].ex))} is back on`);
    goTo(bi, 0);
  },

  // From the stretches or the check-in, back to whatever isn't finished.
  'ls-back-lift'() {
    if (!ls || !['cooldown', 'checkin'].includes(ls.phase)) return;
    if (ls.phase === 'checkin') {
      ls.endedAt = null;
      history.pushState({ ls: 1 }, '');
      requestWakeLock();
      startLsLoop();
    }
    guide = null;
    let bi = nextOpen(ls.ptr.b);
    if (bi < 0) bi = ls.plan.blocks.findIndex(b => activeItems(b).length);
    if (bi < 0) {
      ls.skipped = [];
      bi = 0;
    }
    ls.ptr = { b: bi, k: 0, r: doneOf(activeItems(ls.plan.blocks[bi])[0].ex) };
    ls.later = laterList().filter(x => x !== bi);
    ls.cur = null;
    ls.phase = 'lift';
    saveLs();
    showLift();
  },

  'ls-swap'() {
    syncCur();
    const { item } = curItem();
    const opts = [...new Set([item.orig, ...(EX[item.orig]?.alts || []), ...(EX[item.ex].alts || [])])].filter(id => id !== item.ex && EX[id]);
    openSheet(`<h3>Swap exercise</h3>
      <p>Machine taken, or this one doesn’t agree with you? The app remembers your pick.</p>
      <div class="swaps">${opts.map(id => `<button class="swap-opt" data-act="ls-swap-to" data-v="${id}">${figure(EX[id].fig)}<span><b>${esc(EX[id].name)}${EX[id].backup ? ' · just today' : ''}</b><small>${esc(EX[id].why)}</small></span></button>`).join('')}</div>
      <button class="btn wide ghost" data-act="sheet-close">Cancel</button>`);
  },

  'ls-swap-to'(el) {
    const id = el.dataset.v;
    const { item } = curItem();
    // A stand-in for a busy machine (backup) is just for this workout.
    const today = !!EX[id].backup;
    if (id === item.orig) delete state.lift.swaps[item.orig]; else if (!today) state.lift.swaps[item.orig] = id;
    persist();
    item.ex = id;
    ls.targets[id] ||= Lift.target(state, id, ls.st);
    ls.cur = null;
    closeSheet();
    saveLs();
    showLift();
    toast(`Swapped to ${esc(EX[id].name)}${today ? ' for today' : ''}`);
  },

  'ls-note'() {
    syncCur();
    const ex = curItem().item.ex;
    openSheet(`<h3>Machine notes</h3>
      <p>${esc(EX[ex].name)}: seat height, pad position, which machine. Shown next time.</p>
      <textarea id="lsNote" rows="3" maxlength="200" placeholder="Seat 4, back pad 2">${esc(state.lift.notes[ex] || '')}</textarea>
      <div class="sheet-btns"><button class="btn" data-act="sheet-close">Cancel</button><button class="btn primary" data-act="ls-note-save">Save</button></div>`);
  },

  'ls-note-save'() {
    const ex = curItem().item.ex;
    const v = $('#lsNote').value.trim().slice(0, 200);
    if (v) state.lift.notes[ex] = v; else delete state.lift.notes[ex];
    persist();
    closeSheet();
    showLift();
  },

  'ls-tweak'() {
    syncCur();
    tw = { area: null, pain: null };
    openSheet(tweakHTML(), false);
  },

  'tw-area'(el) {
    tw.area = el.dataset.v;
    $('#sheet .sheet-card').innerHTML = tweakHTML();
  },

  'tw-pain'(el) {
    tw.pain = Number(el.dataset.v);
    $('#sheet .sheet-card').innerHTML = tweakHTML();
  },

  'tw-cancel'() {
    tw = null;
    closeSheet();
  },

  'tw-safe'() {
    if (!tw?.area || tw.pain === null) return;
    recordTweak();
    const area = tw.area;
    tw = null;
    closeSheet();
    toast(`Switched the rest of today to ${area}-safe options`);
    applySafe(area);
  },

  'tw-end'() {
    if (!tw?.area) return;
    recordTweak();
    tw = null;
    toCheckin();
  },

  'rest-add'() {
    if (!restT) return;
    restT.end += 15000 / TIME_SCALE;
    if (restLeft() > 3000) restT.beeped = false;
  },

  'rest-skip'() {
    if (!restT) return;
    restT = null;
    showLift();
  },

  // lift check-in
  'lci-back'(el) {
    ls.ci.back = Number(el.dataset.v);
    $$('[data-act=lci-back]').forEach(b => b.setAttribute('aria-pressed', b === el));
  },

  'lci-flag'(el) {
    const k = el.dataset.v;
    ls.ci[k] = !ls.ci[k];
    el.setAttribute('aria-pressed', ls.ci[k]);
  },

  'lci-sh'(el) {
    ls.ci.shoulders = el.dataset.v;
    $$('[data-act=lci-sh]').forEach(b => b.setAttribute('aria-pressed', b === el));
  },

  'lci-save'() {
    if (!ls?.ci) return;
    const c = ls.ci;
    if (c.back === null) return toast('Pick your back score, 0 to 10');
    if (!c.shoulders) return toast('Pick how your shoulders feel');
    c.notes = $('#lciNotes').value.trim().slice(0, 500);
    const end = ls.endedAt || Date.now();
    const durSec = Math.round((end - ls.startedAt) / 1000);
    const s = {
      id: ls.id, at: new Date(ls.startedAt).toISOString(), endedAt: new Date(end).toISOString(),
      day: ls.day, withRun: !!ls.withRun, sets: ls.sets, skipped: ls.skipped, primer: !!ls.primer, cooldown: !!ls.cooldown, setup: ls.setupList || [],
      back: c.back, catch: c.catch, radiating: c.radiating, shoulders: c.shoulders, tweak: ls.tweak, notes: c.notes,
      durSec, kcal: Lift.liftKcal(durSec, state.profile.weight, units()), units: units(), weight: state.profile.weight,
      reset: !!ls.reset, trimmed: !!ls.trim, noLegs: !!ls.noLegs, ...(ls.cardioAfter ? { cardioAfter: true } : {}),
    };
    s.prelim = Lift.liftPrelim(s);
    state.lifts.push(s);
    state.lift.next = null;
    persist();
    store.clearLift();
    ls = null;
    afterLiftDay = s.cardioAfter ? { day: s.day, t: Date.now() } : null;
    showScreen(liftResultHTML(s));
  },
};

// ---- wiring ----------------------------------------------------------------

document.addEventListener('click', e => {
  const tab = e.target.closest('[data-tab]');
  if (tab) {
    view = tab.dataset.tab;
    render();
    window.scrollTo(0, 0);
    return;
  }
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled) return;
  actions[el.dataset.act]?.(el, e);
});

document.addEventListener('change', e => {
  if (e.target.id === 'addTo') {
    $('#addDateF').hidden = e.target.value !== 'new';
    return;
  }
  const el = e.target;
  if (el.id === 'stageSel') return changeStage(+el.value, el);
  if (el.id === 'importFile') return importFile(el.files[0]);
  if (el.name === 'units' && el.closest('#onboard')) return onboardUnits(el.value);
  if (el.dataset.bind) commitBind(el);
});

document.addEventListener('input', e => {
  if (e.target.id === 'ls_w' && ls?.phase === 'lift') {
    const ex = curItem().item.ex;
    if (!isLevel(ex)) e.target.closest('.stp').querySelector('em').textContent = loadLabel(ex, parseFloat(e.target.value));
  }
  const el = e.target;
  if (el.type === 'range' && el.dataset.bind) return commitBind(el, false);
  if (el.id === 'footCount') {
    const n = Math.round(Number(el.value));
    const ok = el.value !== '' && n >= 25 && n <= 55;
    el.classList.toggle('bad', el.value !== '' && !ok);
    $('#countRead').innerHTML = ok ? countReadHTML(n * 4)
      : el.value === '' ? countReadHTML(null) : '<p class="note warn">That’s outside the usual 25–55 range. Try counting again.</p>';
    return;
  }
  if (el.id === 'ciLoad' && isCarry(draft)) {
    const v = Number(el.value);
    $('#ciK').innerHTML = `${bikeBurn({ ...draft, load: loadOk(v, draft.units) ? v : draft.load }).kcal}<small>kcal</small>`;
    return;
  }
  if (draft?.mode === 'bike' && ['ciW', 'ciCal', 'ciHr'].includes(el.id)) {
    const calIn = $('#ciCal')?.value || '', cal = Number(calIn), v = Number($('#ciW')?.value);
    const hIn = $('#ciHr')?.value ?? '', h = Number(hIn);
    const t = {
      ...draft,
      kcalBike: calIn !== '' && cal >= 10 && cal <= 2000 ? Math.round(cal) : null,
      hr: hIn === '' ? (draft.hr?.armband ? draft.hr : null) : h >= 60 && h <= 220 ? { avg: Math.round(h) } : null,
    };
    const k = bikeBurn(t, v >= 30 && v <= 400 ? v : draft.power).kcal;
    $('#ciK').innerHTML = `${k}<small>kcal</small>`;
    return;
  }
  if (draft && ['ciWalk', 'ciRun', 'ciInc'].includes(el.id)) {
    const sp = { walkSpeed: +$('#ciWalk').value || 0, runSpeed: +$('#ciRun').value || 0, incline: +$('#ciInc').value || 0 };
    const t = sessionTotals(draft, sp, draft.weight, draft.units);
    $('#ciK').innerHTML = `${t.kcal}<small>kcal</small>`;
    $('#ciD').innerHTML = `${distVal(t.distKm).toFixed(2)}<small>${dUnit()}</small>`;
  }
});

document.addEventListener('submit', e => {
  if (e.target.id !== 'onboard') return;
  e.preventDefault();
  const f = new FormData(e.target);
  const u = f.get('units') === 'metric' ? 'metric' : 'imperial';
  const L = LIMITS[u];
  const weight = +f.get('weight'), walk = +f.get('walkSpeed'), run = +f.get('runSpeed'), inc = +f.get('incline');
  const within = (v, [lo, hi]) => Number.isFinite(v) && v >= lo && v <= hi;
  const su = u === 'imperial' ? 'mph' : 'km/h';
  if (!within(weight, L.weight)) return toast(`Weight should be ${L.weight[0]}–${L.weight[1]} ${u === 'imperial' ? 'lb' : 'kg'}`);
  if (!within(walk, L.walk)) return toast(`Walk speed should be ${L.walk[0]}–${L.walk[1]} ${su}`);
  if (!within(run, L.run)) return toast(`Run speed should be ${L.run[0]}–${L.run[1]} ${su}`);
  if (run <= walk) return toast('Run speed should be faster than walk speed');
  if (!within(inc, [0, 15])) return toast('Incline should be 0–15%');
  state.profile = { units: u, weight };
  state.treadmill = { walkSpeed: walk, runSpeed: run, incline: inc };
  state.startStage = Math.min(MAX_STAGE, Math.max(1, +f.get('stage') || 1));
  state.onboarded = true;
  persist();
  hideScreen();
  render();
  navigator.storage?.persist?.().catch(() => {});
});

// Android back button mid-workout asks before leaving.
window.addEventListener('popstate', () => {
  if (wk) {
    history.pushState({ wk: 1 }, '');
    actions['wk-end']();
  } else if (ls && ls.kind !== 'stretch' && ls.phase !== 'checkin') {
    history.pushState({ ls: 1 }, '');
    actions['ls-end']();
  }
});

window.addEventListener('beforeunload', e => {
  if (wk) {
    store.saveActive(snapshot());
    e.preventDefault();
    e.returnValue = '';
  } else if (ls && ls.kind !== 'stretch') {
    saveLs();
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    if (wk) {
      requestWakeLock();
      audio.resume();
      loop();
      unqueueWkCues();
    } else if (ls && lsTimer) {
      requestWakeLock();
      audio.resume();
      unqueueRestCues();
      lsLoop();
    } else if (state.onboarded && !$('#screen').classList.contains('on')) {
      render();
    }
  } else if (wk) {
    store.saveActive(snapshot());
    queueWkCues();
  } else if (ls) {
    saveLs();
    queueRestCues();
  }
});

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  installEvt = e;
  if (state.onboarded && !wk) render();
});

window.addEventListener('appinstalled', () => {
  installEvt = null;
  toast('Installed. Open it from your home screen.');
  if (state.onboarded && !wk) render();
});

// Sets Claude sends you as a link. Nothing is saved until you tap Add.
function addSetsSheet(pack) {
  addPack = pack;
  const ids = [...new Set(pack.sets.map(x => x.ex))];
  const list = `<ul class="add-list">${ids.map(id => `<li><b>${esc(exName(id))}</b>${pack.sets.filter(x => x.ex === id).map(x => esc(fmtSet(id, x))).join('<br>')}</li>`).join('')}</ul>`;
  if (!state.lifts.length) {
    addPack = null;
    return openSheet(`<h3>Open this in Run Coach</h3>
      <p>This browser has no lifts saved, so your real ones must be somewhere else. Copy the link, open Run Coach from your home screen, then go to Settings › Add sets from Claude.</p>
      <button class="btn wide" data-act="sheet-close">OK</button>`);
  }
  const recent = [...state.lifts].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 5);
  const match = recent.find(x => x.day === pack.day && Date.now() - Date.parse(x.at) < 3 * 864e5);
  const dateOf = t => new Date(t - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  openSheet(`<h3>Add these sets?</h3>
    ${list}
    <label class="field"><span>Which workout</span><select id="addTo">
      ${recent.map(x => `<option value="${x.id}" ${x === match ? 'selected' : ''}>Day ${x.day} · ${fmtDay(x.at)}</option>`).join('')}
      <option value="new" ${match ? '' : 'selected'}>New Day ${pack.day} workout</option></select></label>
    <label class="field" id="addDateF" ${match ? 'hidden' : ''}><span>Date</span><input id="addDate" type="date" max="${dateOf(Date.now())}" value="${dateOf(Date.now() - 864e5)}"></label>
    <p class="note">If that workout already has one of these exercises, these sets replace the old ones.</p>
    <div class="sheet-btns"><button class="btn" data-act="sheet-close">Cancel</button><button class="btn primary" data-act="add-save">Add</button></div>`);
}

function handleAddLink() {
  if (!location.hash.startsWith('#add=')) return;
  const pack = Lift.parseAddCode(location.hash);
  history.replaceState(history.state, '', location.pathname + location.search);
  if (wk || ls) return toast('Finish your workout first, then tap the link again.');
  if (!pack) return toast('That link didn’t work. Ask Claude for a new one.');
  addSetsSheet(pack);
}
window.addEventListener('hashchange', handleAddLink);

// The one-time setup link for the cloud copy: #sync=<code>.
async function handleSyncLink() {
  const code = Sync.linkCode(location.hash);
  if (!location.hash.startsWith('#sync=')) return;
  history.replaceState(history.state, '', location.pathname + location.search);
  if (!code) return toast('That link didn’t work. Ask Claude for a new one.');
  if (wk || ls) return toast('Finish your workout first, then tap the link again.');
  const ok = await ask('Turn on the cloud copy?', `After every change, a private copy of your rides, lifts and check-ins goes to your own storage at <b>${esc(Sync.host())}</b>. Only do this with a link Claude sent you.`,
    [{ label: 'Cancel', value: false }, { label: 'Turn on', value: true, cls: 'primary' }]);
  if (!ok) return;
  const r = await Sync.pair(code);
  if (!r.ok) return toast(r.error === 'used' ? 'That link was already used or is over 2 days old. Ask Claude for a new one.' : 'Couldn’t reach the cloud. Check your signal and tap the link again.', 5000);
  let cloud = null;
  try { cloud = await Sync.pull(); } catch {}
  if (cloud?.state && Sync.count(cloud.state) - Sync.count(state) >= 3) {
    // Nov 30: a new phone with nothing on it gets the history straight away,
    // before the welcome screens.
    if (!state.onboarded || Sync.count(state) === 0) {
      const n = s => historyText(s?.lifts?.length || 0, s?.sessions?.length || 0);
      const yes = await ask('Bring your history to this phone?', `Your cloud copy from ${fmtDay(cloud.savedAt)}, ${fmtTime(cloud.savedAt)} has ${n(cloud.state)}. It replaces what’s on this phone.`,
        [{ label: 'Not now', value: false }, { label: 'Restore', value: true, cls: 'primary' }]);
      if (yes) {
        if (!store.save(cloud.state)) return toast('Couldn’t save. Is the phone’s storage full?');
        Sync.restored();
        return location.reload();
      }
    }
    render();
    toast('Cloud copy on. The cloud has more history than this phone: Settings › Cloud copy to restore it.', 6000);
    await Sync.push(state);
    return render();
  }
  const p = await Sync.push(state);
  render();
  toast(p.ok ? 'Cloud copy on. Your data is copied.' : 'Cloud copy on. It copies as soon as you’re online.', 4000);
}
window.addEventListener('hashchange', handleSyncLink);
window.addEventListener('online', () => Sync.schedule(() => state, 2000));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') Sync.flush(() => state);
});

// Updates. An installed app can sit open in the background for days and never
// reload, so check for a new version whenever it comes back on screen, and
// switch to it straight away, unless you're mid-workout (then it waits).
let updateReady = false;
function applyUpdate() {
  if (!updateReady || wk || ls) return;
  updateReady = false;
  location.reload();
}

if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then(reg => {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      reg.update().catch(() => {});
      applyUpdate();
    });
  }).catch(e => console.warn('Service worker failed', e));
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return;   // the very first install: nothing to refresh
    updateReady = true;
    applyUpdate();
  });
}

render();
handleAddLink();
handleSyncLink();
Sync.schedule(() => state, 3000);

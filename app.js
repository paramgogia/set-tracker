import { write, readAll, STORES } from './db.js';
import { toXlsx } from './xlsx.js';

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const view = $('#view'), sheet = $('#sheet'), askBox = $('#ask');
let data = Object.fromEntries(STORES.map(s => [s, []]));
let tab = 'today', openSession = null, month = null, toastTimer;

const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const pad = n => String(n).padStart(2, '0');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const at = k => new Date(k + 'T12:00');
const longDate = k => at(k).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
const monthName = k => at(k + '-01').toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
let date = todayKey(), lastDay = date;

const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const CHECK = svg('M4 13l5 5L20 6'), BACK = svg('M15 5l-7 7 7 7'), NEXT = svg('M9 5l7 7-7 7'), UP = svg('M6 14l6-6 6 6'), PLUS = svg('M12 5v14M5 12h14'), MINUS = svg('M5 12h14'), CLOSE = svg('M6 6l12 12M18 6L6 18'), MORE = svg('M5 12h.01M12 12h.01M19 12h.01').replace('2.4', '4'), INFO = svg('M12 21a9 9 0 100-18 9 9 0 000 18zM12 11v5M12 8h.01');
const COLORS = ['Red', 'Blue', 'Yellow', 'Green', 'Black'];

const byOrder = (a, b) => a.order - b.order;
const exercisesOf = id => data.exercises.filter(e => e.partId === id).sort(byOrder);
const partOf = id => data.parts.find(p => p.id === id);
const imagesOf = id => data.images.filter(i => i.exId === id);
const doneCount = s => s.entries.reduce((n, e) => n + e.sets.filter(x => x.done).length, 0);
const setCount = s => s.entries.reduce((n, e) => n + e.sets.filter(x => !x.removed).length, 0);
// A set keeps its planned reps. actual is set only when different reps were done; removed hides it for that day.
const repsOf = x => x.actual ?? x.reps;
const touched = x => x.done || x.removed;
const unit = () => localStorage.getItem('set-tracker-unit') || 'kg';
const inUnit = w => Math.round((w.unit === unit() ? w.value : unit() === 'lb' ? w.value * 2.2046226 : w.value / 2.2046226) * 10) / 10;

async function refresh() {
  data = await readAll();
  data.parts.sort(byOrder);
}
async function save(ops, redraw = true) {
  try { await write(ops); await refresh(); if (redraw) render(); return true; }
  catch (e) { console.error(e); toast('Could not save. Free up iPhone storage and try again.'); return false; }
}
function toast(msg, undo) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button>Undo</button>' : ''}`;
  if (undo) t.querySelector('button').onclick = () => { t.className = ''; undo(); };
  t.className = 'on';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, undo ? 7000 : 3000);
}
// Resolves true only when the action button is tapped.
function ask(title, text, action, cancel = 'Cancel', danger = true) {
  askBox.innerHTML = `<h1>${esc(title)}</h1><p class="soft">${esc(text)}</p><button class="action ${danger ? 'red' : ''}" id="yes">${esc(action)}</button><button class="action quiet" id="no">${esc(cancel)}</button>`;
  return new Promise(ok => {
    let yes = false;
    $('#yes').onclick = () => { yes = true; askBox.close(); };
    $('#no').onclick = () => askBox.close();
    askBox.onclose = () => ok(yes);
    askBox.showModal();
  });
}
const sheetTop = title => `<div class="sheettop"><h1>${esc(title)}</h1><button type="button" class="icon" id="cancel" aria-label="Close">${CLOSE}</button></div>`;
const showSheet = () => { if (!sheet.open) sheet.showModal(); sheet.scrollTop = 0; $('#cancel').onclick = () => sheet.close(); };
const shiftDay = (k, n) => { const d = at(k); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
// Steps "10" by one rep and "30 sec" by five seconds. Returns null for other text.
function bump(v, dir) {
  const m = /^(\d+)( sec)?$/.exec(v);
  if (!m) return null;
  const n = Math.min(999, Math.max(1, Number(m[1]) + dir * (m[2] ? 5 : 1)));
  return n + (m[2] || '');
}
const SAMPLE = [
  ['Chest', [['Bench press', '12,10,8'], ['Incline dumbbell press', '12,10,8'], ['Push-up', '12,12,12']]],
  ['Back', [['Lat pulldown', '12,10,8'], ['Seated row', '12,10,8'], ['Dumbbell row', '10,10,10']]],
  ['Legs', [['Squat', '10,8,8'], ['Leg press', '12,12,10'], ['Calf raise', '15,15,15']]],
  ['Shoulders', [['Overhead press', '10,8,8'], ['Lateral raise', '12,12,12']]],
  ['Arms', [['Biceps curl', '12,10,8'], ['Triceps pushdown', '12,10,8']]],
];
async function addSample() {
  if (data.parts.length) return;
  const ops = SAMPLE.flatMap(([name, list], i) => {
    const id = uid();
    return [['parts', 'put', { id, name, color: i, order: i }], ...list.map(([n, reps], order) => ['exercises', 'put', { id: uid(), partId: id, name: n, reps: reps.split(','), steps: '', links: [], order }])];
  });
  if (await save(ops)) toast('Sample plan added. Change anything in Exercises.');
}

// A session is a snapshot, so history never changes when the plan does. Ticked sets always survive a plan edit.
function buildSession(partId, day) {
  const part = partOf(partId), saved = data.sessions.find(s => s.partId === partId && s.date === day);
  if (saved && day !== todayKey()) return structuredClone(saved);
  const entries = exercisesOf(partId).map(e => {
    const old = saved?.entries.find(x => x.exId === e.id)?.sets || [];
    const sets = e.reps.map((reps, i) => old[i] && touched(old[i]) ? { ...old[i] } : { reps, done: false });
    old.slice(sets.length).filter(x => x.done).forEach(x => sets.push({ ...x }));
    return { exId: e.id, name: e.name, sets };
  });
  saved?.entries.forEach(x => {
    const sets = x.sets.filter(s => s.done);
    if (sets.length && !entries.some(e => e.exId === x.exId)) entries.push({ exId: x.exId, name: x.name, sets: structuredClone(sets) });
  });
  return { id: saved?.id || uid(), date: day, partId, partName: part.name, color: part.color, entries };
}

function render() {
  $$('nav button').forEach(b => b.dataset.tab === tab ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  ({ today: openSession ? renderChecklist : renderToday, weight: renderWeight, history: renderHistory, exercises: renderExercises })[tab]();
}
const installNotice = () => !(navigator.standalone || matchMedia('(display-mode: standalone)').matches) && /iPhone|iPad|Macintosh.*Mobile/.test(navigator.userAgent)
  ? '<p class="notice">Before you add anything: tap Share, then Add to Home Screen, and use the app from its icon.</p>' : '';

function lastTrained(id) {
  const k = data.sessions.filter(s => s.partId === id && s.date < date && doneCount(s)).map(s => s.date).sort().pop();
  if (!k) return 'Not trained yet';
  const n = Math.round((at(date) - at(k)) / 864e5);
  const rel = date === todayKey() ? 'ago' : 'before';
  return `Last trained ${plural(n, 'day')} ${rel}`;
}
function renderToday() {
  const parts = data.parts.filter(p => exercisesOf(p.id).length || data.sessions.some(s => s.partId === p.id && s.date === date));
  if (!parts.length) {
    view.innerHTML = `<div class="page">${installNotice()}<h1>Build your first workout</h1><p class="soft">Add an exercise with its sets and reps. It then shows here as a checklist to tick off.</p>
      <button class="action" id="create">${PLUS}Create exercise</button>${data.parts.length ? '' : '<button class="action quiet" id="sample">Start with a sample plan</button>'}</div>`;
    $('#create').onclick = () => openExercise();
    if ($('#sample')) $('#sample').onclick = addSample;
    return;
  }
  const today = todayKey(), when = date === today ? 'Today' : date === shiftDay(today, -1) ? 'Yesterday' : longDate(date);
  view.innerHTML = `<div class="page">${installNotice()}<h1>What are you training?</h1>
    <div class="days"><button class="icon" id="prev" aria-label="Previous day">${BACK}</button><label><b>${when}</b>${date === today ? `<span class="soft">${longDate(date)}</span>` : ''}<input id="date" type="date" value="${date}" max="${today}" aria-label="Choose a date"></label><button class="icon" id="next" aria-label="Next day" ${date >= today ? 'disabled' : ''}>${NEXT}</button></div>
    ${parts.map(p => {
      const s = buildSession(p.id, date), d = doneCount(s), n = setCount(s);
      return `<button class="part c${p.color} ${d ? 'going' : ''}" data-part="${esc(p.id)}"><span class="plate" aria-hidden="true">${d && d === n ? CHECK : ''}</span><span class="what"><b>${esc(p.name)}</b><span>${d ? (d === n ? `Done, ${plural(d, 'set')}` : `Continue, ${d} of ${n} sets done`) : `${plural(s.entries.length, 'exercise')}. ${lastTrained(p.id)}`}</span></span>${NEXT}</button>`;
    }).join('')}</div>`;
  const go = k => { date = k && k <= todayKey() ? k : todayKey(); render(); };
  $('#prev').onclick = () => go(shiftDay(date, -1));
  $('#next').onclick = () => go(shiftDay(date, 1));
  $('#date').onchange = e => go(e.target.value);
  $$('[data-part]').forEach(b => { b.onclick = () => { openSession = buildSession(b.dataset.part, date); view.scrollTo(0, 0); render(); }; });
}

const safeUrl = s => { try { const u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); return /^https?:$/.test(u.protocol) && u.hostname.includes('.') ? u.href : null; } catch { return null; } };
function detailsHtml(id) {
  const e = data.exercises.find(x => x.id === id), shots = imagesOf(id);
  if (!e || !(e.steps || e.links.length || shots.length)) return '';
  const links = e.links.map(l => {
    const u = safeUrl(l);
    if (!u) return '';
    const host = new URL(u).hostname.replace(/^www\.|^m\./, '');
    if (/\.(png|jpe?g|gif|webp|avif)$/i.test(new URL(u).pathname)) return `<img class="shot" loading="lazy" referrerpolicy="no-referrer" alt="${esc(e.name)}" src="${esc(u)}">`;
    return `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${/(^|\.)youtube\.com$|^youtu\.be$/.test(host) ? 'Watch on YouTube' : 'Open ' + esc(host)}</a>`;
  }).join('');
  return `${e.steps ? `<p class="steps">${esc(e.steps)}</p>` : ''}${shots.map(i => `<img class="shot" alt="${esc(e.name)}" src="${esc(i.src)}">`).join('')}<div class="links">${links}</div>`;
}

const reopen = s => partOf(s.partId) ? buildSession(s.partId, s.date) : structuredClone(data.sessions.find(x => x.id === s.id) || s);

function renderChecklist() {
  const s = openSession;
  let sel = null; // the set whose reps adjuster is showing, as [exercise, set]
  view.innerHTML = `<div class="c${s.color}"><header class="band"><div><div class="bandtop"><button id="back">${BACK}Body parts</button><span>${s.date === todayKey() ? 'Today' : longDate(s.date)}</span><button class="icon" id="menu" aria-label="Workout options">${MORE}</button></div>
    <h1><span>${esc(s.partName)}</span><span class="count" id="count" role="status"></span></h1><div class="sleeve" id="sleeve" aria-hidden="true"></div></div></header>
    <div class="list"><p class="hint soft" id="hint">Tap a set when you finish it.</p>${s.entries.map((e, i) => `<section class="ex"><div class="exhead"><h2>${esc(e.name)}</h2>${detailsHtml(e.exId) ? `<button class="icon" data-how="${i}" aria-label="How to do ${esc(e.name)}">${INFO}</button>` : ''}<button class="icon" data-opt="${i}" aria-label="Options for ${esc(e.name)}">${MORE}</button></div>
      <div class="sets" id="sets${i}"></div><div class="adjust" id="adj${i}" hidden></div></section>`).join('')}
      <button class="action" id="finish">Finish workout</button></div></div>`;

  const persist = async () => {
    const op = s.entries.some(e => e.sets.some(touched)) ? ['sessions', 'put', structuredClone(s)] : ['sessions', 'delete', s.id];
    if (!await save([op], false) && openSession === s) { openSession = reopen(s); if (tab === 'today') render(); }
  };
  const drawTop = () => {
    const d = doneCount(s), n = setCount(s);
    $('#count').textContent = !n ? 'All skipped' : d === n ? 'All sets done' : `${d} of ${n} sets`;
    $('#sleeve').innerHTML = s.entries.map((e, i) => e.sets.filter(x => !x.removed).map((x, j) => `<i class="${x.done ? 'on' : ''} ${i && !j ? 'gap' : ''}"></i>`).join('')).join('');
    $('#hint').hidden = d > 0;
    $('#finish').hidden = !d;
  };
  const drawSets = i => {
    const { sets } = s.entries[i];
    $('#sets' + i).innerHTML = sets.map((x, j) => {
      const picked = sel && sel[0] === i && sel[1] === j, v = repsOf(x);
      return `<button class="set ${v.length > 3 ? 'long' : ''} ${x.removed ? 'skipped' : ''} ${picked ? 'picked' : ''}" data-s="${i}-${j}" aria-pressed="${x.done}" aria-label="Set ${j + 1}, ${esc(v)}${/^\d+$/.test(v) ? ' reps' : ''}${x.removed ? ', skipped' : x.done ? ', done' : ''}"><span>${esc(v)}</span>${x.removed ? '<small>Skipped</small>' : x.actual ? `<small>of ${esc(x.reps)}</small>` : x.done ? CHECK : ''}</button>`;
    }).join('');
    $$(`#sets${i} [data-s]`).forEach(b => { b.onclick = () => tapSet(i, Number(b.dataset.s.split('-')[1])); });
  };
  const drawAdjust = i => {
    const box = $('#adj' + i), j = sel && sel[0] === i ? sel[1] : null, x = j === null ? null : s.entries[i].sets[j];
    box.hidden = !x?.done;
    if (!x?.done) return void (box.innerHTML = '');
    const can = bump(repsOf(x), 1) !== null;
    box.innerHTML = `<div class="adjtop"><b>Set ${j + 1}, ${/ sec$/.test(x.reps) ? 'time' : 'reps'} you did</b><button class="text" data-untick>Not done</button></div>
      <div class="stepper"><button data-dec aria-label="Fewer" ${can ? '' : 'disabled'}>${MINUS}</button><input value="${esc(repsOf(x))}" maxlength="12" autocomplete="off" aria-label="What you did in set ${j + 1}" ${/^\d+$/.test(x.reps) ? 'inputmode="numeric"' : ''}><button data-inc aria-label="More" ${can ? '' : 'disabled'}>${PLUS}</button></div>`;
    const set = v => { if (v === x.reps) delete x.actual; else x.actual = v; drawSets(i); drawTop(); persist(); };
    const input = box.querySelector('input');
    const step = dir => { const v = bump(repsOf(x), dir); if (v === null) return; set(v); input.value = v; };
    box.querySelector('[data-dec]').onclick = () => step(-1);
    box.querySelector('[data-inc]').onclick = () => step(1);
    input.onfocus = () => input.select();
    input.onkeydown = e => { if (e.key === 'Enter') input.blur(); };
    input.onchange = () => {
      const v = input.value.trim();
      if (/^0+$/.test(v)) toast('For no reps, tap Not done.');
      else if (v && v !== repsOf(x) && x.done) set(v);
      input.value = repsOf(x);
      const off = bump(repsOf(x), 1) === null;
      box.querySelector('[data-dec]').disabled = box.querySelector('[data-inc]').disabled = off;
    };
    box.querySelector('[data-untick]').onclick = () => { x.done = false; delete x.actual; sel = null; drawSets(i); drawAdjust(i); drawTop(); persist(); };
  };
  // Keeps the tapped set under the finger when an adjuster above it closes.
  const tapSet = (i, j) => {
    const x = s.entries[i].sets[j], top = () => $(`[data-s="${i}-${j}"]`).getBoundingClientRect().top;
    const before = top(), old = sel;
    if (x.removed) { delete x.removed; sel = null; persist(); }
    else if (!x.done) { x.done = true; sel = [i, j]; persist(); }
    else sel = old && old[0] === i && old[1] === j ? null : [i, j];
    if (old && old[0] !== i) { drawSets(old[0]); drawAdjust(old[0]); }
    drawSets(i);
    drawAdjust(i);
    drawTop();
    view.scrollTop += top() - before;
    $('#adj' + i).scrollIntoView({ block: 'nearest' });
    $(`[data-s="${i}-${j}"]`).focus({ preventScroll: true });
  };
  const skipRest = i => s.entries[i].sets.forEach(x => { if (!x.done) x.removed = true; });

  s.entries.forEach((_, i) => drawSets(i));
  drawTop();
  $$('[data-how]').forEach(b => {
    b.onclick = () => {
      const e = s.entries[b.dataset.how];
      sheet.innerHTML = sheetTop(e.name) + detailsHtml(e.exId);
      showSheet();
    };
  });
  $$('[data-opt]').forEach(b => {
    b.onclick = () => {
      const i = Number(b.dataset.opt), e = s.entries[i], ex = data.exercises.find(x => x.id === e.exId);
      const draw = () => {
        sheet.innerHTML = `${sheetTop(e.name)}<p class="soft">Skip sets you will not do ${s.date === todayKey() ? 'today' : 'that day'}. Your plan stays the same.</p>
          ${e.sets.map((x, j) => `<div class="row"><span class="what"><b>Set ${j + 1}</b><span class="soft">${esc(repsOf(x))}${/^\d+$/.test(repsOf(x)) ? ' reps' : ''}${x.done ? ', done' : x.removed ? ', skipped' : ''}</span></span><button class="pill" data-skip="${j}">${x.removed ? 'Put back' : 'Skip'}</button></div>`).join('')}
          ${e.sets.some(x => !touched(x)) ? '<button class="action" id="rest">Skip the rest of this exercise</button>' : ''}
          ${ex ? '<button class="action quiet" id="editex">Edit exercise</button>' : ''}`;
        showSheet();
        const apply = () => { sel = null; drawSets(i); s.entries.forEach((_, k) => drawAdjust(k)); drawTop(); persist(); };
        $$('#sheet [data-skip]').forEach(k => { k.onclick = () => { const x = e.sets[k.dataset.skip]; if (x.removed) delete x.removed; else { x.removed = true; x.done = false; delete x.actual; } apply(); const y = sheet.scrollTop; draw(); sheet.scrollTop = y; }; });
        if ($('#rest')) $('#rest').onclick = () => { skipRest(i); apply(); sheet.close(); };
        if (ex) $('#editex').onclick = () => openExercise(ex);
      };
      draw();
    };
  });
  const leave = () => { openSession = null; view.scrollTo(0, 0); render(); };
  $('#finish').onclick = async () => {
    const d = doneCount(s), left = setCount(s) - d;
    if (left) {
      if (!await ask(`${plural(d, 'set')} done, ${left} left`, `Finishing marks the ${left === 1 ? 'last set' : `other ${left} sets`} as skipped.`, 'Finish workout', 'Keep going', false)) return;
      s.entries.forEach((_, i) => skipRest(i));
      await persist();
      if (openSession !== s) return;
    }
    leave();
    toast(`${s.partName} done, ${plural(d, 'set')}`);
  };
  $('#menu').onclick = () => {
    const any = s.entries.some(e => e.sets.some(touched));
    sheet.innerHTML = `${sheetTop(s.partName)}<button class="action" id="addex">${PLUS}Add an exercise</button>${any ? '<button class="action quiet danger" id="delw">Delete this workout</button>' : ''}`;
    showSheet();
    $('#addex').onclick = () => openExercise(null, partOf(s.partId) ? s.partId : undefined);
    if (any) $('#delw').onclick = async () => {
      const copy = structuredClone(s);
      if (!await save([['sessions', 'delete', s.id]], false)) return;
      sheet.close();
      leave();
      toast('Workout deleted', () => save([['sessions', 'put', copy]]));
    };
  };
  $('#back').onclick = leave;
}

let weightDay = null; // null follows today
function renderWeight() {
  const list = [...data.weights].sort((a, b) => b.id.localeCompare(a.id)), day = weightDay || todayKey();
  const here = list.find(w => w.id === day), near = list.find(w => w.id < day) || list[list.length - 1];
  const start = here || near;
  view.innerHTML = `<div class="page"><div class="pagehead"><h1>Body weight</h1><div class="seg" role="group" aria-label="Unit">${['kg', 'lb'].map(u => `<button type="button" data-u="${u}" aria-pressed="${u === unit()}">${u}</button>`).join('')}</div></div>
    <form id="wf" novalidate><div class="days"><button type="button" class="icon" id="prev" aria-label="Previous day">${BACK}</button><label><b>${day === todayKey() ? 'Today' : longDate(day)}</b><span class="soft">${here ? 'Saved. Change it below.' : 'Not logged yet'}</span><input id="wdate" type="date" value="${day}" max="${todayKey()}" aria-label="Choose a date"></label><button type="button" class="icon" id="next" aria-label="Next day" ${day >= todayKey() ? 'disabled' : ''}>${NEXT}</button></div>
    <div class="stepper scale"><button type="button" id="wless" aria-label="0.1 less">${MINUS}</button><span><input id="wval" type="text" inputmode="decimal" aria-label="Weight in ${unit()}" placeholder="0.0" autocomplete="off" value="${start ? inUnit(start).toFixed(1) : ''}"><b>${unit()}</b></span><button type="button" id="wmore" aria-label="0.1 more">${PLUS}</button></div>
    <p class="err" id="werr" role="alert"></p><button class="action">${here ? 'Update weight' : 'Save weight'}</button>${here ? '<button type="button" class="action quiet danger" id="wdel">Delete this entry</button>' : ''}</form>
    ${list.length ? '<h2>Log</h2>' : ''}${list.map((w, i) => { const prev = list[i + 1], diff = prev ? Math.round((inUnit(w) - inUnit(prev)) * 10) / 10 : null; return `<button class="row" data-w="${w.id}"><span class="what"><b>${longDate(w.id)}${w.id.slice(0, 4) !== todayKey().slice(0, 4) ? ', ' + w.id.slice(0, 4) : ''}</b><span class="soft">${diff === null ? 'First entry' : diff === 0 ? 'No change' : `${diff > 0 ? 'Up' : 'Down'} ${Math.abs(diff)} ${unit()}`}</span></span><span class="num">${inUnit(w).toFixed(1)} ${unit()}</span>${NEXT}</button>`; }).join('')}</div>`;
  const go = k => { weightDay = !k || k >= todayKey() ? null : k; render(); };
  $('#prev').onclick = () => go(shiftDay(day, -1));
  $('#next').onclick = () => go(shiftDay(day, 1));
  $('#wdate').onchange = e => go(e.target.value);
  $$('[data-w]').forEach(b => { b.onclick = () => { go(b.dataset.w); view.scrollTo(0, 0); }; });
  $$('[data-u]').forEach(b => { b.onclick = () => { localStorage.setItem('set-tracker-unit', b.dataset.u); render(); }; });
  const value = () => Number($('#wval').value.trim().replace(',', '.'));
  const step = d => { const v = value(); if (v > 0) { $('#wval').value = (Math.round((v + d) * 10) / 10).toFixed(1); $('#werr').textContent = ''; } else $('#wval').focus(); };
  $('#wless').onclick = () => step(-0.1);
  $('#wmore').onclick = () => step(0.1);
  $('#wval').onfocus = e => e.target.select();
  if (here) $('#wdel').onclick = async () => { if (await save([['weights', 'delete', day]])) toast('Entry deleted', () => save([['weights', 'put', here]])); };
  $('#wf').onsubmit = async e => {
    e.preventDefault();
    const v = value();
    if (!(v >= 20 && v <= 700)) return void ($('#werr').textContent = `Enter your weight in ${unit()}, such as ${unit() === 'kg' ? '72.5' : '160'}.`);
    if (await save([['weights', 'put', { id: day, value: v, unit: unit() }]])) toast('Weight saved');
  };
}

function renderHistory() {
  const keys = [...new Set([...data.sessions.filter(doneCount).map(s => s.date), ...data.weights.map(w => w.id)].map(k => k.slice(0, 7)))].sort().reverse();
  if (!month || (month !== 'all' && !keys.includes(month))) month = keys[0] || 'all';
  const has = k => month === 'all' || k.startsWith(month);
  const sessions = data.sessions.filter(s => has(s.date) && doneCount(s)).sort((a, b) => b.date.localeCompare(a.date));
  const weights = data.weights.filter(w => has(w.id)).sort((a, b) => a.id.localeCompare(b.id));
  const name = month === 'all' ? 'All time' : monthName(month), days = [...new Set(sessions.map(s => s.date))];
  view.innerHTML = `<div class="page"><select class="title" id="pick" aria-label="Period">${keys.map(k => `<option value="${k}" ${k === month ? 'selected' : ''}>${monthName(k)}</option>`).join('')}<option value="all" ${month === 'all' ? 'selected' : ''}>All time</option></select>
    <p class="soft">${plural(days.length, 'training day')}, ${plural(sessions.reduce((n, s) => n + doneCount(s), 0), 'set')} done</p>
    <button class="action" id="export">Export ${month === 'all' ? 'all time' : name} to Excel</button>
    ${days.map(k => `<h2>${longDate(k)}${month === 'all' ? ', ' + k.slice(0, 4) : ''}</h2>${sessions.filter(s => s.date === k).map(s => `<button class="row c${s.color}" data-open="${esc(s.id)}"><span class="disc"></span><span class="what"><b>${esc(s.partName)}</b><span class="soft">${s.entries.filter(e => e.sets.some(x => x.done)).map(e => esc(e.name)).join(', ')}</span></span><span class="num">${plural(doneCount(s), 'set')}</span>${NEXT}</button>`).join('')}`).join('') || '<p class="soft">Workouts appear here after you tick your first set.</p>'}
    <h2>Backup</h2><p class="soft">Everything is stored only on this phone. Deleting the app can delete it, so save a backup to iCloud Drive each month.</p>
    <button class="action quiet" id="backup">Save a backup</button><button class="action quiet" id="restore">Restore a backup</button><input type="file" id="file" accept=".json,application/json" hidden></div>`;
  $('#pick').onchange = e => { month = e.target.value; render(); };
  $$('[data-open]').forEach(b => {
    b.onclick = () => {
      const s = data.sessions.find(x => x.id === b.dataset.open);
      date = s.date;
      openSession = reopen(s);
      tab = 'today'; view.scrollTo(0, 0); render();
    };
  });
  $('#export').onclick = () => {
    if (!sessions.length && !weights.length) return toast('There is nothing to export yet.');
    const rows = [...sessions].reverse().flatMap(s => s.entries.filter(e => e.sets.some(x => x.done)).map(e => {
      const done = e.sets.filter(x => x.done), plain = done.every(x => /^\d+$/.test(repsOf(x)));
      return [s.date, s.partName, e.name, done.length, e.sets.length, e.sets.map(x => x.reps).join(', '), done.map(repsOf).join(', '), plain ? done.reduce((n, x) => n + Number(repsOf(x)), 0) : ''];
    }));
    share(toXlsx([
      { name: 'Workouts', title: `Workouts, ${name}`, cols: [['Date', 12, 'date'], ['Body Part', 18, 'text'], ['Exercise', 32, 'text'], ['Sets Done', 12, 'number'], ['Sets Planned', 14, 'number'], ['Planned Reps', 22, 'text'], ['Reps Done', 22, 'text'], ['Total Reps', 12, 'number']], rows },
      { name: 'Body Weight', title: `Body weight, ${name}`, cols: [['Date', 12, 'date'], [`Weight (${unit()})`, 16, 'decimal']], rows: weights.map(w => [w.id, inUnit(w)]) },
    ]), `Set Tracker ${name}.xlsx`);
  };
  $('#backup').onclick = () => share(new Blob([JSON.stringify({ app: 'set-tracker', version: 1, ...data })], { type: 'application/json' }), `Set_Tracker_backup_${todayKey()}.json`);
  $('#restore').onclick = () => $('#file').click();
  $('#file').onchange = e => restore(e.target.files[0]);
}

async function restore(file) {
  let clean;
  try {
    const d = JSON.parse(await file.text());
    const must = ok => { if (!ok) throw new Error('invalid backup'); };
    const t = (v, max = 5000) => { must(typeof v === 'string' && v.length <= max); return v; };
    const color = v => { must(Number.isInteger(v) && v >= 0 && v < COLORS.length); return v; };
    const order = v => { must(Number.isFinite(v)); return v; };
    const day = v => { must(/^\d{4}-\d\d-\d\d$/.test(v) && !isNaN(at(v))); return v; };
    const id = v => { must(t(v, 60)); return v; };
    must(d.app === 'set-tracker');
    clean = {
      parts: d.parts.map(p => ({ id: id(p.id), name: t(p.name), color: color(p.color), order: order(p.order) })),
      exercises: d.exercises.map(x => ({ id: id(x.id), partId: id(x.partId), name: t(x.name), reps: x.reps.map(r => t(r, 20)), steps: t(x.steps), links: x.links.map(l => t(l)), order: order(x.order) })),
      images: d.images.map(i => { must(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(i.src)); return { id: id(i.id), exId: id(i.exId), src: i.src }; }),
      sessions: d.sessions.map(s => ({ id: id(s.id), date: day(s.date), partId: id(s.partId), partName: t(s.partName), color: color(s.color), entries: s.entries.map(en => ({ exId: id(en.exId), name: t(en.name), sets: en.sets.map(x => ({ reps: t(x.reps, 20), done: x.done === true, ...(x.removed === true && x.done !== true ? { removed: true } : {}), ...(x.actual !== undefined && x.done === true ? { actual: t(x.actual, 20) } : {}) })) })) })),
      weights: d.weights.map(w => { must(Number.isFinite(w.value) && ['kg', 'lb'].includes(w.unit)); return { id: day(w.id), value: w.value, unit: w.unit }; }),
    };
  } catch (e) { console.warn(e); return toast('That file is not a Set Tracker backup.'); }
  const ops = STORES.flatMap(s => clean[s].filter(x => !data[s].some(y => y.id === x.id)
    && !(s === 'sessions' && data.sessions.some(y => y.date === x.date && y.partId === x.partId))).map(x => [s, 'put', x]));
  if (await save(ops)) toast('Backup restored');
}

async function share(blob, filename) {
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.maxTouchPoints > 1 && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch (e) { if (e.name !== 'AbortError') toast('Could not open the share sheet. Tap the button again.'); }
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

function renderExercises() {
  view.innerHTML = `<div class="page"><h1>Exercises</h1><button class="action" id="create">${PLUS}Create exercise</button>
    ${data.parts.map(p => `<div class="parthead c${p.color}"><span class="plate small" aria-hidden="true"></span><h2>${esc(p.name)}</h2><button class="icon" data-p="${esc(p.id)}" aria-label="Edit ${esc(p.name)}">${MORE}</button></div>
      ${exercisesOf(p.id).map((e, i) => `<div class="row"><button class="what" data-e="${esc(e.id)}"><b>${esc(e.name)}</b><span class="soft">${plural(e.reps.length, 'set')}: ${e.reps.map(esc).join(', ')}</span></button>${i ? `<button class="icon" data-up="${esc(e.id)}" aria-label="Move ${esc(e.name)} up">${UP}</button>` : ''}</div>`).join('')}
      <button class="addto" data-add="${esc(p.id)}">${PLUS}Add to ${esc(p.name)}</button>`).join('') || '<p class="soft">Create one, or start with a sample plan and change it.</p><button class="action quiet" id="sample">Start with a sample plan</button>'}</div>`;
  if ($('#sample')) $('#sample').onclick = addSample;
  $('#create').onclick = () => openExercise();
  $$('[data-add]').forEach(b => { b.onclick = () => openExercise(null, b.dataset.add); });
  $$('[data-e]').forEach(b => { b.onclick = () => openExercise(data.exercises.find(e => e.id === b.dataset.e)); });
  $$('[data-p]').forEach(b => { b.onclick = () => openPart(partOf(b.dataset.p)); });
  $$('[data-up]').forEach(b => {
    b.onclick = () => {
      const l = exercisesOf(data.exercises.find(e => e.id === b.dataset.up).partId), i = l.findIndex(e => e.id === b.dataset.up);
      [l[i - 1], l[i]] = [l[i], l[i - 1]];
      save(l.map((e, order) => ['exercises', 'put', { ...e, order }]));
    };
  });
}

const colorPick = c => `<div class="label">Plate colour</div><div class="pick">${COLORS.map((n, i) => `<button type="button" class="c${i}" data-col="${i}" aria-label="${n}" aria-pressed="${i === c}"></button>`).join('')}</div>`;
function bindColors(set) {
  $$('#sheet [data-col]').forEach(b => { b.onclick = () => { $$('#sheet [data-col]').forEach(x => x.setAttribute('aria-pressed', x === b)); set(Number(b.dataset.col)); }; });
}

function openPart(p) {
  let color = p.color;
  sheet.innerHTML = `<form>${sheetTop('Edit body part')}<label>Name<input id="pname" maxlength="40" value="${esc(p.name)}" autocomplete="off"></label>${colorPick(color)}<p class="err" id="err" role="alert"></p><button class="action">Save body part</button><button type="button" class="action quiet danger" id="del">Delete body part</button></form>`;
  bindColors(c => { color = c; });
  showSheet();
  sheet.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const name = $('#pname').value.trim();
    if (!name) return void ($('#err').textContent = 'Enter a name.');
    if (data.parts.some(x => x.id !== p.id && x.name.toLowerCase() === name.toLowerCase())) return void ($('#err').textContent = 'You already have this body part.');
    if (await save([['parts', 'put', { ...p, name, color }]])) sheet.close();
  };
  $('#del').onclick = async () => {
    const ex = exercisesOf(p.id);
    if (!await ask(`Delete ${p.name}?`, `${ex.length ? `Its ${plural(ex.length, 'exercise')} will be deleted too. ` : ''}Past workouts are kept.`, 'Delete body part')) return;
    const ops = [['parts', 'delete', p.id], ...ex.map(e => ['exercises', 'delete', e.id]), ...ex.flatMap(e => imagesOf(e.id)).map(i => ['images', 'delete', i.id])];
    if (await save(ops, false)) { if (openSession?.partId === p.id) openSession = null; sheet.close(); render(); }
  };
}

// Shrinks a photo so backups stay small.
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * k));
    c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
  } finally { URL.revokeObjectURL(url); }
}

// Brings an open workout up to date after its plan changes.
function redrawPlan() {
  if (openSession) openSession = reopen(openSession);
  const y = view.scrollTop;
  render();
  view.scrollTop = y;
}
function openExercise(e, partId) {
  const id = e?.id || uid();
  let reps = e ? [...e.reps] : ['12', '10', '8'], shots = imagesOf(id).map(i => ({ ...i })), color = data.parts.length % COLORS.length, loading = 0, saving = false;
  let part = e?.partId || partId || data.parts[0]?.id || 'new';
  const kindOf = l => l.every(v => /^\d+$/.test(v)) ? 'reps' : l.every(v => /^\d+ sec$/.test(v)) ? 'sec' : 'text';
  let kind = kindOf(reps);
  const extras = !!(e && (e.steps || e.links.length || shots.length));
  sheet.innerHTML = `<form novalidate>${sheetTop(e ? 'Edit exercise' : 'Create exercise')}
    <label>Exercise name<input id="ename" maxlength="80" placeholder="Bench press" value="${esc(e?.name || '')}" autocomplete="off" autocapitalize="sentences"></label>
    <div class="label">Body part</div><div class="chips" id="parts">${data.parts.map(p => `<button type="button" class="chip c${p.color}" data-pp="${esc(p.id)}"><span class="plate tiny" aria-hidden="true"></span>${esc(p.name)}</button>`).join('')}<button type="button" class="chip" data-pp="new">${PLUS}New</button></div>
    <div id="newpart"><label>New body part name<input id="npname" maxlength="40" placeholder="Chest" autocomplete="off"></label>${colorPick(color)}</div>
    <div class="label">Count in</div><div class="seg" role="group" aria-label="Count in">${[['reps', 'Reps'], ['sec', 'Seconds'], ['text', 'Text']].map(([k, n]) => `<button type="button" data-kind="${k}">${n}</button>`).join('')}</div>
    <div class="setshead"><div class="label">Sets</div><div class="stepper"><button type="button" id="less" aria-label="One set fewer">${MINUS}</button><output id="nsets"></output><button type="button" id="more" aria-label="One set more">${PLUS}</button></div></div>
    <div class="reps" id="reps"></div><button type="button" class="text" id="same">Use set 1 for every set</button>
    <details ${extras ? 'open' : ''}><summary>How to do it (optional)</summary>
    <label>Steps<textarea id="esteps" maxlength="3000" placeholder="Feet flat, shoulders back">${esc(e?.steps || '')}</textarea></label>
    <label>YouTube or web links, one per line<textarea id="elinks" maxlength="4000" inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false">${esc((e?.links || []).join('\n'))}</textarea></label>
    <div class="label">Photos</div><div class="thumbs" id="thumbs"></div><button type="button" class="pill" id="addshot">Add photos</button><input type="file" id="shot" accept="image/*" multiple hidden></details>
    <p class="err" id="err" role="alert"></p><button class="action">Save exercise</button>
    ${e ? '<button type="button" class="action quiet danger" id="del">Delete exercise</button>' : ''}</form>`;
  const fail = m => { $('#err').textContent = m; $('#err').scrollIntoView({ block: 'center' }); };
  const drawReps = () => {
    $('#nsets').textContent = reps.length;
    $('#same').hidden = reps.length < 2;
    $$('#sheet [data-kind]').forEach(b => b.setAttribute('aria-pressed', b.dataset.kind === kind));
    $('#reps').innerHTML = reps.map((r, i) => `<label>Set ${i + 1}<input data-r="${i}" maxlength="12" ${kind === 'text' ? '' : 'inputmode="numeric"'} value="${esc(kind === 'sec' ? r.replace(' sec', '') : r)}" autocomplete="off"></label>`).join('');
    $$('[data-r]').forEach(x => { x.oninput = () => { const v = x.value.trim(); reps[x.dataset.r] = kind === 'sec' && v ? v + ' sec' : v; }; x.onfocus = () => x.select(); });
  };
  const drawShots = () => {
    $('#thumbs').innerHTML = shots.map((s, i) => `<div><img alt="Photo ${i + 1}" src="${esc(s.src)}"><button type="button" class="text danger" data-x="${i}">Remove</button></div>`).join('');
    $$('[data-x]').forEach(b => { b.onclick = () => { shots.splice(b.dataset.x, 1); drawShots(); }; });
  };
  const togglePart = () => { $('#newpart').hidden = part !== 'new'; $$('[data-pp]').forEach(b => b.setAttribute('aria-pressed', b.dataset.pp === part)); };
  drawReps(); drawShots(); togglePart(); bindColors(c => { color = c; });
  $$('[data-pp]').forEach(b => { b.onclick = () => { part = b.dataset.pp; togglePart(); }; });
  $$('#sheet [data-kind]').forEach(b => {
    b.onclick = () => {
      const from = kind;
      kind = b.dataset.kind;
      // Keep the numbers when switching; text without a number gets a sensible start.
      if (kind !== from && kind !== 'text') reps = reps.map(v => (parseInt(v, 10) || (kind === 'sec' ? 30 : 10)) + (kind === 'sec' ? ' sec' : ''));
      drawReps();
    };
  });
  $('#same').onclick = () => { reps = reps.map(() => reps[0]); drawReps(); };
  // Return closes the keyboard instead of saving a half-filled form.
  sheet.querySelector('form').onkeydown = ev => { if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') { ev.preventDefault(); ev.target.blur(); } };
  $('#less').onclick = () => { if (reps.length > 1) { reps.pop(); drawReps(); } };
  $('#more').onclick = () => { if (reps.length < 12) { reps.push(reps[reps.length - 1]); drawReps(); } };
  $('#addshot').onclick = () => $('#shot').click();
  $('#shot').onchange = async ev => {
    const files = [...ev.target.files];
    loading++;
    for (const f of files) {
      try { const src = await shrink(f); shots.push({ id: uid(), exId: id, src }); }
      catch { toast('That photo could not be opened. Try a JPEG or PNG.'); }
    }
    loading--;
    if ($('#thumbs')) drawShots();
  };
  showSheet();
  sheet.querySelector('form').onsubmit = async ev => {
    ev.preventDefault();
    if (saving) return;
    if (loading) return fail('Photos are still being added. Try again in a moment.');
    const name = $('#ename').value.trim(), clean = reps.map(r => r.trim());
    if (!name) return fail('Enter the exercise name.');
    if (clean.some(r => !r)) return fail(`Enter the ${kind === 'sec' ? 'seconds' : 'reps'} for every set.`);
    if (kind !== 'text' && clean.some(r => !(parseInt(r, 10) > 0) || !/^\d+( sec)?$/.test(r))) return fail('Use whole numbers above 0, or choose Text.');
    const links = $('#elinks').value.split('\n').map(l => l.trim()).filter(Boolean), bad = links.find(l => !safeUrl(l));
    if (bad) return fail(`This link does not look right: ${bad}`);
    const ops = [];
    let target = part;
    if (target === 'new') {
      const pn = $('#npname').value.trim();
      if (!pn) return fail('Enter the body part name.');
      const same = data.parts.find(p => p.name.toLowerCase() === pn.toLowerCase());
      target = same?.id || uid();
      if (!same) ops.push(['parts', 'put', { id: target, name: pn, color, order: Math.max(-1, ...data.parts.map(p => p.order)) + 1 }]);
    }
    const order = e && e.partId === target ? e.order : Math.max(-1, ...exercisesOf(target).map(x => x.order)) + 1;
    ops.push(['exercises', 'put', { id, partId: target, name, reps: clean, steps: $('#esteps').value.trim(), links, order }]);
    imagesOf(id).filter(i => !shots.some(s => s.id === i.id)).forEach(i => ops.push(['images', 'delete', i.id]));
    shots.filter(s => !data.images.some(i => i.id === s.id)).forEach(s => ops.push(['images', 'put', s]));
    saving = true;
    const ok = await save(ops, false);
    saving = false;
    if (ok) { sheet.close(); redrawPlan(); toast('Exercise saved'); }
  };
  if (e) $('#del').onclick = async () => {
    if (await ask(`Delete ${e.name}?`, 'Past workouts are kept.', 'Delete exercise') && await save([['exercises', 'delete', id], ...imagesOf(id).map(i => ['images', 'delete', i.id])], false)) { sheet.close(); redrawPlan(); }
  };
}

$$('nav button').forEach(b => {
  b.onclick = () => {
    if (tab === 'today' && b.dataset.tab === 'today') openSession = null;
    tab = b.dataset.tab;
    // Pick up plan edits made in the Exercises tab.
    if (tab === 'today' && openSession && partOf(openSession.partId)) openSession = buildSession(openSession.partId, openSession.date);
    view.scrollTo(0, 0);
    render();
  };
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  const now = todayKey();
  if (now === lastDay) return;
  if (date === lastDay) date = now;
  lastDay = now;
  if (!sheet.open && !openSession) render();
});
refresh().then(() => {
  // Reopening mid-workout returns to the checklist.
  const open = data.sessions.filter(s => s.date === date && partOf(s.partId)).map(s => buildSession(s.partId, date)).filter(s => doneCount(s) < setCount(s));
  if (open.length === 1) openSession = open[0];
  render();
}, e => { console.error(e); view.innerHTML = '<div class="page"><h1>Your data could not be opened</h1><p>Close the app fully and open it again. If you are in Private Browsing, turn it off.</p></div>'; });
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.error);
// An error clears as soon as its form is edited.
document.addEventListener('input', e => { const m = e.target.closest('form')?.querySelector('.err'); if (m) m.textContent = ''; });
// Tapping outside closes sheets that hold no unsaved typing.
sheet.addEventListener('click', e => { if (e.target === sheet && !sheet.querySelector('form')) { const b = sheet.getBoundingClientRect(); if (e.clientY < b.top) sheet.close(); } });

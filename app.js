import { write, readAll, STORES } from './db.js';
import { toXlsx } from './xlsx.js';

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const view = $('#view'), sheet = $('#sheet');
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

const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const CHECK = svg('M4 13l5 5L20 6'), BACK = svg('M15 5l-7 7 7 7'), UP = svg('M6 14l6-6 6 6'), PLUS = svg('M12 5v14M5 12h14'), MINUS = svg('M5 12h14');
const COLORS = ['Red', 'Blue', 'Yellow', 'Green', 'Black'];

const byOrder = (a, b) => a.order - b.order;
const exercisesOf = id => data.exercises.filter(e => e.partId === id).sort(byOrder);
const partOf = id => data.parts.find(p => p.id === id);
const imagesOf = id => data.images.filter(i => i.exId === id);
const doneCount = s => s.entries.reduce((n, e) => n + e.sets.filter(x => x.done).length, 0);
const setCount = s => s.entries.reduce((n, e) => n + e.sets.length, 0);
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
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'on';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, 3500);
}

// A session is a snapshot, so history never changes when the plan does. Ticked sets always survive a plan edit.
function buildSession(partId, day) {
  const part = partOf(partId), saved = data.sessions.find(s => s.partId === partId && s.date === day);
  if (saved && day !== todayKey()) return structuredClone(saved);
  const entries = exercisesOf(partId).map(e => {
    const old = saved?.entries.find(x => x.exId === e.id)?.sets || [];
    const sets = e.reps.map((reps, i) => old[i]?.done ? { ...old[i] } : { reps, done: false });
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

function renderToday() {
  const parts = data.parts.filter(p => exercisesOf(p.id).length || data.sessions.some(s => s.partId === p.id && s.date === date));
  view.innerHTML = `<div class="page">${installNotice()}<h1>${parts.length ? 'What are you training?' : 'Build your first workout'}</h1>
    ${parts.length ? `<label class="datebar"><span class="soft">${date === todayKey() ? 'Today' : 'Logging'}</span><input id="date" type="date" value="${date}" max="${todayKey()}"></label>
    ${parts.map(p => { const s = buildSession(p.id, date), d = doneCount(s); return `<button class="part c${p.color}" data-part="${esc(p.id)}"><b>${esc(p.name)}</b><span>${d ? `${d} of ${setCount(s)} sets` : plural(s.entries.length, 'exercise')}</span></button>`; }).join('')}`
    : '<p class="soft">Add an exercise with its body part, sets and reps. It then appears here as a checklist.</p><button class="action" id="create">Create exercise</button>'}</div>`;
  if ($('#create')) $('#create').onclick = () => openExercise();
  if ($('#date')) $('#date').onchange = e => { date = e.target.value && e.target.value <= todayKey() ? e.target.value : todayKey(); render(); };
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
  return `<details><summary>Details</summary>${e.steps ? `<p class="steps">${esc(e.steps)}</p>` : ''}${shots.map(i => `<img class="shot" alt="${esc(e.name)}" src="${esc(i.src)}">`).join('')}<div class="links">${links}</div></details>`;
}

function renderChecklist() {
  const s = openSession;
  view.innerHTML = `<div class="c${s.color}"><header class="band"><div><div class="bandtop"><button id="back">${BACK}Body parts</button><span>${s.date === todayKey() ? 'Today' : longDate(s.date)}</span></div>
    <h1><span>${esc(s.partName)}</span><span class="count" id="count" role="status"></span></h1>
    <div class="sleeve" aria-hidden="true">${s.entries.map((e, i) => e.sets.map((_, j) => `<i data-k="${i}-${j}" class="${i && !j ? 'gap' : ''}"></i>`).join('')).join('')}</div></div></header>
    <div class="list">${s.entries.map((e, i) => `<section class="ex"><div class="exhead"><h2>${esc(e.name)}</h2><span id="n${i}"></span></div>
      <div class="sets">${e.sets.map((x, j) => `<button class="set ${x.reps.length > 3 ? 'long' : ''}" data-s="${i}-${j}" aria-label="Set ${j + 1}, ${esc(x.reps)} reps"><span>${esc(x.reps)}</span>${CHECK}</button>`).join('')}</div>${detailsHtml(e.exId)}</section>`).join('')}</div></div>`;
  const sync = () => {
    $('#count').textContent = doneCount(s) === setCount(s) ? 'All sets done' : `${doneCount(s)} of ${setCount(s)} sets`;
    s.entries.forEach((e, i) => {
      $('#n' + i).textContent = `${e.sets.filter(x => x.done).length} of ${e.sets.length}`;
      e.sets.forEach((x, j) => {
        $(`[data-s="${i}-${j}"]`).setAttribute('aria-pressed', x.done);
        $(`[data-k="${i}-${j}"]`).classList.toggle('on', x.done);
      });
    });
  };
  $$('[data-s]').forEach(b => {
    b.onclick = async () => {
      const [i, j] = b.dataset.s.split('-').map(Number), x = s.entries[i].sets[j];
      x.done = !x.done;
      sync();
      const op = doneCount(s) ? ['sessions', 'put', structuredClone(s)] : ['sessions', 'delete', s.id];
      if (!await save([op], false)) { x.done = !x.done; if (openSession === s && tab === 'today') sync(); }
    };
  });
  $('#back').onclick = () => { openSession = null; view.scrollTo(0, 0); render(); };
  sync();
}

function renderWeight() {
  const list = [...data.weights].sort((a, b) => b.id.localeCompare(a.id));
  view.innerHTML = `<div class="page"><h1>Body weight</h1><form id="wf">
    <label>Date<input id="wdate" type="date" value="${todayKey()}" max="${todayKey()}" required></label>
    <div class="scale"><input id="wval" type="text" inputmode="decimal" aria-label="Weight in ${unit()}" placeholder="0.0" autocomplete="off"><b>${unit()}</b></div>
    <div class="seg">${['kg', 'lb'].map(u => `<button type="button" data-u="${u}" aria-pressed="${u === unit()}">${u === 'kg' ? 'Kilograms' : 'Pounds'}</button>`).join('')}</div>
    <p class="err" id="werr" role="alert"></p><button class="action">Save weight</button></form>
    ${list.length ? '<h2>Log</h2>' : '<p class="soft">Save your weight each day. The change from the last entry appears here.</p>'}
    ${list.map((w, i) => { const prev = list[i + 1], diff = prev ? Math.round((inUnit(w) - inUnit(prev)) * 10) / 10 : null; return `<div class="row"><span class="what"><b>${longDate(w.id)}${w.id.slice(0, 4) !== todayKey().slice(0, 4) ? ', ' + w.id.slice(0, 4) : ''}</b><span class="soft">${diff === null ? 'First entry' : diff === 0 ? 'No change' : `${diff > 0 ? 'Up' : 'Down'} ${Math.abs(diff)} ${unit()}`}</span></span><span class="num">${inUnit(w).toFixed(1)}</span><button class="text danger" data-del="${w.id}" aria-label="Delete weight for ${longDate(w.id)}">Delete</button></div>`; }).join('')}</div>`;
  const fill = () => { const w = data.weights.find(x => x.id === $('#wdate').value); $('#wval').value = w ? inUnit(w) : ''; };
  fill();
  $('#wdate').onchange = fill;
  $$('[data-u]').forEach(b => { b.onclick = () => { localStorage.setItem('set-tracker-unit', b.dataset.u); render(); }; });
  $$('[data-del]').forEach(b => { b.onclick = () => { if (confirm(`Delete the weight for ${longDate(b.dataset.del)}?`)) save([['weights', 'delete', b.dataset.del]]); }; });
  $('#wf').onsubmit = async e => {
    e.preventDefault();
    const value = Number($('#wval').value.trim().replace(',', '.')), id = $('#wdate').value;
    if (!(value >= 20 && value <= 700)) return void ($('#werr').textContent = `Enter your weight in ${unit()}, such as ${unit() === 'kg' ? '72.5' : '160'}.`);
    if (!id || id > todayKey()) return void ($('#werr').textContent = 'Choose today or an earlier date.');
    if (await save([['weights', 'put', { id, value, unit: unit() }]])) { document.activeElement?.blur(); toast('Weight saved'); }
  };
}

function renderHistory() {
  const keys = [...new Set([...data.sessions.map(s => s.date), ...data.weights.map(w => w.id)].map(k => k.slice(0, 7)))].sort().reverse();
  if (!month || (month !== 'all' && !keys.includes(month))) month = keys[0] || 'all';
  const has = k => month === 'all' || k.startsWith(month);
  const sessions = data.sessions.filter(s => has(s.date)).sort((a, b) => b.date.localeCompare(a.date));
  const weights = data.weights.filter(w => has(w.id)).sort((a, b) => a.id.localeCompare(b.id));
  const name = month === 'all' ? 'All time' : monthName(month), days = [...new Set(sessions.map(s => s.date))];
  view.innerHTML = `<div class="page"><select class="title" id="pick" aria-label="Period">${keys.map(k => `<option value="${k}" ${k === month ? 'selected' : ''}>${monthName(k)}</option>`).join('')}<option value="all" ${month === 'all' ? 'selected' : ''}>All time</option></select>
    <p class="soft">${plural(days.length, 'training day')}, ${plural(sessions.reduce((n, s) => n + doneCount(s), 0), 'set')} done</p>
    <button class="action" id="export">Export ${name} to Excel</button>
    ${days.map(k => `<h2>${longDate(k)}${month === 'all' ? ', ' + k.slice(0, 4) : ''}</h2>${sessions.filter(s => s.date === k).map(s => `<button class="row c${s.color}" data-open="${esc(s.id)}"><span class="disc"></span><span class="what"><b>${esc(s.partName)}</b><span class="soft">${s.entries.filter(e => e.sets.some(x => x.done)).map(e => esc(e.name)).join(', ')}</span></span><span class="num">${doneCount(s)} of ${setCount(s)}</span></button>`).join('')}`).join('') || '<p class="soft">Workouts appear here after you tick your first set.</p>'}
    <h2>Backup</h2><p class="soft">Everything is stored only on this phone. Deleting the app can delete it, so save a backup to iCloud Drive each month.</p>
    <div class="foot"><button class="text" id="backup">Save a backup</button><button class="text" id="restore">Restore a backup</button></div><input type="file" id="file" accept=".json,application/json" hidden></div>`;
  $('#pick').onchange = e => { month = e.target.value; render(); };
  $$('[data-open]').forEach(b => {
    b.onclick = () => {
      const s = data.sessions.find(x => x.id === b.dataset.open);
      date = s.date;
      openSession = partOf(s.partId) ? buildSession(s.partId, s.date) : structuredClone(s);
      tab = 'today'; view.scrollTo(0, 0); render();
    };
  });
  $('#export').onclick = () => {
    if (!sessions.length && !weights.length) return toast('There is nothing to export yet.');
    const rows = [...sessions].reverse().flatMap(s => s.entries.filter(e => e.sets.some(x => x.done)).map(e => {
      const done = e.sets.filter(x => x.done), plain = done.every(x => /^\d+$/.test(x.reps));
      return [s.date, s.partName, e.name, done.length, e.sets.length, done.map(x => x.reps).join(', '), plain ? done.reduce((n, x) => n + Number(x.reps), 0) : ''];
    }));
    share(toXlsx([
      { name: 'Workouts', title: `Workouts, ${name}`, cols: [['Date', 12, 'date'], ['Body Part', 18, 'text'], ['Exercise', 32, 'text'], ['Sets Done', 12, 'number'], ['Sets Planned', 14, 'number'], ['Reps in Each Set', 24, 'text'], ['Total Reps', 12, 'number']], rows },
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
      sessions: d.sessions.map(s => ({ id: id(s.id), date: day(s.date), partId: id(s.partId), partName: t(s.partName), color: color(s.color), entries: s.entries.map(en => ({ exId: id(en.exId), name: t(en.name), sets: en.sets.map(x => ({ reps: t(x.reps, 20), done: x.done === true })) })) })),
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
  view.innerHTML = `<div class="page"><h1>Exercises</h1><button class="action" id="create">Create exercise</button>
    ${data.parts.map(p => `<div class="parthead c${p.color}"><span class="disc"></span><h2>${esc(p.name)}</h2><button class="text" data-p="${esc(p.id)}" aria-label="Edit ${esc(p.name)}">Edit</button></div>
      ${exercisesOf(p.id).map((e, i) => `<div class="row"><button class="what" data-e="${esc(e.id)}"><b>${esc(e.name)}</b><span class="soft">${plural(e.reps.length, 'set')}: ${e.reps.map(esc).join(', ')}</span></button>${i ? `<button class="icon" data-up="${esc(e.id)}" aria-label="Move ${esc(e.name)} up">${UP}</button>` : ''}</div>`).join('') || '<p class="soft">No exercises yet.</p>'}
      <button class="text" data-add="${esc(p.id)}">Add to ${esc(p.name)}</button>`).join('') || '<p class="soft">Create an exercise and name its body part, such as Chest or Legs.</p>'}</div>`;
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
  sheet.innerHTML = `<form><h1>Edit body part</h1><label>Name<input id="pname" maxlength="40" value="${esc(p.name)}" autocomplete="off"></label>${colorPick(color)}<p class="err" id="err" role="alert"></p><button class="action">Save body part</button><div class="foot"><button type="button" class="text" id="cancel">Cancel</button><button type="button" class="text danger" id="del">Delete body part</button></div></form>`;
  bindColors(c => { color = c; });
  sheet.showModal();
  $('#cancel').onclick = () => sheet.close();
  sheet.querySelector('form').onsubmit = async e => {
    e.preventDefault();
    const name = $('#pname').value.trim();
    if (!name) return void ($('#err').textContent = 'Enter a name.');
    if (data.parts.some(x => x.id !== p.id && x.name.toLowerCase() === name.toLowerCase())) return void ($('#err').textContent = 'You already have this body part.');
    if (await save([['parts', 'put', { ...p, name, color }]])) sheet.close();
  };
  $('#del').onclick = async () => {
    const ex = exercisesOf(p.id);
    if (!confirm(`Delete ${p.name}${ex.length ? ` and its ${plural(ex.length, 'exercise')}` : ''}? Past workouts are kept.`)) return;
    const ops = [['parts', 'delete', p.id], ...ex.map(e => ['exercises', 'delete', e.id]), ...ex.flatMap(e => imagesOf(e.id)).map(i => ['images', 'delete', i.id])];
    if (openSession?.partId === p.id) openSession = null;
    if (await save(ops)) sheet.close();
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

function openExercise(e, partId) {
  const id = e?.id || uid();
  let reps = e ? [...e.reps] : ['12', '10', '8'], shots = imagesOf(id).map(i => ({ ...i })), color = data.parts.length % COLORS.length, loading = 0, saving = false;
  const chosen = e?.partId || partId || data.parts[0]?.id || 'new';
  sheet.innerHTML = `<form><h1>${e ? 'Edit exercise' : 'Create exercise'}</h1>
    <label>Exercise name<input id="ename" maxlength="80" placeholder="Bench press" value="${esc(e?.name || '')}" autocomplete="off"></label>
    <label>Body part<select id="epart">${data.parts.map(p => `<option value="${esc(p.id)}" ${p.id === chosen ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}<option value="new" ${chosen === 'new' ? 'selected' : ''}>New body part</option></select></label>
    <div id="newpart"><label>New body part name<input id="npname" maxlength="40" placeholder="Chest" autocomplete="off"></label>${colorPick(color)}</div>
    <div class="label">Sets</div><div class="stepper"><button type="button" id="less" aria-label="One set fewer">${MINUS}</button><output id="nsets"></output><button type="button" id="more" aria-label="One set more">${PLUS}</button></div>
    <div class="label">Reps in each set</div><div class="reps" id="reps"></div>
    <label>Steps or description (optional)<textarea id="esteps" maxlength="3000">${esc(e?.steps || '')}</textarea></label>
    <label>YouTube or web links, one per line (optional)<textarea id="elinks" maxlength="4000" inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false">${esc((e?.links || []).join('\n'))}</textarea></label>
    <div class="label">Photos (optional)</div><div class="thumbs" id="thumbs"></div><button type="button" class="text" id="addshot">Add photos</button><input type="file" id="shot" accept="image/*" multiple hidden>
    <p class="err" id="err" role="alert"></p><button class="action">Save exercise</button>
    <div class="foot"><button type="button" class="text" id="cancel">Cancel</button>${e ? '<button type="button" class="text danger" id="del">Delete exercise</button>' : ''}</div></form>`;
  const fail = m => { $('#err').textContent = m; $('#err').scrollIntoView({ block: 'center' }); };
  const drawReps = () => {
    $('#nsets').textContent = reps.length;
    $('#reps').innerHTML = reps.map((r, i) => `<label>Set ${i + 1}<input data-r="${i}" maxlength="12" value="${esc(r)}" autocomplete="off"></label>`).join('');
    $$('[data-r]').forEach(x => { x.oninput = () => { reps[x.dataset.r] = x.value; }; x.onfocus = () => x.select(); });
  };
  const drawShots = () => {
    $('#thumbs').innerHTML = shots.map((s, i) => `<div><img alt="Photo ${i + 1}" src="${esc(s.src)}"><button type="button" class="text danger" data-x="${i}">Remove</button></div>`).join('');
    $$('[data-x]').forEach(b => { b.onclick = () => { shots.splice(b.dataset.x, 1); drawShots(); }; });
  };
  const togglePart = () => { $('#newpart').hidden = $('#epart').value !== 'new'; };
  drawReps(); drawShots(); togglePart(); bindColors(c => { color = c; });
  $('#epart').onchange = togglePart;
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
  sheet.showModal();
  $('#cancel').onclick = () => sheet.close();
  sheet.querySelector('form').onsubmit = async ev => {
    ev.preventDefault();
    if (saving) return;
    if (loading) return fail('Photos are still being added. Try again in a moment.');
    const name = $('#ename').value.trim(), clean = reps.map(r => r.trim());
    if (!name) return fail('Enter the exercise name.');
    if (clean.some(r => !r)) return fail('Enter the reps for every set.');
    const links = $('#elinks').value.split('\n').map(l => l.trim()).filter(Boolean), bad = links.find(l => !safeUrl(l));
    if (bad) return fail(`This link does not look right: ${bad}`);
    const ops = [];
    let part = $('#epart').value;
    if (part === 'new') {
      const pn = $('#npname').value.trim();
      if (!pn) return fail('Enter the body part name.');
      const same = data.parts.find(p => p.name.toLowerCase() === pn.toLowerCase());
      part = same?.id || uid();
      if (!same) ops.push(['parts', 'put', { id: part, name: pn, color, order: Math.max(-1, ...data.parts.map(p => p.order)) + 1 }]);
    }
    const order = e && e.partId === part ? e.order : Math.max(-1, ...exercisesOf(part).map(x => x.order)) + 1;
    ops.push(['exercises', 'put', { id, partId: part, name, reps: clean, steps: $('#esteps').value.trim(), links, order }]);
    imagesOf(id).filter(i => !shots.some(s => s.id === i.id)).forEach(i => ops.push(['images', 'delete', i.id]));
    shots.filter(s => !data.images.some(i => i.id === s.id)).forEach(s => ops.push(['images', 'put', s]));
    saving = true;
    const ok = await save(ops);
    saving = false;
    if (ok) { sheet.close(); toast('Exercise saved'); }
  };
  if (e) $('#del').onclick = async () => {
    if (confirm(`Delete ${e.name}? Past workouts are kept.`) && await save([['exercises', 'delete', id], ...imagesOf(id).map(i => ['images', 'delete', i.id])])) sheet.close();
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

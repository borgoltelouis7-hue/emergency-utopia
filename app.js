const $ = s => document.querySelector(s);
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
let s = null, last = '', known = null, audio, showAll = false, z = 10;
const drafts = new Map();

function toast(t) { const x = $('#toast'); x.textContent = t; x.classList.add('show'); setTimeout(() => x.classList.remove('show'), 3000); }
const post = (url, obj, method = 'POST') => fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj || {}) });
async function api(url, obj, method) {
  try {
    const r = await post(url, obj, method);
    if (!r.ok) { toast((await r.json()).error); return false; }
    return true;
  } catch { toast('Keine Verbindung.'); return false; }
}
const get = async url => { const r = await fetch(url); return r.ok ? r.json() : []; };
async function send(obj) { const ok = await api('/api/dispatch', obj); if (ok) { last = ''; await load(); } return ok; }
const button = (text, fn, cls) => { const b = el('button', text, cls); b.type = 'button'; b.onclick = fn; return b; };
const time = t => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
const date = t => new Date(t).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' });
function input(name, placeholder, value = '', type = 'input') { const i = el(type); i.name = name; i.placeholder = placeholder; i.value = value; return i; }
function form(fields, label, submit) {
  const f = el('form', undefined, 'row'); f.append(...fields, el('button', label, 'greenbtn'));
  f.onsubmit = e => { e.preventDefault(); submit(Object.fromEntries(new FormData(f)), f); };
  return f;
}

/* ---------- Fenster ---------- */
const wins = new Map();
function openWin(key, title, draw, small) {
  let w = wins.get(key);
  if (w) { w.hidden = false; w.style.zIndex = ++z; w.task?.remove(); return; }
  w = el('div', undefined, 'win' + (small ? ' small' : ''));
  const bar = el('div', undefined, 'titlebar'), body = el('div', undefined, 'body');
  bar.append(el('span', title),
    button('–', () => { w.hidden = true; w.task = button(title, () => openWin(key)); $('#taskbar').append(w.task); }),
    button('□', () => w.classList.toggle('max')),
    button('✕', () => { w.task?.remove(); w.remove(); wins.delete(key); }));
  bar.onpointerdown = e => {
    if (e.target.closest('button') || w.classList.contains('max')) return;
    const dx = e.clientX - w.offsetLeft, dy = e.clientY - w.offsetTop;
    bar.setPointerCapture(e.pointerId);
    bar.onpointermove = m => { w.style.left = Math.max(0, m.clientX - dx) + 'px'; w.style.top = Math.max(0, m.clientY - dy) + 'px'; };
    bar.onpointerup = () => bar.onpointermove = null;
  };
  w.onpointerdown = () => w.style.zIndex = ++z;
  w.append(bar, body); w.style.zIndex = ++z; wins.set(key, w); $('#appView').append(w);
  draw(body);
}

/* ---------- Akten ---------- */
function akten(art, felder, nurLeitung) {
  return async function draw(body, edit) {
    const list = await get('/api/akten/' + art), search = input('suche', 'Suchen …'), out = el('div');
    body.replaceChildren();
    if (!nurLeitung || s.me.admin) body.append(form(
      [input('titel', felder[0], edit?.titel), input('info', felder[1], edit?.info), input('text', felder[2], edit?.text, 'textarea')],
      edit ? 'Änderung speichern' : 'Anlegen',
      async d => { if (await api('/api/akten', { ...d, art, id: edit?.id })) draw(body); }));
    const show = () => {
      out.replaceChildren(...list.filter(r => (r.titel + r.info + r.text).toLowerCase().includes(search.value.toLowerCase())).map(r => {
        const box = el('div', undefined, 'item'), foot = el('footer');
        box.append(el('b', r.titel), el('div', r.info, 'mute'), el('p', r.text, 'pre'), el('small', r.von + ' · ' + date(r.zeit)));
        if (r.darf && (!nurLeitung || s.me.admin)) foot.append(button('Bearbeiten', () => draw(body, r)),
          button('Löschen', async () => { if (confirm(r.titel + ' löschen?') && await api('/api/akten', { id: r.id }, 'DELETE')) draw(body); }));
        box.append(foot); return box;
      }));
      if (!out.children.length) out.append(el('p', 'Keine Einträge.', 'mute'));
    };
    search.oninput = show; const top = el('div', undefined, 'row'); top.append(search); body.append(top, out); show();
  };
}
function table(head, rows) {
  const wrap = el('div', undefined, 'scroll'), t = el('table'), h = el('tr');
  h.append(...head.map(x => el('th', x))); t.append(h);
  for (const cells of rows) { const tr = el('tr'); for (const c of cells) { const td = el('td'); td.append(c ?? ''); tr.append(td); } t.append(tr); }
  wrap.append(t); return wrap;
}
async function mitarbeiter(body, edit) {
  const list = await get('/api/mitarbeiter');
  body.replaceChildren();
  if (s.me.admin) {
    const admin = el('label', ' Leitung (Admin)', 'tag'), box = input('admin', '', 'on'); box.type = 'checkbox'; box.checked = !!edit?.admin; admin.prepend(box);
    const user = input('user', 'Benutzername', edit?.user), pass = input('pass', edit ? 'Neues Passwort (leer = gleich)' : 'Passwort (min. 8)'); pass.type = 'password'; pass.autocomplete = 'new-password';
    const name = input('name', 'Name im RP', edit?.name); user.required = name.required = true;
    body.append(form([user, pass, name, input('nummer', 'Dienstnummer', edit?.nummer), input('rang', 'Rang (z. B. Cadet)', edit?.rang), admin], edit ? 'Speichern' : 'Mitarbeiter anlegen',
      async d => { if (await api('/api/beamte', { ...d, id: edit?.id })) mitarbeiter(body); }));
  }
  body.append(table(['Nr.', 'Name', 'Rang', ''], list.map(u => {
    const act = el('span');
    if (s.me.admin) act.append(button('Bearbeiten', () => mitarbeiter(body, u)), ' ',
      button('Löschen', async () => { if (confirm(u.name + ' löschen?') && await api('/api/beamte', { id: u.id }, 'DELETE')) mitarbeiter(body); }));
    return [u.nummer, u.name, u.rang, act];
  })));
}
async function stempeluhr(body) {
  const list = await get('/api/stempel');
  const dauer = e => { const m = Math.round(((e.ende || Date.now()) - e.start) / 60000); return Math.floor(m / 60) + ' h ' + (m % 60) + ' min'; };
  body.replaceChildren(
    button(s.me.onDuty ? 'Dienst beenden' : 'Dienst beginnen', async () => { if (await send({ action: s.me.onDuty ? 'duty_off' : 'duty_on' })) stempeluhr(body); }, s.me.onDuty ? '' : 'greenbtn'),
    table(['Name', 'Beginn', 'Ende', 'Dauer'], list.map(e => [e.name, date(e.start), e.ende ? date(e.ende) : 'läuft', dauer(e)])));
}
function fahndungen(body) {
  body.replaceChildren(el('p', 'Alle BOLOs der Leitstelle.', 'mute'), el('div'));
  body.dataset.bolo = '1'; drawBolo(body.lastChild);
  body.append(form([input('title', 'Kennzeichen / Name'), input('text', 'Grund')], 'Ausschreiben', async (d, f) => { if (await send({ ...d, action: 'bolo_add' })) { f.reset(); drawBolo(body.children[1]); } }));
}
function einstellungen(body) {
  const alt = input('alt', 'Altes Passwort'), neu = input('neu', 'Neues Passwort (min. 8)'); alt.type = neu.type = 'password';
  body.replaceChildren(el('h3', 'PASSWORT ÄNDERN'), form([alt, neu], 'Ändern', async (d, f) => { if (await api('/api/password', d)) { f.reset(); toast('Passwort geändert'); } }));
}

function protokoll(body) {
  const search = input('suche', 'Einsatz, Ort oder Einheit suchen …'), out = el('div'), top = el('div', undefined, 'row');
  const show = () => {
    const q = search.value.toLowerCase();
    out.replaceChildren(...(s.history || []).filter(c => [c.title, c.ort, c.info, ...c.units].join(' ').toLowerCase().includes(q)).map(c => {
      const box = el('div', undefined, 'item ' + c.prio);
      box.append(el('b', '#' + c.nr + ' ' + c.title), el('div', [c.ort, c.prio, c.units.join(', ')].filter(Boolean).join(' · '), 'mute'), el('p', c.info, 'pre'));
      for (const l of c.log || []) box.append(el('div', time(l.zeit) + ' ' + l.von + ': ' + l.text, 'logline'));
      box.append(el('small', date(c.zeit) + ' bis ' + time(c.ende) + ' · abgeschlossen von ' + c.closedBy));
      return box;
    }));
    if (!out.children.length) out.append(el('p', 'Noch keine abgeschlossenen Einsätze.', 'mute'));
  };
  search.oninput = show; top.append(search); body.replaceChildren(top, out); show();
}

/* ---------- Symbole ---------- */
const P = {
  radio: 'M12 12v9M8 21h8M7.8 7.8a6 6 0 000 8.4M16.2 7.8a6 6 0 010 8.4M5 5a10 10 0 000 14M19 5a10 10 0 010 14M12 11a1 1 0 100 2 1 1 0 000-2',
  person: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 4-6 8-6s8 2 8 6',
  group: 'M9 11a3 3 0 100-6 3 3 0 000 6zM17 11a3 3 0 100-6M3 20c0-4 3-5 6-5s6 1 6 5M16 15c3 0 5 1.500 5 5',
  doc: 'M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7', note: 'M5 4h14v16H5zM8 2v4M12 2v4M16 2v4M8 11h8M8 15h5',
  book: 'M12 6c-2-2-6-2-9-1v14c3-1 7-1 9 1 2-2 6-2 9-1V5c-3-1-7-1-9 1zM12 6v14', clock: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l4 2',
  car: 'M4 16v-4l2-5h12l2 5v4zM4 12h16M7 16v3M17 16v3', cap: 'M2 9l10-5 10 5-10 5zM6 11v5c3 3 9 3 12 0v-5M22 9v6',
  search: 'M10 17a7 7 0 100-14 7 7 0 000 14zM15 15l6 6', shield: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z',
  net: 'M12 21a9 9 0 100-18 9 9 0 000 18zM3 12h18M12 3c4 5 4 13 0 18M12 3c-4 5-4 13 0 18',
  gear: 'M12 15a3 3 0 100-6 3 3 0 000 6zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2'
};
const APPS = [
  ['leitstelle', 'Leitstelle', 'radio', openDispatch],
  ['personen', 'Personenakten', 'person', akten('personen', ['Name', 'Geburtsdatum / Telefon', 'Einträge zur Person'])],
  ['mitarbeiter', 'Mitarbeiter', 'group', mitarbeiter],
  ['vorlagen', 'Vorlagen', 'doc', akten('vorlagen', ['Titel', 'Art', 'Vorlagentext'], true)],
  ['notizen', 'Notizen', 'note', akten('notizen', ['Titel', 'Stichwort', 'Notiz (nur für dich sichtbar)'])],
  ['wissen', 'Wissensdatenbank', 'book', akten('wissen', ['Titel / Paragraf', 'Kategorie / Strafe', 'Inhalt'], true)],
  ['stempel', 'Stempeluhr', 'clock', stempeluhr],
  ['fahrzeuge', 'Fahrzeugregister', 'car', akten('fahrzeuge', ['Kennzeichen', 'Halter', 'Modell, Farbe, Hinweise'])],
  ['ausbildungen', 'Ausbildungen', 'cap', akten('ausbildungen', ['Ausbildung', 'Ausbilder / Termin', 'Teilnehmer und Inhalt'], true)],
  ['fahndungen', 'Fahndungen', 'search', fahndungen],
  ['berichte', 'Einsatzberichte', 'doc', akten('berichte', ['Einsatz', 'Ort / Datum', 'Bericht'])],
  ['anzeigen', 'Strafanzeigen', 'shield', akten('anzeigen', ['Beschuldigte Person', 'Tatvorwurf', 'Sachverhalt'])],
  ['netzwerk', 'Netzwerkakten', 'net', akten('netzwerk', ['Gruppierung / Netzwerk', 'Status', 'Mitglieder und Erkenntnisse'])],
  ['protokoll', 'Einsatzprotokoll', 'clock', protokoll],
  ['einstellungen', 'Einstellungen', 'gear', einstellungen]
];
const grid = el('div', undefined, 'icons');
for (const [key, name, icon, draw] of APPS) {
  const b = button('', () => key === 'leitstelle' ? openDispatch() : openWin(key, name, draw, true), 'icon'), bubble = el('span');
  bubble.innerHTML = `<svg viewBox="0 0 24 24"><path d="${P[icon]}"/></svg>`;
  b.append(bubble, name); grid.append(b);
}
$('#desktop').append(grid);

/* ---------- Leitstelle ---------- */
function openDispatch() {
  openWin('leitstelle', 'Leitstelle — Police Department', body => {
    body.append($('#tDispatch').content.cloneNode(true));
    $('#bDuty').onclick = () => send({ action: s.me.onDuty ? 'duty_off' : 'duty_on' });
    $('#bLead').onclick = () => send({ action: s.me.lead ? 'lead_drop' : 'lead_take' });
    $('#bSwitch').onclick = () => send({ action: 'join', unit: null });
    $('#bCodes').onclick = () => $('#codes').showModal();
    $('#bPanic').onclick = () => { if (confirm('Panic-Alarm an alle auslösen?')) send({ action: 'panic' }); };
    $('#bAll').onclick = () => { showAll = !showAll; render(); };
    for (const [sel, action] of [['#fUnit', 'unit_add'], ['#fBolo', 'bolo_add'], ['#fMsg', 'msg'], ['#fCall', 'call_new']]) {
      $(sel).onsubmit = async e => {
        e.preventDefault();
        const f = e.target, data = Object.fromEntries(new FormData(f));
        if (action === 'call_new') data.units = [...f.querySelectorAll('#pick input:checked')].map(i => i.value);
        if (await send({ ...data, action })) f.reset();
      };
    }
    render();
  });
}
function beep(hoehe = 880) {
  const v = ($('#vol')?.value ?? 50) / 100;
  if (!audio || !v) return;
  [0, .22].forEach(t => {
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = hoehe; g.gain.value = v * .2; o.connect(g).connect(audio.destination);
    o.start(audio.currentTime + t); o.stop(audio.currentTime + t + .15);
  });
}
addEventListener('pointerdown', () => { audio ||= new AudioContext(); audio.resume(); });

function loggedOut() {
  s = null; last = ''; known = null;
  for (const w of wins.values()) w.remove();
  wins.clear(); drafts.clear(); $('#panic').replaceChildren(); $('#taskbar').replaceChildren(); $('#appView').hidden = true; $('#loginView').hidden = false;
}
async function load() {
  let r;
  try { r = await fetch('/api/dispatch'); } catch { return; }
  if (r.status === 401) return loggedOut();
  if (!r.ok) return;
  const text = await r.text();
  $('#loginView').hidden = true; $('#appView').hidden = false;
  if (text === last) return;
  // Offene Auswahlliste nicht unter der Maus neu aufbauen
  if (s && document.activeElement?.matches('#status input, #waiting select')) return;
  last = text; s = JSON.parse(text);
  $('#who').textContent = s.me.name + ' · ' + s.me.rang;
  $('#panic').replaceChildren(...s.panic.map(p => {
    const box = el('div', undefined, 'alarm');
    box.append(el('span', '🚨 PANIC: ' + p.von + (p.unit ? ' (' + p.unit + ')' : '') + ' · ' + time(p.zeit)));
    if (s.me.lead || s.me.name === p.von) box.append(button('Entwarnung', () => send({ action: 'panic_clear', id: p.id })));
    return box;
  }));
  render(); alarm();
}
function alarm() {
  const now = new Set([...s.calls.filter(c => s.me.lead || c.units.includes(s.me.unit)).map(c => c.id), ...s.msgs.map(m => m.id), ...s.panic.map(p => p.id)]);
  const neu = known ? [...now].filter(x => !known.has(x)) : [];
  if (neu.length) beep(s.panic.some(p => neu.includes(p.id)) ? 1400 : 880);
  known = now;
}
function unitSelect(value, onchange, none) {
  const sel = el('select');
  sel.append(new Option(none, ''), ...s.units.map(u => new Option(u.name, u.id)));
  sel.value = value || '';
  sel.onchange = () => { const v = sel.value; sel.blur(); onchange(v); };
  return sel;
}
function drawBolo(target) {
  const me = s.me;
  target.replaceChildren(...s.bolo.map(b => {
    const box = el('div', undefined, 'item bolo');
    box.append(el('b', b.title), el('div', b.text), el('small', time(b.zeit) + ' · ' + b.von + ' '));
    if (me.onDuty && (me.lead || me.admin || b.von === me.name)) box.append(button('✕', async () => { if (await send({ action: 'bolo_del', id: b.id })) box.remove(); }));
    return box;
  }));
  if (!s.bolo.length) target.append(el('p', 'Keine Fahndungen.', 'mute'));
}
function render() {
  if (!wins.has('leitstelle')) return;
  const me = s.me, unit = s.units.find(u => u.id === me.unit);
  $('#nDuty').textContent = s.officers.length;
  $('#nCalls').textContent = s.calls.length;
  $('#myLine').textContent = !me.onDuty ? 'Außer Dienst' : me.lead ? 'Leitstelle — ' + me.name : (unit ? unit.name : 'Wartet') + ' — ' + me.name;
  $('#bDuty').textContent = me.onDuty ? 'Dienst beenden' : 'Dienst beginnen';
  $('#bDuty').className = me.onDuty ? '' : 'greenbtn';
  $('#bLead').hidden = !me.onDuty;
  $('#bPanic').hidden = !me.onDuty;
  $('#bLead').textContent = me.lead ? 'Leitstelle verlassen' : 'Leitstelle beitreten';
  $('#bSwitch').hidden = !unit;
  document.querySelectorAll('.lead-only').forEach(x => x.hidden = !me.lead);
  document.querySelectorAll('.duty-only').forEach(x => x.hidden = !me.onDuty);
  $('#leadCount').textContent = s.leits.length + ' im Dienst';
  $('#lead').replaceChildren(...(s.leits.length ? s.leits.map(o => el('span', '🎧 ' + o.name + ' #' + o.nummer, 'tag')) : [el('p', 'Leitstelle nicht besetzt.', 'mute')]));
  $('#myUnit').textContent = unit ? unit.name : 'Keine Streife';

  $('#units').replaceChildren(...s.units.map(u => {
    const crew = s.officers.filter(o => o.unit === u.id), box = el('div', undefined, 'unit' + (crew.length ? ' busy' : ''));
    const head = el('header'); head.append(el('span', u.name));
    if (me.lead && !crew.length) head.append(button('✕', () => send({ action: 'unit_del', unit: u.id })));
    else head.append(el('span', '●', crew.length ? 'green' : 'mute'));
    box.append(head);
    if (!crew.length) box.append(el('small', 'Nicht besetzt'));
    for (const o of crew) box.append(el('span', o.name + ' #' + o.nummer, 'tag'), el('br'));
    if (u.car) box.append(el('span', '🚓 ' + u.car, 'tag'));
    if (crew.length) box.append(el('div', u.code, 'green'));
    return box;
  }));

  const st = $('#status'); st.replaceChildren();
  const center = el('div', undefined, 'row'); center.style.justifyContent = 'center';
  if (!me.onDuty) st.append(el('p', 'Du bist nicht im Dienst.', 'mute'));
  else if (me.lead) st.append(el('div', 'Du besetzt die Leitstelle.', 'banner ok'));
  else if (!unit) {
    const pick = unitSelect('', v => v && send({ action: 'join', unit: v }), 'Selbst eine Streife wählen'); pick.style.flex = '0 0 auto';
    center.append(pick);
    st.append(el('div', '⏳ Du bist im Dienst und wartest auf eine Zuteilung durch die Leitstelle.', 'banner'), center);
  } else {
    const row = el('div', undefined, 'row'), codes = el('div', undefined, 'codes'), car = input('car', 'Fahrzeug', unit.car);
    codes.append(...s.codes.map(c => button(c, () => send({ action: 'code', code: c }), c === unit.code ? 'greenbtn' : ''))); car.maxLength = 30;
    car.onchange = () => { const v = car.value; car.blur(); send({ action: 'car', car: v }); };
    row.append(car);
    st.append(el('div', 'Du bist in ' + unit.name + '.', 'banner ok'), codes, row);
  }

  $('#waiting').replaceChildren(...s.officers.filter(o => !o.lead).map(o => {
    const row = el('div', undefined, 'row');
    row.append(el('span', (o.unit ? '' : '⏳ ') + o.name + ' #' + o.nummer, 'tag'), unitSelect(o.unit, v => send({ action: 'assign', uid: o.id, unit: v }), 'Ohne Einheit'));
    return row;
  }));
  if (!$('#waiting').children.length) $('#waiting').append(el('p', 'Keine Officer im Dienst.', 'mute'));

  const checked = new Set([...document.querySelectorAll('#pick input:checked')].map(i => i.value));
  $('#pick').replaceChildren(...s.units.filter(u => s.officers.some(o => o.unit === u.id)).map(u => {
    const l = el('label', ' ' + u.name, 'tag'), i = el('input'); i.type = 'checkbox'; i.value = u.id; i.checked = checked.has(u.id);
    l.prepend(i); return l;
  }));

  const all = me.lead || showAll;
  const shown = all ? s.calls : s.calls.filter(c => c.units.includes(me.unit));
  $('#callHead').textContent = all ? 'ALLE EINSÄTZE' : 'AKTIVER EINSATZ';
  $('#bAll').hidden = me.lead; $('#bAll').textContent = showAll ? 'Mein Einsatz' : 'Alle Einsätze';
  const typing = document.activeElement?.dataset.call, pos = document.activeElement?.selectionStart;
  $('#calls').replaceChildren(...shown.map(c => {
    const box = el('div', undefined, 'item ' + c.prio), foot = el('footer');
    box.append(el('b', '#' + c.nr + ' ' + c.title), el('div', [c.ort, c.prio, time(c.zeit), c.disp && '🎧 ' + c.disp].filter(Boolean).join(' · '), 'mute'), el('p', c.info, 'pre'));
    for (const l of c.log || []) box.append(el('div', time(l.zeit) + ' ' + l.von + ': ' + l.text, 'logline'));
    if (me.lead || c.units.includes(me.unit)) {
      const note = input('text', 'Lagemeldung …', drafts.get(c.id) || ''); note.maxLength = 200;
      note.dataset.call = c.id; note.oninput = () => drafts.set(c.id, note.value);
      const f = form([note], 'Melden', async d => { note.blur(); if (await send({ action: 'call_note', id: c.id, text: d.text })) { drafts.delete(c.id); last = ''; note.value = ''; load(); } });
      box.append(f);
    }
    if (me.lead && c.disp !== me.name) foot.append(button('Ich bearbeite', () => send({ action: 'call_claim', id: c.id })));
    for (const u of s.units) {
      const on = c.units.includes(u.id);
      if (me.lead && (on || s.officers.some(o => o.unit === u.id)))
        foot.append(button((on ? '✓ ' : '+ ') + u.name, () => send({ action: 'call_units', id: c.id, units: on ? c.units.filter(x => x !== u.id) : [...c.units, u.id] }), on ? 'greenbtn' : ''));
      else if (on) foot.append(el('span', u.name, 'tag'));
    }
    if (me.lead || c.units.includes(me.unit)) foot.append(button('Abschließen', () => send({ action: 'call_close', id: c.id })));
    box.append(foot); return box;
  }));
  if (!shown.length) $('#calls').append(el('p', 'Kein aktiver Einsatz.', 'mute'));

  const again = typing && document.querySelector('[data-call="' + typing + '"]');
  if (again) { again.focus(); again.setSelectionRange(pos, pos); }
  drawBolo($('#bolo'));
  $('#msgs').replaceChildren(...s.msgs.map(m => { const box = el('div', undefined, 'item'); box.append(el('div', m.text), el('small', time(m.zeit) + ' · ' + m.von)); return box; }));
  if (!s.msgs.length) $('#msgs').append(el('p', 'Keine Nachrichten.', 'mute'));
}

$('#login').onsubmit = async e => {
  e.preventDefault();
  const f = e.target;
  if (await api('/api/login', Object.fromEntries(new FormData(f)))) { f.reset(); load(); }
};
$('#logout').onclick = async () => { if (s?.me.onDuty) await send({ action: 'duty_off' }); await post('/api/logout'); loggedOut(); };
for (const [c, t] of [['10-4', 'Verstanden'], ['10-6', 'Beschäftigt'], ['10-7', 'Außer Dienst'], ['10-8', 'Einsatzbereit'], ['10-9', 'Bitte wiederholen'], ['10-20', 'Standort'], ['10-23', 'Am Einsatzort'], ['10-32', 'Verstärkung benötigt'], ['10-80', 'Verfolgungsjagd'], ['10-99', 'Officer in Not']])
  $('#codes dl').append(el('dt', c), el('dd', t));
setInterval(() => { const c = $('#clock'); if (c) c.textContent = new Date().toLocaleTimeString('de-DE'); }, 500);
setInterval(load, 2000);
load();

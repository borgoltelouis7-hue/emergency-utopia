// Leitstellen-Logik (Server)
const crypto = require('crypto');
const id = () => crypto.randomBytes(6).toString('hex');
const clean = (v, max = 60) => String(v ?? '').trim().slice(0, max);
const CODES = ['Code 1', 'Code 2', 'Code 3', 'Code 4', 'Code 5', 'Code 6', 'Code 7'];
const TIMEOUT = 5 * 60000; // ohne Lebenszeichen gilt ein Officer als abgemeldet
const seen = new Map();

function stampIn(db, uid) {
  (db.stempel ||= []).unshift({ uid, start: Date.now(), ende: null });
  db.stempel.length = Math.min(db.stempel.length, 2000);
}
function stampOut(db, uid, zeit = Date.now()) {
  const e = (db.stempel || []).find(x => x.uid === uid && !x.ende);
  if (e) e.ende = zeit;
}

function state(db) {
  if (!db.dispatch) db.dispatch = {
    duty: {}, leit: null, calls: [], bolo: [], msgs: [], nr: 0,
    units: Array.from({ length: 10 }, (_, i) => ({ id: 'a' + (20 + i), name: 'Adam ' + (20 + i), code: 'Code 1', car: '' }))
  };
  return db.dispatch;
}

// Gelöschte oder lange inaktive Officer austragen
function tidy(db) {
  const d = state(db);
  let changed = false;
  for (const uid of Object.keys(d.duty)) {
    if (!seen.has(uid)) seen.set(uid, Date.now());
    if (!db.users.some(u => u.id === uid) || Date.now() - seen.get(uid) > TIMEOUT) { stampOut(db, uid, seen.get(uid)); delete d.duty[uid]; changed = true; }
  }
  if (d.leit && !(d.leit in d.duty)) { d.leit = null; changed = true; }
  for (const u of d.units) if ((u.car || u.code !== 'Code 1') && !Object.values(d.duty).includes(u.id)) { u.car = ''; u.code = 'Code 1'; changed = true; }
  return changed;
}

function view(db, me, save) {
  seen.set(me.id, Date.now());
  if (tidy(db)) save();
  const d = state(db);
  const officer = uid => { const u = db.users.find(x => x.id === uid); return { id: uid, name: u.name, nummer: u.nummer, rang: u.rang }; };
  return {
    me: { ...officer(me.id), admin: me.admin, onDuty: me.id in d.duty, unit: d.duty[me.id] || null, lead: d.leit === me.id },
    leit: d.leit ? officer(d.leit) : null,
    officers: Object.entries(d.duty).map(([uid, unit]) => ({ ...officer(uid), unit, lead: d.leit === uid })),
    units: d.units, calls: d.calls, bolo: d.bolo, msgs: d.msgs, codes: CODES
  };
}

// Gibt eine Fehlermeldung zurück oder null bei Erfolg
function act(db, me, b) {
  seen.set(me.id, Date.now());
  tidy(db);
  const d = state(db), lead = d.leit === me.id, mine = d.duty[me.id] || null;
  const unit = uid => d.units.find(u => u.id === uid);
  const unitIds = list => (Array.isArray(list) ? list : []).filter(x => unit(x));
  const stamp = { von: me.name, zeit: Date.now() };
  const need = 'Das darf nur die Leitstelle.';

  if (b.action === 'duty_on') { if (!(me.id in d.duty)) { d.duty[me.id] = null; stampIn(db, me.id); } return null; }
  if (!(me.id in d.duty)) return 'Du bist nicht im Dienst.';

  switch (b.action) {
    case 'duty_off': stampOut(db, me.id); delete d.duty[me.id]; if (lead) d.leit = null; break;
    case 'lead_take':
      if (d.leit && !lead && !me.admin) return 'Die Leitstelle ist schon besetzt.';
      d.leit = me.id; d.duty[me.id] = null; break;
    case 'lead_drop': if (!lead) return need; d.leit = null; break;
    case 'join':
      if (lead) return 'Gib zuerst die Leitstelle ab.';
      if (b.unit && !unit(b.unit)) return 'Einheit nicht gefunden.';
      d.duty[me.id] = b.unit || null; break;
    case 'assign':
      if (!lead) return need;
      if (!(b.uid in d.duty) || b.uid === d.leit) return 'Officer nicht verfügbar.';
      if (b.unit && !unit(b.unit)) return 'Einheit nicht gefunden.';
      d.duty[b.uid] = b.unit || null; break;
    case 'code': case 'car': {
      const u = unit(lead ? b.unit : mine);
      if (!u) return 'Du bist in keiner Einheit.';
      if (b.action === 'car') u.car = clean(b.car, 30);
      else if (CODES.includes(b.code)) u.code = b.code;
      else return 'Unbekannter Code.';
      break;
    }
    case 'call_new':
      if (!lead) return need;
      if (!clean(b.title)) return 'Titel fehlt.';
      d.calls.push({ id: id(), nr: ++d.nr, title: clean(b.title), ort: clean(b.ort), info: clean(b.info, 300), prio: ['Niedrig', 'Normal', 'Hoch'].includes(b.prio) ? b.prio : 'Normal', units: unitIds(b.units), ...stamp }); break;
    case 'call_units': {
      const c = d.calls.find(x => x.id === b.id);
      if (!lead) return need;
      if (!c) return 'Einsatz nicht gefunden.';
      c.units = unitIds(b.units); break;
    }
    case 'call_close': {
      const c = d.calls.find(x => x.id === b.id);
      if (!c) return 'Einsatz nicht gefunden.';
      if (!lead && !c.units.includes(mine)) return need;
      d.calls = d.calls.filter(x => x !== c); break;
    }
    case 'bolo_add':
      if (!clean(b.title)) return 'Kennzeichen oder Name fehlt.';
      d.bolo.unshift({ id: id(), title: clean(b.title), text: clean(b.text, 200), ...stamp });
      d.bolo.length = Math.min(d.bolo.length, 50); break;
    case 'bolo_del': d.bolo = d.bolo.filter(x => !(x.id === b.id && (lead || me.admin || x.von === me.name))); break;
    case 'msg':
      if (!clean(b.text)) return 'Nachricht ist leer.';
      d.msgs.unshift({ id: id(), text: clean(b.text, 200), ...stamp });
      d.msgs.length = Math.min(d.msgs.length, 30); break;
    case 'unit_add':
      if (!lead) return need;
      if (!clean(b.name, 20) || d.units.length >= 40) return 'Name fehlt oder zu viele Einheiten.';
      d.units.push({ id: id(), name: clean(b.name, 20), code: 'Code 1', car: '' }); break;
    case 'unit_del':
      if (!lead) return need;
      if (Object.values(d.duty).includes(b.unit)) return 'Die Einheit ist noch besetzt.';
      d.units = d.units.filter(u => u.id !== b.unit);
      for (const c of d.calls) c.units = c.units.filter(x => x !== b.unit);
      break;
    default: return 'Unbekannte Aktion.';
  }
  return null;
}
// Nach einem Neustart offene Stempelzeiten weiterführen
module.exports = { view, act };

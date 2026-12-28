// Emergency Utopia - Start: npm install && node server.js
const leitstelle = require('./leitstelle');
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const PORT = process.env.PORT || 3000;
const DB = path.join(process.env.DATA_DIR || __dirname, 'data.json');

const hash = (pw, salt = crypto.randomBytes(16).toString('hex')) => salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
const check = (pw, stored) => { const a = Buffer.from(hash(pw, stored.split(':')[0])), b = Buffer.from(stored); return a.length === b.length && crypto.timingSafeEqual(a, b); };
const id = () => crypto.randomBytes(8).toString('hex');

// Speicher: mit DATABASE_URL in Postgres (bleibt dauerhaft), sonst lokal in data.json
let db, pool = null, pending = false, writing = null;
async function write() {
  while (pending) {
    pending = false;
    const json = JSON.stringify(db, null, 2);
    try {
      if (pool) await pool.query('INSERT INTO eu_store (id, data) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET data = $1', [json]);
      else { fs.writeFileSync(DB + '.tmp', json); fs.renameSync(DB + '.tmp', DB); }
    } catch (e) {
      console.error('Speichern fehlgeschlagen:', e.message);
      pending = true;
      await new Promise(r => setTimeout(r, 3000));
    }
  }
  writing = null;
}
function save() { pending = true; writing ||= write(); }

async function load() {
  if (process.env.DATABASE_URL) {
    const { Pool } = require('pg');
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    pool.on('error', e => console.error('Datenbank:', e.message));
    await pool.query('CREATE TABLE IF NOT EXISTS eu_store (id int PRIMARY KEY, data text NOT NULL)');
    const r = await pool.query('SELECT data FROM eu_store WHERE id = 1');
    if (r.rows.length) db = JSON.parse(r.rows[0].data);
  } else if (process.env.RENDER) {
    console.warn('\n!!! DATABASE_URL fehlt: Alle Daten gehen beim nächsten Neustart verloren !!!\n');
  }
  // Vorhandene data.json wird beim ersten Start übernommen
  if (!db && fs.existsSync(DB)) { db = JSON.parse(fs.readFileSync(DB, 'utf8')); save(); }
  if (!db) {
    const pw = crypto.randomBytes(9).toString('base64url');
    db = {
      users: [{ id: id(), user: 'admin', pass: hash(pw), admin: true, name: 'Chief of Police', nummer: '001', rang: 'Chief of Police', einheit: 'Führung', status: 'Außer Dienst' }],
      records: []
    };
    save();
    console.log(`\n=== ERSTER START ===\nBenutzer: admin\nPasswort: ${pw}\nBitte notieren und nach dem Login ändern!\n`);
  }
  db.sessions ||= {};
}

const tries = new Map();
const sidHash = t => crypto.createHash('sha256').update(String(t)).digest('hex');
const files = { '/': ['index.html', 'text/html'], '/style.css': ['style.css', 'text/css'], '/app.js': ['app.js', 'text/javascript'], '/logo.png': ['logo.png', 'image/png'], '/hintergrund.jpg': ['hintergrund.jpg', 'image/jpeg'] };
// Aktenarten: lead = nur Leitung schreibt, privat = nur eigene sichtbar
const ARTEN = { personen: {}, vorlagen: { lead: true }, notizen: { privat: true }, wissen: { lead: true }, fahrzeuge: {}, ausbildungen: { lead: true }, berichte: {}, anzeigen: {}, netzwerk: {} };
const RANKS_STATUS = ['Im Dienst', 'Außer Dienst', 'Abwesend'];
const pub = u => ({ id: u.id, name: u.name, nummer: u.nummer, rang: u.rang, einheit: u.einheit, status: u.status });
const clean = (v, max = 80) => String(v ?? '').trim().slice(0, max);
const drop = uid => { for (const [t, s] of Object.entries(db.sessions)) if (s.uid === uid || s.exp < Date.now()) delete db.sessions[t]; };

function send(res, code, obj, headers = {}) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(obj));
}
function body(req) {
  return new Promise((ok, fail) => {
    let s = '';
    req.on('data', c => { s += c; if (s.length > 200000) { fail(new Error('zu groß')); req.destroy(); } });
    req.on('end', () => { try { ok(JSON.parse(s || '{}') || {}); } catch (e) { fail(e); } });
  });
}
const token = req => (req.headers.cookie || '').match(/(?:^|; )sid=([a-f0-9]+)/)?.[1];
function current(req) {
  const s = db.sessions[sidHash(token(req))];
  if (!s || s.exp < Date.now()) return null;
  return db.users.find(u => u.id === s.uid) || null;
}

async function api(req, res, url) {
  const me = current(req), m = req.method;
  if (m === 'GET' && url === '/api/dispatch')
    return me ? send(res, 200, leitstelle.view(db, me, save)) : send(res, 401, { error: 'Bitte anmelden.' });
  if (m === 'GET') {
    if (!me) return send(res, 401, { error: 'Bitte anmelden.' });
    if (url === '/api/dispatch') return send(res, 200, leitstelle.view(db, me, save));
    if (url === '/api/mitarbeiter') return send(res, 200, db.users.map(u => me.admin ? { ...pub(u), user: u.user, admin: u.admin } : pub(u)));
    if (url === '/api/stempel') return send(res, 200, (db.stempel || []).filter(e => me.admin || e.uid === me.id).slice(0, 100).map(e => ({ ...e, name: db.users.find(u => u.id === e.uid)?.name || 'Gelöscht' })));
    const art = url.replace('/api/akten/', '');
    if (Object.hasOwn(ARTEN, art)) return send(res, 200, db.records.filter(r => r.art === art && (!ARTEN[art].privat || r.uid === me.id)).map(r => ({ ...r, darf: me.admin || r.uid === me.id })));
    return send(res, 404, { error: 'Nicht gefunden' });
  }
  if (!String(req.headers['content-type']).startsWith('application/json')) return send(res, 415, { error: 'Nur JSON' });
  const b = await body(req);

  if (m === 'POST' && url === '/api/login') {
    const ip = req.socket.remoteAddress, key = ip + '|' + clean(b.user).toLowerCase();
    let t = tries.get(key);
    if (!t || t.until < Date.now()) t = { n: 0, until: Date.now() + 10 * 60000 };
    if (t.n >= 8) return send(res, 429, { error: 'Zu viele Versuche. Bitte 10 Minuten warten.' });
    const u = db.users.find(x => x.user.toLowerCase() === clean(b.user).toLowerCase());
    if (!u || !check(String(b.pass ?? ''), u.pass)) { t.n++; tries.set(key, t); return send(res, 401, { error: 'Benutzername oder Passwort falsch.' }); }
    tries.delete(key);
    const sid = crypto.randomBytes(32).toString('hex');
    for (const [t, s] of Object.entries(db.sessions)) if (s.exp < Date.now()) delete db.sessions[t];
    db.sessions[sidHash(sid)] = { uid: u.id, exp: Date.now() + 30 * 86400000 };
    save();
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
    return send(res, 200, { ok: true }, { 'Set-Cookie': `sid=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000${secure}` });
  }
  if (!me) return send(res, 401, { error: 'Bitte anmelden.' });

  if (m === 'POST' && url === '/api/dispatch') {
    const error = leitstelle.act(db, me, b);
    if (error) return send(res, 400, { error });
    save(); return send(res, 200, { ok: true });
  }
  if (m === 'POST' && url === '/api/logout') { delete db.sessions[sidHash(token(req))]; save(); return send(res, 200, { ok: true }, { 'Set-Cookie': 'sid=; Path=/; Max-Age=0' }); }
  if (url === '/api/akten') {
    const old = b.id ? db.records.find(r => r.id === b.id) : null;
    const art = old ? old.art : b.art;
    if (!Object.hasOwn(ARTEN, art) || (b.id && !old)) return send(res, 404, { error: 'Nicht gefunden' });
    const k = ARTEN[art];
    if ((k.lead && !me.admin) || (old && old.uid !== me.id && (k.privat || !me.admin))) return send(res, 403, { error: 'Keine Berechtigung.' });
    if (m === 'DELETE') { db.records = db.records.filter(r => r !== old); save(); return send(res, 200, { ok: true }); }
    if (!clean(b.titel)) return send(res, 400, { error: 'Titel fehlt.' });
    const data = { titel: clean(b.titel), info: clean(b.info, 100), text: clean(b.text, 5000), zeit: Date.now() };
    if (old) Object.assign(old, data);
    else db.records.unshift({ id: id(), art, uid: me.id, von: me.name, ...data });
    save(); return send(res, 200, { ok: true });
  }
  if (m === 'POST' && url === '/api/password') {
    if (!check(String(b.alt ?? ''), me.pass)) return send(res, 400, { error: 'Altes Passwort falsch.' });
    if (String(b.neu ?? '').length < 8) return send(res, 400, { error: 'Mindestens 8 Zeichen.' });
    me.pass = hash(String(b.neu)); for (const [t, s] of Object.entries(db.sessions)) if (s.uid === me.id && t !== sidHash(token(req))) delete db.sessions[t]; save(); return send(res, 200, { ok: true });
  }

  if (!me.admin) return send(res, 403, { error: 'Nur für die Leitung.' });

  if (m === 'POST' && url === '/api/beamte') {
    const old = b.id ? db.users.find(u => u.id === b.id) : null;
    if (b.id && !old) return send(res, 404, { error: 'Nicht gefunden' });
    const d = { user: clean(b.user, 30), name: clean(b.name), nummer: clean(b.nummer, 10), rang: clean(b.rang), einheit: clean(b.einheit), status: RANKS_STATUS.includes(b.status) ? b.status : 'Außer Dienst', admin: !!b.admin };
    const pass = String(b.pass ?? '');
    if (!d.user || !d.name) return send(res, 400, { error: 'Benutzername und Name fehlen.' });
    if (db.users.some(u => u !== old && u.user.toLowerCase() === d.user.toLowerCase())) return send(res, 400, { error: 'Benutzername vergeben.' });
    if ((!old || pass) && pass.length < 8) return send(res, 400, { error: 'Passwort: mindestens 8 Zeichen.' });
    if (old?.admin && !d.admin && db.users.filter(u => u.admin).length === 1) return send(res, 400, { error: 'Der letzte Admin muss Admin bleiben.' });
    const u = old || { id: id() };
    Object.assign(u, d);
    if (pass) { u.pass = hash(pass); if (old && old !== me) drop(u.id); }
    if (!old) db.users.push(u);
    save(); return send(res, 200, { ok: true });
  }
  if (m === 'DELETE' && url === '/api/beamte') {
    if (b.id === me.id) return send(res, 400, { error: 'Du kannst dich nicht selbst löschen.' });
    db.users = db.users.filter(u => u.id !== b.id); drop(b.id); save(); return send(res, 200, { ok: true });
  }
  send(res, 404, { error: 'Nicht gefunden' });
}

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/health') { res.writeHead(200); return res.end('ok'); }
  if (url.startsWith('/api/')) return api(req, res, url).catch(() => { if (!res.headersSent) send(res, 400, { error: 'Fehlerhafte Anfrage' }); });
  const f = Object.hasOwn(files, url) && files[url];
  if (!f) { res.writeHead(404); return res.end('404'); }
  const file = path.join(__dirname, f[0]);
  if (!fs.existsSync(file)) { res.writeHead(404); return res.end('404'); }
  res.writeHead(200, { 'Content-Type': f[1] + '; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
  fs.createReadStream(file).pipe(res);
});

load().then(() => server.listen(PORT, () => console.log('Emergency Utopia läuft: http://localhost:' + PORT)))
  // Lieber abbrechen als mit leeren Daten die Datenbank zu überschreiben
  .catch(e => { console.error('Start fehlgeschlagen:', e.message); process.exit(1); });
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, async () => { await writing; process.exit(0); });

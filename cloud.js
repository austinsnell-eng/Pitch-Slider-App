// Pitch Match © 2026 Austin Snell. All rights reserved.
// Class accounts for the student app: Google sign-in, joining a class with a code, saving progress to the
// account, sending practice time to the teacher, and showing the class's assignments.
// If this file can't load (offline, blocked), the game still works exactly as before, on this device only.
import { auth, db, signIn, onAuthStateChanged, signOut, doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, query, where,
  increment, serverTimestamp, writeBatch, dk, why } from './fb.js';

const PM = window.PM;
const $ = id => document.getElementById(id);
const esc = PM ? PM.esc : t => String(t);
const LV = { any: 'any level', warm: 'Warm-up', slide: 'Slides', 1: 'Level 1', 2: 'Level 2', 3: 'Level 3', 4: 'Level 4', 5: 'Level 5' };
const ACTIVE_GAP = 20000; // practice time counts while they've sung in the last 20 seconds

let user = null, classes = [], assignments = [], assignmentsLoadedOnce = false, lastVoiced = 0, flushing = false, pushTimer = 0, ready = false, msg = '';

/* ---------- practice log, kept on the device until it reaches the class ---------- */
const pendKey = () => `pm-pend-${user.uid}`;
const loadPend = () => { try { return JSON.parse(localStorage.getItem(pendKey()) || '{}'); } catch { return {}; } };
const savePend = p => { try { localStorage.setItem(pendKey(), JSON.stringify(p)); } catch {} };
function bump(f) { // add to today's practice
  if (!user || !PM || PM.battle) return;
  const p = loadPend(), d = dk();
  const day = p[d] ||= { sec: 0, sing: 0, notes: 0, cents: 0, mel: 0, slides: 0, lv: {} };
  f(day); savePend(p);
}
window.pmCloud = {
  on(type, data) {
    if (type === 'save') { schedulePush(); return; }
    if (type === 'voiced') { lastVoiced = Date.now(); bump(d => { d.sing += data; }); }
    else if (type === 'note') bump(d => { d.notes++; d.cents += Math.round(data.avg * 10) / 10; });
    else if (type === 'melody') bump(d => { d.mel++; });
    else if (type === 'slide') bump(d => { d.slides++; });
  }
};
// Once a second: if they're in the game and have sung recently, that second counts as practice.
setInterval(() => {
  if (!user || !PM || PM.battle || !PM.inGame() || document.hidden || Date.now() - lastVoiced > ACTIVE_GAP) return;
  const lv = PM.lv;
  bump(d => { d.sec++; d.lv[lv] = (d.lv[lv] || 0) + 1; });
}, 1000);
setInterval(() => flush(), 60000);
document.addEventListener('visibilitychange', () => { if (document.hidden) { flush(); pushNow(); } });
window.addEventListener('pagehide', () => { flush(); pushNow(); });

function summary() {
  const p = PM.profile;
  return {
    name: p.name || first(user.displayName), email: user.email || '', photo: user.photoURL || '',
    xp: p.xp || 0, open: p.open || 1, notes: p.tot.notes || 0, melodies: p.tot.melodies || 0,
    ach: Object.keys(p.ach || {}).length, center: PM.center || null, days: (p.days || []).length,
    title: p.title || '', updated: serverTimestamp()
  };
}
async function flush() {
  if (!user || flushing) return;
  const p = loadPend(), dates = Object.keys(p);
  if (!dates.length) return;
  if (!classes.length) { // nobody to send it to yet: keep the last week, in case they join a class soon
    const keep = {}; for (const d of dates.sort().slice(-7)) keep[d] = p[d]; savePend(keep); return;
  }
  flushing = true; savePend({});
  const failed = [];
  for (const c of classes) {
    try {
      const b = writeBatch(db), mref = doc(db, 'classes', c.cid, 'members', user.uid);
      for (const d of dates) {
        const v = p[d], lv = {};
        for (const k in v.lv) lv[k] = increment(v.lv[k]);
        b.set(doc(mref, 'days', d), { date: d, sec: increment(v.sec), sing: increment(Math.round(v.sing)), notes: increment(v.notes),
          cents: increment(v.cents), mel: increment(v.mel), slides: increment(v.slides), lv }, { merge: true });
      }
      b.update(mref, { ...summary(), lastPractice: serverTimestamp() });
      await b.commit();
    } catch (e) {
      if (e.code === 'permission-denied' || e.code === 'not-found') dropClass(c.cid); // the teacher removed them
      else failed.push(c);
    }
  }
  if (failed.length) { // put it back to try again later
    const now = loadPend();
    for (const d of dates) { const a = now[d] ||= { sec: 0, sing: 0, notes: 0, cents: 0, mel: 0, slides: 0, lv: {} }, v = p[d];
      for (const k of ['sec', 'sing', 'notes', 'cents', 'mel', 'slides']) a[k] += v[k];
      for (const k in v.lv) a.lv[k] = (a.lv[k] || 0) + v.lv[k]; }
    savePend(now);
  }
  flushing = false;
  loadAssignments();
}

/* ---------- the singer's own progress, saved to their account ---------- */
const first = n => String(n || '').trim().split(/\s+/)[0].slice(0, 16);
function merge(a, b) { // combine two copies of a profile without losing anything
  if (!a) return b; if (!b) return a;
  const hi = (b.xp || 0) > (a.xp || 0) ? b : a, out = { ...a, ...b, ...hi };
  out.xp = Math.max(a.xp || 0, b.xp || 0);
  out.open = Math.max(a.open || 1, b.open || 1);
  out.ach = { ...b.ach, ...a.ach };
  for (const k in b.ach || {}) if (a.ach && a.ach[k]) out.ach[k] = Math.min(a.ach[k], b.ach[k]);
  out.days = [...new Set([...(a.days || []), ...(b.days || [])])].slice(-400);
  out.tot = { ...a.tot }; for (const k in b.tot || {}) out.tot[k] = Math.max(out.tot[k] || 0, b.tot[k] || 0);
  out.best = { ...a.best }; for (const k in b.best || {}) {
    if (k === 'cents') out.best.cents = [a.best && a.best.cents, b.best.cents].filter(x => x != null).sort((x, y) => x - y)[0] ?? null;
    else out.best[k] = Math.max(out.best[k] || 0, b.best[k] || 0);
  }
  return out;
}
function schedulePush() { if (!user || !ready) return; clearTimeout(pushTimer); pushTimer = setTimeout(pushNow, 8000); }
function pushNow() {
  if (!user || !ready) return; clearTimeout(pushTimer);
  setDoc(doc(db, 'users', user.uid), { profile: PM.profile, center: PM.center || null, updated: serverTimestamp() }, { merge: true }).catch(() => {});
}
async function signedIn(u) {
  user = u; ready = false; msg = '';
  paint();
  let cloud = null;
  try { const s = await getDoc(doc(db, 'users', u.uid)); cloud = s.exists() ? s.data() : null; } catch (e) { msg = why(e); }
  const local = PM.profile, tag = localStorage.getItem('pm-uid');
  let p;
  if (tag && tag !== u.uid) { // this device held another student's progress: start from this account's copy instead
    for (const k of PM.keys) if (k !== 'pm-opts') localStorage.removeItem(k);
    p = cloud && cloud.profile ? cloud.profile : { name: first(u.displayName) };
  } else p = merge(local, cloud && cloud.profile); // same student (or not signed in before): keep both
  if (!p.name) p.name = first(u.displayName);
  localStorage.setItem('pm-uid', u.uid);
  PM.setProfile(p);
  if (!PM.center && cloud && cloud.center) PM.setCenter(cloud.center);
  classes = (cloud && cloud.classes) || [];
  ready = true;
  await setDoc(doc(db, 'users', u.uid), { profile: PM.profile, center: PM.center || null, name: PM.profile.name, email: u.email || '',
    classes, updated: serverTimestamp() }, { merge: true }).catch(() => {});
  if (PM.firstRun()) PM.route();
  await checkClasses();
  const code = sessionStorage.getItem('pm-join');
  if (code) { sessionStorage.removeItem('pm-join'); await join(code); }
  flush();
  paint();
}
async function checkClasses() { // drop classes the teacher removed them from (or deleted)
  const keep = [];
  for (const c of classes) {
    try { const s = await getDoc(doc(db, 'classes', c.cid, 'members', user.uid)); if (s.exists()) keep.push(c); }
    catch (e) { if (e.code !== 'permission-denied') keep.push(c); }
  }
  if (keep.length !== classes.length) { classes = keep; saveClasses(); }
  await loadAssignments();
}
function saveClasses() { if (user) setDoc(doc(db, 'users', user.uid), { classes }, { merge: true }).catch(() => {}); }
function dropClass(cid) { classes = classes.filter(c => c.cid !== cid); saveClasses(); paint(); }

/* ---------- joining a class ---------- */
const cleanCode = t => String(t || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
async function join(raw) {
  const code = cleanCode(raw);
  if (code.length < 4) { msg = 'Type the class code your teacher gave you.'; paint(); return; }
  msg = 'Joining…'; paint();
  try {
    const s = await getDoc(doc(db, 'codes', code));
    if (!s.exists()) { msg = `No class has the code ${code}. Check it with your teacher.`; paint(); return; }
    const { cid, name, teacherName } = s.data();
    if (classes.some(c => c.cid === cid)) { msg = `You’re already in ${name}.`; paint(); return; }
    await setDoc(doc(db, 'classes', cid, 'members', user.uid), { ...summary(), joined: serverTimestamp() });
    classes.push({ cid, name, teacherName: teacherName || '' }); saveClasses();
    msg = ''; PM.toast(`🏫 Joined ${name}!`);
    await loadAssignments(); flush();
  } catch (e) { msg = why(e); }
  paint();
}

/* ---------- assignments ---------- */
async function loadAssignments() {
  if (!user) return;
  const out = [], today = dk();
  for (const c of classes) {
    try {
      const a = await getDocs(collection(db, 'classes', c.cid, 'assignments'));
      const list = a.docs.map(d => ({ id: d.id, cls: c, ...d.data() })).filter(x => x.due >= dk(new Date(Date.now() - 3 * 864e5)));
      if (!list.length) continue;
      const from = list.map(x => x.start).sort()[0];
      const days = await getDocs(query(collection(db, 'classes', c.cid, 'members', user.uid, 'days'), where('date', '>=', from)));
      const pend = loadPend();
      for (const x of list) {
        let sec = 0;
        const add = (date, v) => { if (date >= x.start && date <= x.due) sec += x.level === 'any' ? (v.sec || 0) : ((v.lv || {})[x.level] || 0); };
        days.forEach(d => add(d.id, d.data()));
        for (const date in pend) add(date, pend[date]);
        x.done = Math.floor(sec / 60); x.open = x.due >= today;
        out.push(x);
      }
    } catch {}
  }
  out.sort((a, b) => (b.open - a.open) || a.due.localeCompare(b.due));
  const was = new Set(assignments.filter(x => x.done >= x.minutes).map(x => x.id));
  assignments = out;
  for (const x of out) if (x.done >= x.minutes && !was.has(x.id) && assignmentsLoadedOnce) PM.toast(`✅ Assignment done: ${x.minutes} min on ${LV[x.level]}`);
  assignmentsLoadedOnce = true;
  paint();
}
const dueText = d => { const t = new Date(d + 'T12:00'); return t.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }); };

/* ---------- what the singer sees ---------- */
let joinOpen = false;
function paint() {
  const box = $('classbox'); if (!box) return;
  box.hidden = false;
  if (!user) {
    box.innerHTML = `<button id="cbsign" class="ghost">🏫 Join your class · Sign in with Google</button>` +
      (sessionStorage.getItem('pm-join') ? `<p class="hint">Sign in to join class ${esc(sessionStorage.getItem('pm-join'))}.</p>` : '') +
      `<p class="hint" id="cbmsg">${esc(msg)}</p>`;
    return;
  }
  const asg = assignments.map(x => {
    const pct = Math.min(100, Math.round(100 * x.done / x.minutes)), done = x.done >= x.minutes;
    return `<div class="asg${done ? ' done' : ''}"><div class="at">${done ? '✅' : '📋'} ${x.minutes} min · ${esc(LV[x.level] || x.level)}<span>${x.open ? 'due ' + dueText(x.due) : 'ended'}</span></div>` +
      `<div class="bar"><i style="width:${pct}%"></i></div><div class="hint" style="margin:4px 0 0">${Math.min(x.done, x.minutes)} of ${x.minutes} minutes${classes.length > 1 ? ' · ' + esc(x.cls.name) : ''}</div></div>`;
  }).join('');
  const showJoin = !classes.length || joinOpen;
  box.innerHTML = `<div class="cbtop"><span>☁️ Saving as <b>${esc(user.displayName || user.email || 'you')}</b></span><button id="cbout" class="linkbtn">Sign out</button></div>` +
    classes.map(c => `<div class="cbclass">🏫 ${esc(c.name)}</div>`).join('') +
    asg +
    (showJoin ? `<div class="cbjoin"><input id="cbcode" maxlength="9" placeholder="Class code" aria-label="Class code" autocomplete="off"><button id="cbjoin" class="go">Join</button></div>`
      : `<button id="cbmore" class="linkbtn">+ Join another class</button>`) +
    `<p class="hint" id="cbmsg">${esc(msg)}</p>`;
}
document.addEventListener('click', async e => {
  const t = e.target.closest('button'); if (!t) return;
  if (t.id === 'cbsign' || t.id === 'wclass') {
    msg = ''; try { await signIn(); } catch (err) { msg = why(err); paint(); welcomeMsg(msg); }
  } else if (t.id === 'cbjoin') join($('cbcode').value);
  else if (t.id === 'cbmore') { joinOpen = true; paint(); $('cbcode').focus(); }
  else if (t.id === 'cbout') leave();
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'cbcode') join(e.target.value); });
// "New singer" while signed in means signing this student out (their progress is safe in their account).
const ns = $('newsinger');
if (ns) ns.addEventListener('click', e => { if (user) { e.stopImmediatePropagation(); leave(); } }, true);
async function leave() {
  if (!confirm(`Sign out ${PM.profile.name || 'this singer'}? Their progress is saved to their account, so they can sign in again on any device.`)) return;
  await flush(); pushNow();
  try { await signOut(auth); } catch {}
  for (const k of PM.keys) localStorage.removeItem(k);
  location.reload();
}
function welcomeMsg(t) { const m = $('wclassmsg'); if (m) { m.textContent = t; m.hidden = !t; } }

/* ---------- start ---------- */
if (PM) {
  const code = cleanCode(new URLSearchParams(location.search).get('code'));
  if (code) { // opened from the teacher's QR code or link
    sessionStorage.setItem('pm-join', code);
    history.replaceState(null, '', location.pathname);
  }
  const w = $('wclass');
  if (w) {
    w.hidden = false;
    if (sessionStorage.getItem('pm-join')) { w.textContent = '🏫 Sign in with Google to join your class'; w.className = 'go'; w.style.marginTop = '12px'; }
  }
  paint();
  onAuthStateChanged(auth, u => {
    if (u && (!user || user.uid !== u.uid)) signedIn(u).catch(e => { msg = why(e); paint(); });
    else if (!u) { user = null; paint(); }
  });
}

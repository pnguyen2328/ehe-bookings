'use strict';
{
const $ = i => document.getElementById(i);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const P = s => { const [a, b, c] = s.split('-'); return new Date(+a, b - 1, +c); };
const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const add = (s, n) => { const d = P(s); d.setDate(d.getDate() + n); return iso(d); };
const f = (s, o) => s ? P(s).toLocaleDateString('en-US', o) : '';
const long = s => f(s, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const short = s => f(s, { month: 'short', day: 'numeric', ...(s && D && s.slice(0, 4) !== D.today.slice(0, 4) ? { year: 'numeric' } : {}) });
const usd = n => '$' + Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { return null; } };
const FILES = 'https://app.honeybook.com/app/files_hub';

let D = null, session = store('eheBookingSession'), loadedAt = 0, open = '', q = '', flt = '', srt = 'date', dir = 1, mo = '', sel = '', timer, saving = false, markQ = [], sending = [];

// ---- talking to the server ----
function call(fn, ...args) {
  if (window.PREVIEW) return new Promise((ok, no) => setTimeout(() => { const r = window.PREVIEW(fn, args); r.ok ? ok(r.data) : no(new Error(r.error)); }, 150));
  return fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ fn, args }) })
    .then(r => r.json(), () => { throw new Error('No connection. Check your signal and try again.'); })
    .then(r => { if (!r.ok) throw new Error(r.error); return r.data; }, e => { throw e.message && !/JSON/i.test(e.message) ? e : new Error('The booking sheet didn’t answer. Try again.'); });
}
const signedOut = e => /^SIGNED_OUT/.test(e.message);
function take(d) { D = d; [...sending, ...markQ].forEach(paint); loadedAt = Date.now(); mo = mo || D.today.slice(0, 7); $('loading').hidden = true; $('signin').hidden = true; $('app').hidden = false; }
function signIn(err) {
  D = null; $('loading').hidden = true; $('app').hidden = true; $('signin').hidden = false; $('signErr').textContent = err || '';
  if (window.PREVIEW) { $('gbtn').innerHTML = '<button class="btn" id="demo">Sign in (preview)</button>'; $('demo').onclick = () => got('peter'); return; }
  (function wait(n) {
    if (window.google?.accounts?.id) {
      google.accounts.id.initialize({ client_id: CLIENT_ID, callback: r => got(r.credential) });
      google.accounts.id.renderButton($('gbtn'), { theme: 'outline', size: 'large', shape: 'pill' });
    } else if (n < 100) setTimeout(wait, 100, n + 1); else $('signErr').textContent = 'Google sign-in didn’t load. Check your connection and reload.';
  })(0);
}
function got(cred) {
  $('signErr').textContent = ''; $('signin').hidden = true; $('loading').hidden = false;
  call('bookSignIn', cred).then(d => { session = d.session; store('eheBookingSession', session); take(d); draw(); }, e => signIn(e.message));
}
function load(quiet) {
  return call('bookData', session).then(d => { take(d); draw(); }, e => {
    if (signedOut(e)) { store('eheBookingSession', null); signIn(); } else if (!quiet) { $('loading').textContent = e.message; if (D) toast(e.message); }
  });
}
/** Runs one change, redraws with the fresh data, and offers Undo. */
function act(done, fn, req, undo) {
  if (saving) return Promise.resolve();
  saving = true; document.body.classList.add('busy'); toast('Saving…', null, true);
  return call(fn, session, req).then(d => { take(d); open = ''; draw(); toast(typeof done === 'function' ? done(d.result) : done, undo && (() => undo(d.result))); return d.result; },
    e => { if (signedOut(e)) { store('eheBookingSession', null); signIn('Please sign in again.'); $('toast').hidden = true; } else toast(e.message, null, true); })
    .finally(() => { saving = false; document.body.classList.remove('busy'); });
}
/** Done and its Undo show right away and save in the background, so a whole list can be cleared without waiting. */
function paint(m) {
  const v = m.on ? { at: '', by: D.me, back: false } : null, c = by(m.id), z = D.zelle.find(x => x.id === m.key);
  if (m.key === 'sign') { if (c) c.signDone = v; } else if (z) z.mark = v;
}
function mark(id, key, on) {
  const m = { id, key, on }; markQ.push(m); paint(m); draw();
  toast(on ? 'Moved to Done' : 'Back on your list', () => mark(id, key, !on)); send();
}
function send() {
  if (sending.length || !markQ.length) return;
  sending = markQ; markQ = [];
  call('bookMarkDone', session, sending).then(d => { sending = []; if (saving) return; take(d); if (!open && !$('dlg').open && document.activeElement?.id !== 'note') draw(); }, e => {
    sending = []; markQ = [];
    if (signedOut(e)) { store('eheBookingSession', null); signIn('Please sign in again.'); $('toast').hidden = true; }
    else load(true).then(() => toast('That didn’t save, so it’s back the way it was. ' + e.message, null, true));
  }).finally(send);
}
let undoFn = null;
function toast(t, undo, stay) {
  undoFn = undo || null; $('toast').innerHTML = `<span>${esc(t)}</span>${undo ? '<button data-undo>Undo</button>' : ''}`; $('toast').hidden = false;
  clearTimeout(timer); timer = setTimeout(() => $('toast').hidden = true, stay ? 9000 : 7000);
}
const saveField = (c, field, value, msg) => { const old = c[field]; return act(msg, 'bookSave', { id: c.id, field, value }, () => act('Change undone', 'bookSave', { id: c.id, field, value: field === 'flip' && !old ? '' : field === 'feeSent' ? !!old : old })); };

// ---- rules ----
const left = c => Math.round((P(c.date) - P(D.today)) / 864e5), before = (c, n) => add(c.date, -n);
const live = () => D.couples.filter(c => c.status !== 'Cancelled' && c.date >= D.today).sort((a, b) => a.date < b.date ? -1 : 1);
const by = id => D.couples.find(c => c.id === id);
const heads = c => Math.max(0, ...(String(c.guests).match(/\d+/g) || []).map(Number));
const labor = c => /^no/i.test(c.feeInContract) || /^no fee/i.test(c.feeStatus) ? 0 : heads(c) >= 200 ? 500 : heads(c) >= 150 ? 250 : 0;
const inv = c => labor(c) + c.flip;
const zs = c => D.zelle.filter(z => z.c === c.id && !z.done), zsum = c => zs(c).reduce((a, z) => a + z.amt, 0), zo = () => D.zelle.filter(z => !z.c && !z.done && !z.aside);
const nextPay = c => c.sched.find(p => !p.paid), got1 = (c, p) => p === nextPay(c) && zsum(c) >= p.amt - 1, late = c => c.sched.find(p => !p.paid && p.due < D.today && !got1(c, p));
// start: days before the wedding when it becomes a to-do. due: deadline. us: Peter or Kelsey does it.
const ITEMS = [
  { k: 'sign', t: 'Contract signed by both sides', auto: 1, start: 9999, due: 0, h: 'Read from HoneyBook.' },
  { k: 'folder', t: 'Wedding folder and two-month email', auto: 1, us: 1, start: 58, due: 55, h: 'Created and emailed 60 days out.' },
  { k: 'plan', t: 'Floor plan link', us: 1, start: 60, due: 30, h: 'Create their floor plan project, then paste the link here.', ph: 'https://' },
  { k: 'coord', t: 'Coordinator', start: 30, due: 30, h: 'Every couple needs one. Saving their email shares the wedding folder with them.', ph: 'name@example.com' },
  { k: 'quest', t: 'Final month questionnaire', auto: 1, start: 30, due: 14, h: 'Sent a month before the wedding, with a reminder two weeks later.' },
  { k: 'time', t: 'Wedding timeline', auto: 1, start: 30, due: 14, h: 'Ticks itself when the file lands in their folder.' },
  { k: 'ins', t: 'Event day insurance', auto: 1, start: 30, due: 14, h: 'Ticks itself when the file lands. It must include host liquor liability if they serve alcohol.' },
  { k: 'coi', t: 'Vendor certificates (COIs)', auto: 1, start: 30, due: 14, h: 'Checked against their vendor list every hour.' },
  { k: 'fee', t: 'Labor and flip fee invoice', auto: 1, start: 30, due: 1, h: 'Drafted in HoneyBook once the questionnaire gives the final guest count. You send it.' },
  { k: 'code', t: 'House code', us: 1, start: 14, due: 7, h: 'Create the code in MojoBox, then enter it here. The email to the couple is drafted for you.', ph: 'e.g. 4821' },
  { k: 'flip', t: 'Flip fee', opt: 1, start: 30, due: 14, h: 'For a ceremony on the reception lawn that we flip during cocktail hour. Enter the price you quoted.', ph: '$' }];
const items = c => ITEMS.filter(i => i.k === 'fee' ? inv(c) || /^(draft ready|review)/i.test(c.feeStatus) : i.k === 'sign' ? c.hb : true);
const recv = (w, d) => d ? w + ' ' + short(d) : '';
const val = (c, i) => ({ sign: () => c.contract === 'signed' ? 'Signed by you and the couple' : '', folder: () => recv('Sent', c.folder), quest: () => recv('Received', c.quest), time: () => recv('Received', c.time), ins: () => recv('Received', c.ins),
  coi: () => c.coiHand ? 'Marked complete by hand' : c.coiAuto ? 'All on file' : '', fee: () => c.feeSent ? 'Invoice sent ' + short(c.feeSent) : '', flip: () => c.flip ? usd(c.flip) : '' }[i.k] || (() => c[i.k]))();
const state = (c, i) => val(c, i) ? 'ok' : i.k === 'sign' ? (c.contract === 'needs us' && c.signDone ? (c.signDone.back ? 'bad' : 'now') : c.contract === 'needs us' ? (c.signed && c.signed < add(D.today, -7) ? 'bad' : 'now') : c.contract === 'waiting on couple' ? 'now' : 'later')
  : i.k === 'folder' && !c.email ? 'later' : i.opt || left(c) > i.start + 1 ? 'later' : left(c) < i.due ? 'bad' : 'now';
function why(c, i) {
  if (i.k === 'sign' && c.contract === 'needs us' && c.signDone) return c.signDone.back ? 'Marked done, but HoneyBook still showed it unsigned at the last check' : 'Marked done by ' + c.signDone.by;
  if (i.k === 'sign') return c.contract === 'needs us' ? 'They signed' + (c.signed ? ' ' + short(c.signed) : '') + '. It still needs yours' : 'Sent' + (c.contractSent ? ' ' + short(c.contractSent) : '') + ', not signed yet';
  if (i.k === 'folder') return 'The automatic email hasn’t gone out. It was due ' + short(before(c, 60));
  const d = 'ue ' + short(before(c, i.due));
  if (i.k === 'coi') return (c.coiMissing ? 'Missing: ' + c.coiMissing.replace(/\.$/, '') + '. ' : 'Nothing on file yet. ') + 'D' + d;
  if (i.k === 'fee') return (/^review/i.test(c.feeStatus) ? c.feeStatus : /^draft ready/i.test(c.feeStatus) ? 'The invoice' + (inv(c) ? ' for ' + usd(inv(c)) : '') + ' is ready to send' : 'Waiting for the final guest count') + '. D' + d;
  return 'D' + d;
}
const todos = c => tasks(c).filter(t => !t.wait), waiting = c => tasks(c).filter(t => t.wait);
function tasks(c) {
  if (!/ and | & /i.test(c.name) || c.status || c.date < D.today) return [];
  const out = zs(c).filter(z => /^(awaiting approval|review)/i.test(z.hbNote) && !/received, but the next installment/i.test(z.hbNote)).map(z => ({ t: /^await/i.test(z.hbNote) ? 'Approve a ' + usd(z.amt) + ' Zelle payment' : 'Check a ' + usd(z.amt) + ' Zelle payment', d: z.mark?.back ? 'Marked done, but the last check still couldn’t confirm it' : 'From ' + z.from + ', ' + short(z.date), s: z.mark?.back ? 'bad' : 'now', us: 1, link: zlink(z), key: z.id, m: z.mark, wait: z.mark && !z.mark.back }));
  const l = late(c); if (l) out.push({ t: 'Payment of ' + usd(l.amt) + ' is late', d: 'Was due ' + short(l.due), s: 'bad' });
  return out.concat(items(c).filter(i => ['now', 'bad'].includes(state(c, i))).map(i => {
    const us = i.k === 'sign' ? c.contract === 'needs us' : i.k === 'fee' ? /^(draft ready|review)/i.test(c.feeStatus) : i.k === 'coord' ? c.ours === 'yes' : i.us;
    return { t: i.k === 'sign' ? us ? 'Sign their contract' : 'Contract not signed yet' : i.k === 'fee' && us ? 'Send the labor and flip fee invoice' : i.t, d: why(c, i), s: state(c, i), us, key: us && i.k === 'sign' ? 'sign' : '', fee: us && i.k === 'fee', m: us && i.k === 'sign' ? c.signDone : null, wait: us && i.k === 'sign' && c.signDone && !c.signDone.back, link: us && (i.k === 'sign' ? c.contractLink || FILES : i.k === 'fee' ? c.feeLink || FILES : '') };
  }));
}
const zlink = z => (z.hbNote.match(/https:\/\/[^\s)\]]+/) || [by(z.c)?.invLink || FILES])[0];
const ours = c => todos(c).filter(t => t.us), theirs = c => todos(c).filter(t => !t.us);

// ---- pieces ----
const tag = (s, t) => `<span class="tag ${s}">${esc(t)}</span>`;
const href = c => '#couple-' + encodeURIComponent(c.id);
const days = c => { const n = left(c); return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n < 0 ? -n + ' days ago' : n + ' days away'; };
const svc = c => [c.ours === 'yes' && 'Our coordination', c.booth && (c.booth.startsWith('360') ? '360 booth' : 'Photo booth'), labor(c) && 'Labor fee'].filter(Boolean);
const sumTag = c => { if (c.status) return tag('', c.status === 'Rescheduling' ? 'Picking a new date' : c.status); if (c.date < D.today) return tag('', 'Past'); const t = todos(c), u = ours(c), bad = t.some(x => x.s === 'bad'); return u.length ? tag(bad ? 'bad' : 'now', u.length + ' for you') : t.length ? tag(bad ? 'bad' : '', 'Waiting on them') : tag('ok', 'On track'); };
const dateBox = c => `<span class="date">${f(c.date, { month: 'short' })}<b>${P(c.date).getDate()}</b>${f(c.date, { weekday: 'short' })}</span>`;
function card(c) {
  const it = items(c).filter(i => !i.opt), d = it.filter(i => val(c, i)).length;
  return `<a class="panel wed" href="${href(c)}">${dateBox(c)}<span><span class="row"><h3>${esc(c.name)}</h3>${sumTag(c)}</span><span class="muted">${days(c)}${c.guests ? ', ' + esc(c.guests) + ' guests' : ''}, ${c.pkg.toLowerCase()}</span>${svc(c).length ? `<span class="svc">${svc(c).map(t => tag('', t)).join(' ')}</span>` : ''}<span class="bar" role="img" aria-label="${d} of ${it.length} checklist items done"><i style="width:${d / it.length * 100}%"></i></span></span></a>`;
}
const ext = (u, t, cls = 'btn alt') => `<a class="${cls}" href="${esc(u)}" target="_blank" rel="noopener">${t}</a>`;

// ---- home ----
function home() {
  const rank = x => x.t.s === 'bad' ? 0 : 1, u = live().flatMap(c => ours(c).map(t => ({ c, t }))).sort((a, b) => rank(a) - rank(b)), done = live().flatMap(c => waiting(c).map(t => ({ c, t }))), z = zo(), n = u.length + (z.length ? 1 : 0);
  const known = new Set(live().map(c => c.date)), out = D.out.filter(o => !o.signed && !known.has(o.date)), w = live().filter(c => theirs(c).length);
  return `<div class="cols"><section class="stackv"><h2>${n ? n + (n === 1 ? ' thing' : ' things') + ' for you to do' : 'Nothing for you to do'}</h2>
  ${n ? `<div class="panel"><ul class="list">${z.length ? `<li class="row"><span><b>Match ${z.length} Zelle ${z.length > 1 ? 'payments' : 'payment'}</b><br><span class="muted">${usd(z.reduce((a, x) => a + x.amt, 0))} from ${z.slice(0, 3).map(x => esc(x.from)).join(', ')}${z.length > 3 ? ' and others' : ''}</span></span><a class="btn alt" href="#payments">Match</a></li>` : ''}${u.map(({ c, t }) => `<li class="row"><span style="flex:1 1 220px"><b>${esc(t.t)}</b> ${t.s === 'bad' ? tag('bad', t.m?.back ? 'Not verified' : 'Late') : ''}<br><a href="${href(c)}">${esc(c.name)}</a>, ${short(c.date)}<br><span class="muted">${esc(t.d)}</span></span>${t.link ? `<span class="row">${ext(t.link, t.link === FILES ? 'Open HoneyBook' : t.key === 'sign' ? 'Open contract' : 'Open invoice')}${t.key ? `<button class="btn" data-done="${esc(t.key)}" data-id="${esc(c.id)}" aria-label="Done: ${esc(t.t + ', ' + c.name)}">Done</button>` : t.fee ? `<button class="btn" data-sent="${esc(c.id)}" aria-label="Mark sent: ${esc(c.name)}">Mark sent</button>` : ''}</span>` : `<a class="btn alt" href="${href(c)}">Open</a>`}</li>`).join('')}</ul></div>` : ''}
  ${done.length ? `<h2 style="margin-top:12px">Done, waiting to be verified</h2><div class="panel"><p class="muted">These clear on their own once HoneyBook confirms them. Contracts are checked every hour from 7 AM to 9 PM, and Zelle payments at 7:30 AM, 12:30 PM and 5:30 PM. Anything HoneyBook still shows as not done goes back on your list.</p><ul class="list" style="margin-top:12px">${done.map(({ c, t }) => `<li class="row"><span style="flex:1 1 220px"><b>${esc(t.t)}</b><br><a href="${href(c)}">${esc(c.name)}</a>, ${short(c.date)}<br><span class="muted">Marked done by ${esc(t.m.by)}</span></span><button class="link" data-undone="${esc(t.key)}" data-id="${esc(c.id)}" aria-label="Put back: ${esc(t.t + ', ' + c.name)}">Put back</button></li>`).join('')}</ul></div>` : ''}
  <h2 style="margin-top:12px">Waiting on couples</h2>
  ${out.length ? `<div class="panel"><h3>Contracts out, not signed yet</h3><ul class="list" style="margin-top:8px">${out.map(o => `<li class="row"><b>${esc(o.name)}</b><span class="muted">${short(o.date)}${o.sent ? ', sent ' + short(o.sent) : ''}</span></li>`).join('')}</ul></div>` : ''}
  ${w.map(c => `<div class="panel"><div class="row"><h3><a href="${href(c)}" style="color:inherit">${esc(c.name)}</a></h3><span class="muted">${days(c)}</span></div><ul class="list" style="margin-top:10px">${theirs(c).map(t => `<li><div class="row"><b>${esc(t.t)}</b>${t.s === 'bad' ? tag('bad', 'Late') : ''}</div><span class="muted">${esc(t.d)}</span></li>`).join('')}</ul></div>`).join('') || (out.length ? '' : '<p class="panel muted">Nothing right now.</p>')}
  </section><section class="stackv"><h2>Next weddings</h2>${live().filter(c => !c.status).slice(0, 5).map(card).join('') || '<p class="panel muted">No upcoming weddings.</p>'}<a class="btn alt" href="#table">See all couples</a>
  <p class="muted">${D.hbSynced ? 'HoneyBook last checked ' + esc(short(D.hbSynced.slice(0, 10)) + D.hbSynced.slice(10)) + '.' : 'HoneyBook hasn’t been checked yet, so signatures and due dates aren’t included.'}</p></section></div>`;
}

// ---- calendar and table ----
const toggle = t => `<div class="row" style="margin-bottom:16px;justify-content:start;gap:10px 20px"><h2>${t ? 'All weddings' : 'Calendar'}</h2><div class="seg" role="group" aria-label="View"><a href="#calendar" ${t ? '' : 'aria-current="true"'}>Month</a><a href="#table" ${t ? 'aria-current="true"' : ''}>Table</a></div></div>`;
const up = c => c.date >= D.today && c.status !== 'Cancelled';
const FLT = { '': up, 'Our coordination': c => up(c) && c.ours === 'yes', 'Photo booth': c => up(c) && !!c.booth, 'Labor fee': c => up(c) && !!labor(c), 'Past and cancelled': c => !up(c) };
const COL = [['date', 'Date', c => c.date], ['name', 'Couple', c => c.name.toLowerCase()], ['pkg', 'Package', c => c.pkg], ['guests', 'Guests', heads, 1], ['', 'Services'], ['paid', 'Paid', c => c.paid, 1], ['bal', 'Balance', c => c.total - c.paid, 1], ['due', 'Next due', c => nextPay(c)?.due || '9'], ['', 'To do']];
function listHtml() {
  const g = COL.find(x => x[0] === srt)[2], r = D.couples.filter(c => FLT[flt](c) && (c.name + c.email + long(c.date)).toLowerCase().includes(q.toLowerCase())).sort((a, b) => (g(a) < g(b) ? -1 : g(a) > g(b) ? 1 : 0) * dir);
  if (!r.length) return '<p>No couples match.</p>';
  const owed = r.filter(c => c.status !== 'Cancelled').reduce((a, c) => a + Math.max(0, c.total - c.paid), 0);
  return `<div class="scroll"><table><thead><tr>${COL.map(([k, t, , n]) => `<th ${n ? 'class="num"' : ''} ${k && k === srt ? `aria-sort="${dir > 0 ? 'ascending' : 'descending'}"` : ''}>${k ? `<button data-sort="${k}" ${k === srt ? 'data-on' : ''}>${t}${k === srt ? (dir > 0 ? ' ↑' : ' ↓') : ''}</button>` : t}</th>`).join('')}</tr></thead><tbody>${r.map(c => { const np = nextPay(c); return `<tr><td class="nw">${f(c.date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</td><td><a href="${href(c)}">${esc(c.name)}</a></td><td>${c.pkg}</td><td class="num" data-l="Guests">${esc(c.guests)}</td><td>${svc(c).length ? `<span class="svc" style="margin:0">${svc(c).map(t => tag('', t)).join('')}</span>` : ''}</td><td class="num" data-l="Paid">${usd(c.paid)}</td><td class="num" data-l="Balance">${c.total ? usd(Math.max(0, c.total - c.paid)) : ''}</td><td class="nw" data-l="Next due">${!c.sched.length ? '' : np ? got1(c, np) ? 'Received' : late(c) ? tag('bad', short(np.due) + ', late') : short(np.due) : 'Paid in full'}</td><td>${sumTag(c)}</td></tr>`; }).join('')}</tbody></table></div><p class="muted" style="margin-top:12px">${r.length} ${r.length === 1 ? 'wedding' : 'weddings'}, ${usd(owed)} still to come in.</p>`;
}
const table = () => toggle(1) + `<label for="q" style="margin-top:0">Search by name, email or month</label><input id="q" type="search" value="${esc(q)}"><div class="chips" role="group" aria-label="Show only">${Object.keys(FLT).map(k => `<button class="btn alt" data-flt="${k}" aria-pressed="${flt === k}">${k || 'Upcoming'}</button>`).join('')}</div><div class="panel" id="res" style="margin-top:16px">${listHtml()}</div>`;
const COLORS = { green: '#3d8a5a', blue: '#3b6ea5', purple: '#7b4fa3', pink: '#c2508a', orange: '#d0782a', teal: '#2b8a8a' };
const disc = d => { const x = D.discounts[d]; return x && { ...x, c: COLORS[x.color] || COLORS.purple }; };
const at = d => D.couples.find(c => !c.status && c.date === d), outAt = d => D.out.find(o => o.date === d), holdAt = d => D.holds.find(h => h.date === d);
const months = () => [...Array(42)].map((_, i) => { const t = P(D.today); return iso(new Date(t.getFullYear(), t.getMonth() - 3 + i, 1)).slice(0, 7); });
function month() {
  const M = months(), [y, m] = mo.split('-').map(Number), n = new Date(y, m, 0).getDate(), keys = {};
  let h = '<div class="cal">' + ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => `<div class="dow">${d}</div>`).join('') + '<span></span>'.repeat(new Date(y, m - 1, 1).getDay());
  for (let i = 1; i <= n; i++) {
    const d = iso(new Date(y, m - 1, i)), c = at(d) || outAt(d), o = !c && holdAt(d), past = d < D.today, x = !c && !past && disc(d); if (x) keys[x.text] = x.c;
    h += `<button data-day="${d}" aria-pressed="${sel === d}" aria-label="${long(d)}, ${c ? 'booked, ' + esc(c.name) : o ? 'on hold, ' + esc(o.name) : 'open'}${x ? ', ' + esc(x.text) : ''}" class="${c ? 'booked' : o ? 'hold' : ''} ${past ? 'past' : ''} ${x ? 'disc' : ''}" ${x ? `style="--dc:${x.c}"` : ''}><span>${i}</span>${c || o ? `<small class="l">${esc((c || o).name)}</small><small class="s nw">${esc((c || o).name.split(/\s+(?:and|&)\s+/i).map(k => k[0]).join('&'))}</small>` : ''}</button>`;
  }
  return toggle(0) + `<div class="cols"><section class="panel"><div class="row" style="margin-bottom:12px;flex-wrap:nowrap"><button class="btn alt" data-mo="-1" aria-label="Previous month" ${mo === M[0] ? 'disabled' : ''}>‹</button><select id="mo" aria-label="Month" style="max-width:220px">${M.map(k => `<option value="${k}" ${k === mo ? 'selected' : ''}>${f(k + '-01', { month: 'long', year: 'numeric' })}</option>`).join('')}</select><button class="btn alt" data-mo="1" aria-label="Next month" ${mo === M[41] ? 'disabled' : ''}>›</button></div>${h}</div>
  <div class="key"><span><i style="background:var(--redbg)"></i>Booked</span><span><i style="background:var(--amberbg)"></i>Soft hold</span>${Object.entries(keys).map(([t, c]) => `<span><i style="background:${c}"></i>${esc(t)}</span>`).join('')}</div></section><section class="stackv" id="day">${day()}</section></div>`;
}
function day() {
  if (!sel) return '<p class="panel muted">Pick a day to see who has it, or to place a soft hold.</p>';
  const c = at(sel), u = outAt(sel), o = holdAt(sel), x = disc(sel), past = sel < D.today, h2 = `<h2>${long(sel)}</h2>`;
  if (c) return h2 + card(c);
  if (u) return h2 + `<div class="panel"><div class="row"><h3>${esc(u.name)}</h3>${tag('now', u.signed ? 'Booked in HoneyBook' : 'Contract out')}</div><p class="muted" style="margin-top:6px">${u.signed ? 'They aren’t on the Calendar sheet yet.' : 'Not signed yet, but the date is taken.'}</p></div>`;
  const dx = x && !past ? `<div class="panel" style="border-color:${x.c}"><b>${esc(x.text)}</b>${x.note ? `<p class="muted">${esc(x.note)}</p>` : ''}</div>` : '';
  if (o) return h2 + `<div class="panel"><div class="row"><h3>${esc(o.name)}</h3>${tag('now', 'Soft hold')}</div><p class="muted" style="margin:6px 0 12px">Held through ${long(o.thru)}. ${esc(o.email)}</p><div class="row" style="justify-content:start"><button class="btn alt" data-extend>Extend 7 days</button><button class="btn alt" data-release>Release</button></div></div>${dx}`;
  return h2 + dx + `<div class="panel"><h3>${past ? 'Past date' : 'Open'}</h3>${past ? '' : `<label for="hn">Couple’s names</label><input id="hn" autocomplete="off" maxlength="80"><label for="he">Email</label><input id="he" type="email" autocomplete="off"><label for="hd">Hold for</label><select id="hd"><option value="3">3 days</option><option value="7" selected>7 days</option><option value="14">14 days</option></select><button class="btn" data-hold style="margin-top:14px">Place a soft hold</button><p class="muted" style="margin-top:8px">They get a confirmation email within a few minutes.</p>`}</div>`;
}

// ---- payments ----
const npTxt = c => { const p = nextPay(c); return p ? usd(p.amt) + ' due ' + short(p.due) : short(c.date); };
function payments() {
  const o = zo(), done = D.zelle.filter(z => z.c || z.aside).sort((a, b) => a.date < b.date ? 1 : -1).slice(0, 15), lim = add(D.today, 60);
  const due = live().flatMap(c => c.sched.filter(p => !p.paid && p.due <= lim).map(p => ({ c, p }))).sort((a, b) => a.p.due < b.p.due ? -1 : 1);
  return `<div class="cols"><section class="stackv"><h2>${o.length ? o.length + ' Zelle ' + (o.length > 1 ? 'payments' : 'payment') + ' to match' : 'Every Zelle payment is matched'}</h2>${o.map(z => `<div class="panel"><div class="row"><h3>${esc(z.from)}</h3><span class="big">${usd(z.amt)}</span></div><p class="muted">${short(z.date)}${z.memo ? ', memo “' + esc(z.memo) + '”' : ', no memo'}</p><p style="margin-top:8px">${esc(z.why)}</p>
  <div class="pick">${z.hint.map(by).filter(Boolean).map(c => `<button class="btn alt" data-match="${esc(z.id)}" data-to="${esc(c.id)}"><b>${esc(c.name)}</b><span class="muted">${npTxt(c)}</span></button>`).join('')}</div>
  <label for="to-${esc(z.id)}">${z.hint.length ? 'Or another couple' : 'Choose the couple'}</label><select id="to-${esc(z.id)}" data-pick="${esc(z.id)}"><option value="">Pick a couple</option>${live().filter(c => !z.hint.includes(c.id)).map(c => `<option value="${esc(c.id)}">${esc(c.name)}, ${short(c.date)}</option>`).join('')}</select>
  <label class="check"><input type="checkbox" id="al-${esc(z.id)}" checked>Match ${esc(z.from)} to them from now on</label><button class="link" data-aside="${esc(z.id)}">This isn’t a couple’s payment</button></div>`).join('') || '<p class="panel muted">New Zelle payments that don’t match a couple will show up here.</p>'}</section>
  <section class="stackv"><div class="panel"><h2>Due in the next 60 days</h2>${due.length ? `<ul class="list">${due.map(({ c, p }) => `<li class="row"><span><a href="${href(c)}">${esc(c.name)}</a><br><span class="muted">Due ${short(p.due)}</span></span><span style="text-align:right"><b>${usd(p.amt)}</b>${got1(c, p) ? '<br>' + tag('ok', 'Received') : p.due < D.today ? '<br>' + tag('bad', 'Late') : ''}</span></li>`).join('')}</ul>` : `<p class="muted">${D.hbSynced ? 'Nothing due.' : 'Due dates appear after the first HoneyBook check.'}</p>`}</div>
  <div class="panel"><h2>Recent Zelle payments</h2><ul class="list">${done.map(z => `<li><div class="row"><b>${esc(z.from)}</b><b>${usd(z.amt)}</b></div><span class="muted">${short(z.date)}. ${z.aside ? 'Not a couple’s payment' : (by(z.c) ? `<a href="${href(by(z.c))}">${esc(by(z.c).name)}</a>` : esc(z.c)) + '. ' + (z.done ? 'Recorded in HoneyBook' : esc(z.hbNote.replace(/https:\/\/\S+/g, '').slice(0, 140) || 'Waiting for the next HoneyBook check'))}</span>${z.done ? '' : `<br>${z.aside ? `<button class="link" data-back="${esc(z.id)}">Put it back</button>` : `<button class="link" data-unmatch="${esc(z.id)}">Undo this match</button>`}`}</li>`).join('') || '<li class="muted">None yet.</li>'}</ul></div></section></div>`;
}
function match(msg, to) {
  const remember = $('al-' + msg).checked, z = D.zelle.find(x => x.id === msg), c = by(to);
  act(r => usd(D.zelle.filter(x => r.msgs.includes(x.id)).reduce((a, x) => a + x.amt, 0) || z.amt) + ' matched to ' + c.name + (r.msgs.length > 1 ? ' (' + r.msgs.length + ' payments)' : ''), 'bookMatchZelle', { msg, id: to, remember }, r => act('Match undone', 'bookUnmatchZelle', { msgs: r.msgs, alias: r.alias }));
}

// ---- vendors ----
function vendors() {
  const soon = add(D.today, 30), rank = v => v.exp && v.exp < D.today ? 0 : v.follow ? 1 : v.exp && v.exp < soon ? 2 : 3;
  const r = [...D.vendors].filter(v => (v.name + v.email).toLowerCase().includes(q.toLowerCase())).sort((a, b) => rank(a) - rank(b) || (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1));
  return `<h2>Vendor certificates</h2><p class="muted" style="margin:6px 0 16px">One entry per vendor, reused for every wedding they work. Vendors send these through the form, so there’s nothing to type here.</p><label for="vq">Search</label><input id="vq" type="search" value="${esc(q)}"><div class="panel" id="vres" style="margin-top:16px">${r.length ? `<ul class="list">${r.map(v => `<li><div class="row"><b>${esc(v.name)}</b>${v.exp && v.exp < D.today ? tag('bad', 'Expired ' + short(v.exp)) : v.follow ? tag('now', 'Needs follow-up') : v.exp ? tag(rank(v) === 2 ? 'now' : 'ok', 'Valid to ' + f(v.exp, { month: 'short', day: 'numeric', year: 'numeric' })) : tag('now', v.status || 'No expiry date')}</div><span class="muted">${esc([v.email, v.phone].filter(Boolean).join(', '))}</span></li>`).join('')}</ul>` : '<p>No vendors match.</p>'}</div>`;
}

// ---- one couple ----
function item(c, i) {
  const s = state(c, i), v = val(c, i), e = !i.auto && c.hasRow, url = /^https?:/.test(v), pre = i.k === 'coord' && c.ours === 'yes' && !v ? 'info@foreverenchantedevents.com' : i.k === 'flip' ? c.flip || '' : v;
  const more = e && open === i.k ? `<div class="edit"><input id="in-${i.k}" aria-label="${i.t}" value="${esc(pre)}" placeholder="${i.ph}" autocomplete="off"><div class="row" style="justify-content:start"><button class="btn" data-save="${i.k}">Save</button><button class="btn alt" data-open="">Cancel</button></div></div>`
    : e ? `<button class="link" data-open="${i.k}">${v ? 'Change' : 'Add'}</button>` : i.k === 'sign' && c.contract === 'needs us' ? (c.signDone && !c.signDone.back ? `<button class="link" data-undone="sign" data-id="${esc(c.id)}">Not signed after all</button>` : `<div class="row" style="justify-content:start">${ext(c.contractLink || FILES, 'Sign it in HoneyBook', 'link')}<button class="link" data-done="sign" data-id="${esc(c.id)}">I signed it</button></div>`)
    : i.k === 'fee' && !v && /^draft ready/i.test(c.feeStatus) ? `<button class="link" data-fee="1">Mark it sent</button>` : i.k === 'fee' && v ? `<button class="link" data-fee="">It wasn’t sent</button>`
    : i.k === 'coi' && c.hasRow && !c.coiAuto ? `<button class="link" data-coi="${c.coiHand ? '' : 1}">${c.coiHand ? 'Not complete after all' : 'I checked these myself, mark complete'}</button>` : '';
  return `<li class="item"><span class="mark ${s === 'later' ? '' : s}" aria-hidden="true">${s === 'ok' ? '✓' : s === 'bad' ? '!' : ''}</span><div><div class="row"><b>${i.t}</b>${s === 'ok' ? tag('ok', 'Done') : i.k === 'sign' ? tag(s === 'later' ? '' : s, c.contract === 'needs us' ? c.signDone && !c.signDone.back ? 'Waiting to be verified' : 'Needs your signature' : c.contract ? 'Waiting on them' : 'Not checked yet') : i.opt ? tag('', 'Optional') : s === 'later' ? tag('', 'Due ' + short(before(c, i.due))) : tag(s, (s === 'bad' ? 'Late, was due ' : 'Due ') + short(before(c, i.due)))}</div>
  ${v ? `<div style="overflow-wrap:anywhere">${url ? ext(v, 'Open the link', '') : esc(v)}</div>` : ['sign', 'coi', 'fee'].includes(i.k) && ['now', 'bad'].includes(s) ? `<div>${esc(why(c, i))}</div>` : ''}<div class="muted">${i.auto ? 'Automatic. ' : ''}${i.h}</div>${more}</div></li>`;
}
const BOOTHS = ['', ...['Photo booth', 'Glamour booth', '360 video booth'].flatMap(b => [3, 4, 5].map(h => b + ', ' + h + ' hours'))];
function couple(id) {
  const c = by(id); if (!c) return '<p class="panel">That booking wasn’t found. It may have a new date. <a href="#table">See all couples</a></p>';
  const np = nextPay(c), fee = labor(c), gone = c.status === 'Cancelled', booths = BOOTHS.includes(c.booth) ? BOOTHS : [...BOOTHS, c.booth], z = zsum(c), mail = c.email.split(/[,;\s]+/).filter(x => /@/.test(x));
  return `<p style="margin:0 0 10px"><a href="#table">All couples</a></p><div class="row" style="margin-bottom:18px"><div><h1>${esc(c.name)}</h1><p style="margin-top:6px">${long(c.date)}${gone ? '' : ', ' + days(c)}</p></div><div class="row">${c.status ? tag(gone ? '' : 'now', gone ? 'Cancelled' : 'Picking a new date') : ''}${c.folderLink ? ext(c.folderLink, 'Wedding folder') : ''}${ext(c.contractLink || FILES, 'HoneyBook')}</div></div>
  <div class="cols"><div class="stackv"><section class="panel"><h2>Checklist</h2>${c.hasRow ? '' : '<p class="muted" style="margin-bottom:10px">This booking isn’t on Bookings Status Checker yet, so the checklist can’t be filled in.</p>'}<ul class="list">${items(c).map(i => item(c, i)).join('')}</ul></section></div>
  <div class="stackv"><section class="panel"><h2>Details</h2><dl class="facts"><div><dt>Package</dt><dd>${c.pkg}${c.pkgNote && !/^(yes|no)$/i.test(c.pkgNote) ? ` <span class="muted">(${esc(c.pkgNote)})</span>` : ''}</dd></div><div><dt>Guests</dt><dd>${c.guests ? esc(c.guests) + ` <span class="muted">${c.guestsFinal ? 'final' : 'estimate'}</span>` : 'Not known yet'}</dd></div><div><dt>Phone</dt><dd>${c.phone ? `<a href="tel:${esc(c.phone.replace(/[^\d+]/g, ''))}">${esc(c.phone)}</a>` : 'None'}</dd></div><div><dt>Email</dt><dd>${mail.map(m => `<a href="mailto:${esc(m)}">${esc(m)}</a>`).join('<br>') || 'None'}</dd></div></dl></section>
  <section class="panel"><h2>Services from us</h2><label for="ours" style="margin-top:0">Coordination</label><select id="ours">${[['', 'Not decided yet'], ['yes', 'Ours'], ['no', 'They have their own']].map(([v, t]) => `<option value="${v}" ${c.ours === v ? 'selected' : ''}>${t}</option>`).join('')}</select>
  <label for="booth">Photo booth</label><select id="booth">${booths.map(t => `<option value="${esc(t)}" ${c.booth === t ? 'selected' : ''}>${esc(t) || 'None'}</option>`).join('')}</select>
  <div class="row" style="margin-top:14px"><b>Labor fee</b>${fee ? tag(c.feeSent ? 'ok' : 'now', usd(fee)) : tag('', 'Not needed')}</div><p class="muted">${/^no/i.test(c.feeInContract) ? 'Their contract doesn’t include it.' : fee ? `${esc(c.guests)} guests${c.guestsFinal ? '' : ' estimated'}.${/^yes/i.test(c.feeInContract) ? '' : ' Check that their contract includes it.'}${c.feeStatus ? ' ' + esc(c.feeStatus) + '.' : ''}` : 'It starts at 150 guests.'}</p>${c.flip ? `<div class="row" style="margin-top:10px"><b>Flip fee</b>${tag(c.feeSent ? 'ok' : 'now', usd(c.flip))}</div><p class="muted">Goes on the same invoice as the labor fee.</p>` : ''}</section>
  <section class="panel"><h2>Payments</h2><div class="row"><span><span class="big">${usd(c.paid)}</span> <span class="muted">${c.total ? 'of ' + usd(c.total) + ' ' : ''}paid</span></span>${late(c) ? tag('bad', 'Behind') : !c.sched.length ? '' : !np ? tag('ok', 'Paid in full') : got1(c, np) ? tag('ok', 'Up to date') : tag('', 'Next due ' + short(np.due))}</div>${c.total ? `<div class="bar"><i style="width:${Math.min(100, c.paid / c.total * 100)}%"></i></div>` : ''}${z ? `<p style="margin-top:10px">Plus ${usd(z)} by Zelle that isn’t in HoneyBook yet.</p>` : ''}
  ${c.pays.length ? `<ul class="list" style="margin-top:12px">${c.pays.map(p => `<li class="row"><span>Paid ${short(p.date)}<br><span class="muted">${esc(p.how)}</span></span><b>${usd(p.amt)}</b></li>`).join('')}</ul>` : '<p class="muted" style="margin-top:10px">No payments recorded yet.</p>'}${c.sched.some(p => !p.paid) ? `<h3 style="margin:14px 0 4px">Still to come</h3><ul class="list">${c.sched.filter(p => !p.paid).map(p => `<li class="row"><span>Due ${short(p.due)}</span><b>${usd(p.amt)}</b></li>`).join('')}</ul>` : ''}</section>
  <section class="panel"><h2>Notes</h2><textarea id="note" rows="3" aria-label="Notes" maxlength="4000" placeholder="Anything we should both know">${esc(c.note)}</textarea><button class="btn" data-note style="margin-top:8px">Save note</button>${c.tour ? `<h3 style="margin:18px 0 4px">From their tour</h3><p class="pre">${esc(c.tour)}</p>` : ''}</section>
  ${c.date < D.today && !gone ? '' : `<section class="panel"><h2>Change this booking</h2><div class="row" style="justify-content:start">${gone ? '<button class="btn alt" data-reinstate>Reinstate booking</button>' : '<button class="btn alt" data-date>Change date</button><button class="btn alt" data-cancel>Cancel booking</button>'}</div></section>`}
  <section class="panel"><h2>History</h2>${c.log.length ? `<ul class="list">${c.log.map(l => `<li>${esc(l[2])}<br><span class="muted">${short(l[0])}, ${esc(l[1])}</span></li>`).join('')}</ul>` : '<p class="muted">Changes made in this app show up here.</p>'}</section></div></div>`;
}

// ---- dialogs ----
const show = (t, b) => { $('dlg').innerHTML = `<h2 id="dlgT">${t}</h2>${b}`; if (!$('dlg').open) $('dlg').showModal(); }, shut = '<button class="btn alt" data-shut>Close</button>';
const ul = a => '<ul>' + a.map(x => '<li>' + x + '</li>').join('') + '</ul>';
const HB = { date: ['Send the new contract and invoice', 'Expire the old invoice'], cancel: ['Draft the cancellation amendment', 'Archive the project and expire unpaid invoices'] };
function dateDlg(c) {
  show('Change date for ' + esc(c.name), `<label for="nd">New date (now ${long(c.date)})</label><input type="date" id="nd" min="${add(D.today, 1)}"><p id="av" role="status" style="margin-top:8px"></p><label for="np">Venue price</label><input id="np" inputmode="decimal" value="${c.total || ''}"><p class="muted">Change this if the new date is priced differently.</p>
  <h3 style="margin-top:14px">The app does this</h3>${ul(['Moves the booking on every tab of the sheet', 'Keeps their payments and notes attached', 'Moves the wedding on the Google Calendar'])}<h3>You still do this in HoneyBook</h3>${ul(HB.date)}<div class="row" style="justify-content:start;margin-top:14px"><button class="btn" id="go" data-domove="${esc(c.id)}">Change the date</button>${shut}</div>`); avail();
}
function avail() {
  const v = $('nd').value, c = by($('go').dataset.domove), b = v && (D.couples.find(x => !x.status && x.date === v && x.id !== c.id) || D.out.find(o => o.date === v && o.name !== c.name)), h = v && holdAt(v), same = v === c.date && !c.status, ok = v && v > D.today && !b && !same;
  $('av').innerHTML = !v ? '<span class="muted">Pick a date to check it.</span>' : b ? tag('bad', 'Taken by ' + b.name) : same ? tag('bad', 'That’s the date they have now') : !ok ? tag('bad', 'That date has passed') : h ? tag('now', 'On hold for ' + h.name) + '<br><span class="muted">You can go ahead if that hold is for this couple.</span>' : tag('ok', long(v) + ' is open');
  $('go').disabled = !ok; $('go').style.opacity = ok ? 1 : .5;
}
const cancelDlg = c => show('Cancel ' + esc(c.name) + '?', `<h3 style="margin-top:14px">The app does this</h3>${ul(['Marks the booking cancelled and opens the date', 'Stops their to-dos', 'Keeps their payment history'])}<h3>You still do this</h3>${ul([...HB.cancel, 'Remove the wedding from the Google Calendar'])}<label for="why">Reason (optional)</label><input id="why" maxlength="300"><div class="row" style="justify-content:start;margin-top:14px"><button class="btn red" data-docancel="${esc(c.id)}">Cancel the booking</button>${shut}</div>`);
function moved(c, r, date, folder) {
  const back = () => act('Moved back to ' + short(r.was), 'bookMoveDate', { id: r.id, date: r.was, price: r.wasPrice || '' }).then(x => { if (x) location.hash = '#couple-' + encodeURIComponent(x.id); });
  show(esc(c.name) + ' moved to ' + short(date), `<h3 style="margin-top:12px">Still to do</h3>${ul([...HB.date, ...(r.event === 'moved' ? [] : ['Move the wedding on the Google Calendar (I couldn’t find one clear match)']), ...(folder ? ['Rename their Drive folder with the new date'] : [])])}<div class="row" style="justify-content:start"><button class="btn" data-shut>Done</button><button class="btn alt" id="mvb">Move it back</button></div>`);
  $('mvb').onclick = () => { $('dlg').close(); back(); };
}

// ---- drawing and events ----
const cur = () => { if (!location.hash.startsWith('#couple-')) return ''; try { return decodeURIComponent(location.hash.slice(8)); } catch { return ''; } };
function draw() {
  if (!D) return; const h = location.hash.slice(1) || 'home', id = cur(), nz = zo().length;
  $('top').innerHTML = `<div class="row"><div>${id ? '' : '<h1>Venue bookings</h1>'}<p class="who">${f(D.today, { weekday: 'long', month: 'long', day: 'numeric' })}. Signed in as ${esc(D.me)}</p></div><div class="row"><button class="link" data-refresh>Refresh</button><button class="link" data-out>Sign out</button></div></div><nav aria-label="Main">${[['home', 'Home'], ['calendar', 'Calendar'], ['payments', 'Payments'], ['vendors', 'Vendors']].map(([k, t]) => `<a href="#${k}" ${h === k || k === 'calendar' && (id || h === 'table') || k === 'home' && !id && !['calendar', 'table', 'payments', 'vendors'].includes(h) ? 'aria-current="page"' : ''}>${t}${k === 'payments' && nz ? ` (${nz})` : ''}</a>`).join('')}</nav>`;
  $('main').innerHTML = id ? couple(id) : ({ calendar: month, table, payments, vendors }[h] || home)();
}
addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || !D) return; const d = b.dataset, c = by(cur());
  if ('undo' in d) { const u = undoFn; $('toast').hidden = true; u?.(); }
  else if (d.done) mark(d.id, d.done, true); else if (d.undone) mark(d.id, d.undone, false);
  else if (d.sent) { const k = by(d.sent); saveField(k, 'feeSent', true, 'Invoice marked sent'); }
  else if ('shut' in d) $('dlg').close();
  else if ('refresh' in d) { toast('Refreshing…', null, true); load().then(() => D && toast('Up to date')); }
  else if ('out' in d) { store('eheBookingSession', null); session = null; window.google?.accounts?.id?.disableAutoSelect(); signIn(); }
  else if ('open' in d) { const last = open; open = d.open; draw(); (open ? $('in-' + open) : document.querySelector(`[data-open="${last}"]`))?.focus(); }
  else if (d.save) { const i = ITEMS.find(x => x.k === d.save), v = $('in-' + d.save).value.trim(); saveField(c, i.k, v, v ? i.t + ' saved' : i.t + ' cleared'); }
  else if ('coi' in d) saveField(c, 'coiHand', !!d.coi, d.coi ? 'Certificates marked complete' : 'Certificates unmarked');
  else if ('fee' in d) saveField(c, 'feeSent', !!d.fee, d.fee ? 'Invoice marked sent' : 'Invoice marked not sent');
  else if ('note' in d) saveField(c, 'note', $('note').value.trim(), 'Note saved');
  else if ('date' in d) dateDlg(c); else if ('cancel' in d) cancelDlg(c);
  else if (d.domove) { const v = $('nd').value, k = by(d.domove), folder = !!k.folderLink, price = $('np').value.trim(); $('dlg').close(); act(k.name + ' moved to ' + short(v), 'bookMoveDate', { id: k.id, date: v, price, overHold: true }).then(r => { if (r) { location.hash = '#couple-' + encodeURIComponent(r.id); setTimeout(moved, 60, k, r, v, folder); } }); }
  else if (d.docancel) { const k = by(d.docancel), reason = $('why').value.trim(); $('dlg').close(); act(k.name + ' cancelled', 'bookCancel', { id: k.id, reason }, () => act(k.name + ' reinstated', 'bookReinstate', { id: k.id })); }
  else if ('reinstate' in d) act(c.name + ' reinstated', 'bookReinstate', { id: c.id }, () => act(c.name + ' cancelled', 'bookCancel', { id: c.id }));
  else if ('flt' in d) { flt = d.flt; draw(); document.querySelector(`[data-flt="${flt}"]`).focus(); }
  else if (d.sort) { dir = srt === d.sort ? -dir : 1; srt = d.sort; $('res').innerHTML = listHtml(); document.querySelector(`[data-sort="${srt}"]`).focus(); }
  else if (d.mo) { const M = months(); mo = M[M.indexOf(mo) + +d.mo] || mo; sel = ''; draw(); document.querySelector(`[data-mo="${d.mo}"]`).focus(); }
  else if (d.day) { sel = d.day; draw(); document.querySelector(`[data-day="${sel}"]`).focus({ preventScroll: true }); if (innerWidth < 860) $('day').scrollIntoView({ block: 'nearest' }); }
  else if ('hold' in d) { const name = $('hn').value.trim(), date = sel; act('Hold placed on ' + short(date), 'bookPlaceHold', { date, name, email: $('he').value.trim(), days: +$('hd').value }, () => act('Hold removed', 'bookReleaseHold', { date, name })); }
  else if ('extend' in d) { const h = holdAt(sel), r = { date: h.date, name: h.name }; act('Hold extended 7 days', 'bookExtendHold', { ...r, days: 7 }, () => act('Extension undone', 'bookExtendHold', { ...r, days: -7 })); }
  else if ('release' in d) { const h = holdAt(sel); show('Release this hold?', `<p style="margin:10px 0 16px">${long(h.date)} will show as open right away. ${esc(h.name)} aren’t emailed about it.</p><div class="row" style="justify-content:start"><button class="btn red" data-dorelease>Release the hold</button>${shut}</div>`); }
  else if ('dorelease' in d) { const h = holdAt(sel); $('dlg').close(); act('Hold released', 'bookReleaseHold', { date: h.date, name: h.name }); }
  else if (d.match) match(d.match, d.to);
  else if (d.aside) act('Set aside', 'bookSetAsideZelle', { msg: d.aside, on: true }, () => act('Put back', 'bookSetAsideZelle', { msg: d.aside, on: false }));
  else if (d.back) act('Put back', 'bookSetAsideZelle', { msg: d.back, on: false });
  else if (d.unmatch) act('Match undone', 'bookUnmatchZelle', { msgs: [d.unmatch], alias: true });
});
addEventListener('input', e => { const t = e.target; if (t.id === 'q') { q = t.value; $('res').innerHTML = listHtml(); } if (t.id === 'nd') avail(); if (t.id === 'vq') { q = t.value; const n = document.createElement('div'); n.innerHTML = vendors(); $('vres').innerHTML = n.querySelector('#vres').innerHTML; } });
addEventListener('change', e => {
  const t = e.target, c = D && by(cur()); if (!D) return;
  if (t.dataset.pick && t.value) match(t.dataset.pick, t.value);
  if (t.id === 'mo') { mo = t.value; sel = ''; draw(); $('mo').focus(); }
  if (t.id === 'ours') saveField(c, 'ours', t.value, 'Coordination saved');
  if (t.id === 'booth') saveField(c, 'booth', t.value, 'Photo booth saved');
});
addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id?.startsWith('in-')) document.querySelector(`[data-save="${e.target.id.slice(3)}"]`)?.click(); });
addEventListener('hashchange', () => { open = ''; q = ''; if ($('dlg').open) $('dlg').close(); draw(); scrollTo(0, 0); });
// Coming back to the page after a while: get fresh data, unless something is being typed.
addEventListener('visibilitychange', () => { const n = $('note'); if (!document.hidden && D && !saving && !sending.length && Date.now() - loadedAt > 12e4 && !open && !$('dlg').open && !(n && n.value.trim() !== by(cur())?.note) && !$('hn')?.value) load(true); });
session ? load() : signIn();
}

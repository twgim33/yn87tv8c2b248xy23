/* Daily expenses phone page: the rules, with no screen code, so they can be tested on their own.
   Entries are kept in the same shape as the main tracker's phone import file. Amounts are whole sen inside the page. */
(function (root, make) { if (typeof module === 'object' && module.exports) module.exports = make(); else root.DailyCore = make(); })(this, function () {
  'use strict';
  class InputError extends Error {}
  const fail = m => { throw new InputError(m); };
  const pad = n => String(n).padStart(2, '0');
  const todayStr = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const now = (d = new Date()) => `${todayStr(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  /* The oldest date the main tracker accepts for a new entry: the first day of last month. */
  function earliest(today) {
    let [y, m] = today.split('-').map(Number);
    m -= 1; if (m === 0) { m = 12; y -= 1; }
    return `${y}-${pad(m)}-01`;
  }
  function validDate(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const [y, m, d] = s.split('-').map(Number), t = new Date(Date.UTC(y, m - 1, d));
    return y >= 1 && t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
  }

  /* ---- Text: the same tidying and the same allowed characters as the main tracker ---- */
  const SPACES = /[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\x1c-\x1f\x85]/g;
  const TEXT_OK = /^[A-Za-z0-9\u3400-\u4dbf\u4e00-\u9fff\x20-\x7e\u3001-\u3003\u3008-\u3011\u3014-\u301f\u00b7\u2018\u2019\u201c\u201d\u2013\u2014\u2026]*$/;
  const FIRST_OK = /[A-Za-z0-9\u3400-\u4dbf\u4e00-\u9fff]/;
  function cleanText(x) {
    let s = (x == null ? '' : String(x)).normalize('NFKC').replace(SPACES, ' ');
    s = s.replace(/[\p{Cc}\p{Cf}]/gu, '');
    return s.replace(/ {2,}/g, ' ').replace(/^ +| +$/g, '');
  }
  function checkText(x, label, maxlen, required = false) {
    const s = cleanText(x);
    if (!s) { if (required) fail(`${label} is required.`); return ''; }
    if ([...s].length > maxlen) fail(`${label} can have at most ${maxlen} characters.`);
    if (!TEXT_OK.test(s) || /[\p{Cn}\p{Co}\p{Cs}]/u.test(s)) fail(`${label} can use English letters, Chinese characters, digits, spaces and the symbols on a standard keyboard only.`);
    if (!FIRST_OK.test(s[0])) fail(`${label} must start with an English letter, a Chinese character or a digit.`);
    return s;
  }

  /* ---- Amounts: a number or a simple formula such as =23+6+16 or =2.25/2, worked out exactly and rounded down to the sen ---- */
  const MAX_SEN = 999999999n;
  function gcd(a, b) { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b) [a, b] = [b, a % b]; return a; }
  function frac(n, d) { if (d < 0n) { n = -n; d = -d; } const g = gcd(n, d) || 1n; return [n / g, d / g]; }
  /* Returns whole sen, or null when the text is not a number or formula. A result below zero gives a negative number. */
  function amountSen(text) {
    let s = String(text == null ? '' : text).normalize('NFKC').trim().replace(/^=/, '').replace(/[,\s]/g, '').replace(/[x\u00d7]/gi, '*').replace(/\u00f7/g, '/').replace(/[\u2212\u2013]/g, '-');
    if (!s || s.length > 200 || !/^[\d.+\-*/()]+$/.test(s)) return null;
    let i = 0, depth = 0;
    const num = () => {
      const m = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i)); if (!m) throw 0; i += m[0].length;
      const [w, f = ''] = m[0].split('.'); if (w.length + f.length > 30) throw 0;
      return frac(BigInt((w || '0') + f), 10n ** BigInt(f.length));
    };
    const atom = () => {
      if (s[i] === '(') { if (++depth > 20) throw 0; i++; const v = expr(); if (s[i++] !== ')') throw 0; depth--; return v; }
      if (s[i] === '-') { i++; const [n, d] = atom(); return [-n, d]; }
      if (s[i] === '+') { i++; return atom(); }
      return num();
    };
    const term = () => {
      let v = atom();
      while (s[i] === '*' || s[i] === '/') {
        const o = s[i++], r = atom();
        if (o === '/' && r[0] === 0n) throw 0;
        v = o === '*' ? frac(v[0] * r[0], v[1] * r[1]) : frac(v[0] * r[1], v[1] * r[0]);
      }
      return v;
    };
    const expr = () => {
      let v = term();
      while (s[i] === '+' || s[i] === '-') { const o = s[i++], r = term(); v = frac(o === '+' ? v[0] * r[1] + r[0] * v[1] : v[0] * r[1] - r[0] * v[1], v[1] * r[1]); }
      return v;
    };
    try {
      const [n, d] = expr(); if (i !== s.length) return null;
      const neg = n < 0n, a = (neg ? -n : n) * 100n / d; // rounded down, away from neither side: 2.25/2 gives 1.12
      if (a > MAX_SEN * 10n) return null;
      return Number(neg ? -a : a);
    } catch (e) { return null; }
  }
  function needAmount(text, label = 'The amount', allowZero = false) {
    const v = amountSen(text);
    if (v == null) fail(`${label} must be a number or a simple formula, for example =23+6+16.`);
    if (v < 0) fail(`${label} cannot be negative.`);
    if (v === 0 && !allowZero) fail(`${label} must be above zero.`);
    if (v > Number(MAX_SEN)) fail(`${label} cannot be more than 9,999,999.99.`);
    return v;
  }
  const rmText = sen => { const neg = sen < 0, a = Math.abs(sen); return (neg ? '-' : '') + Math.floor(a / 100) + '.' + pad(a % 100); };
  const rm = sen => 'RM ' + (sen < 0 ? '-' : '') + Math.floor(Math.abs(sen) / 100).toLocaleString('en-MY') + '.' + pad(Math.abs(sen) % 100);

  /* ---- Ids: random, so two phones or two days can never clash, and in the form the main tracker accepts ---- */
  function newId() {
    const b = new Uint8Array(10);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(b); else for (let k = 0; k < b.length; k++) b[k] = Math.floor(Math.random() * 256);
    return 'p' + [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  }

  /* ---- The lists file from the main tracker ---- */
  function readLists(text) {
    let j; try { j = typeof text === 'string' ? JSON.parse(text) : text; } catch (e) { fail('This file could not be read.'); }
    if (!j || j.format !== 'tracker-lists' || !Array.isArray(j.cats) || !Array.isArray(j.accts) || !Array.isArray(j.income_kinds))
      fail('This is not the lists file from the main tracker. On the Mac, open Settings, Phone capture, and download the lists for the phone.');
    const str = x => typeof x === 'string' ? x : '';
    return {
      made: str(j.made), main_bank: str(j.main_bank), main_card: str(j.main_card), salary_account: str(j.salary_account),
      cats: j.cats.filter(c => c && typeof c.name === 'string').map(c => ({ name: c.name, subs: (Array.isArray(c.subs) ? c.subs : []).filter(x => typeof x === 'string') })),
      accts: j.accts.filter(a => a && typeof a.name === 'string').map(a => ({ name: a.name, type: str(a.type) })),
      income_kinds: j.income_kinds.filter(x => typeof x === 'string'),
    };
  }

  /* ---- The saved data: one object, kept whole ---- */
  const empty = () => ({ version: 1, lists: null, entries: [], sends: [], changes: 0, created_at: now() });
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  const findCat = (L, c) => L.cats.find(x => same(x.name, c));
  const hasAcct = (L, a) => L.accts.some(x => same(x.name, a));

  /* Checks a typed entry and returns it tidy. The same rules the main tracker uses, so a file from here is accepted there. */
  function cleanEntry(b, L, today) {
    if (!L) fail('Load the lists from the main tracker first, under Settings.');
    const type = b.type;
    if (!['expense', 'income', 'transfer'].includes(type)) fail('Choose expense, income or transfer.');
    if (!validDate(b.date)) fail('The date must be a valid date.');
    if (b.date > today) fail('The date cannot be in the future.');
    if (b.date < earliest(today)) fail(`The main tracker takes entries dated from ${earliest(today)}, the first day of last month.`);
    const e = { type, date: b.date };
    if (type === 'expense') {
      e.account = cleanText(b.account);
      if (!hasAcct(L, e.account)) fail('Choose a payment method.');
      e.vendor = checkText(b.vendor, 'The vendor', 60);
      e.note = checkText(b.note, 'The note', 200);
      if (Array.isArray(b.parts)) {
        e.amount = needAmount(b.amount, 'The bill total');
        if (b.parts.length < 2) fail('A split bill needs at least two lines.');
        if (b.parts.length > 30) fail('A split bill can have at most 30 lines.');
        e.parts = b.parts.map((p, k) => {
          const n = `Line ${k + 1}`, c = findCat(L, cleanText(p.category));
          if (!c) fail(`${n}: choose a category.`);
          const sub = c.subs.find(x => same(x, cleanText(p.subcategory)));
          if (!sub) fail(`${n}: choose a subcategory.`);
          const amount = needAmount(p.amount, `${n} amount`), reimb = p.reimb ? needAmount(p.reimb, `${n} reimbursable amount`, true) : 0;
          if (reimb > amount) fail(`${n}: the reimbursable amount cannot be more than the line amount.`);
          return { category: c.name, subcategory: sub, amount, reimb, note: checkText(p.note, `${n} note`, 200) };
        });
        const sum = e.parts.reduce((a, p) => a + p.amount, 0);
        if (sum !== e.amount) fail(`The lines add up to ${rm(sum)}, but the bill total is ${rm(e.amount)}. ${sum < e.amount ? rm(e.amount - sum) + ' is not allocated yet.' : rm(sum - e.amount) + ' too much is allocated.'}`);
        return e;
      }
      e.amount = needAmount(b.amount);
      const c = findCat(L, cleanText(b.category));
      if (!c) fail('Choose a category.');
      const sub = c.subs.find(x => same(x, cleanText(b.subcategory)));
      if (!sub) fail(c.subs.length ? 'Choose a subcategory.' : `${c.name} has no subcategory. Add one on the Mac and load the lists again.`);
      e.category = c.name; e.subcategory = sub;
      e.reimb = b.reimb ? needAmount(b.reimb, 'The reimbursable amount', true) : 0;
      if (e.reimb > e.amount) fail('The reimbursable amount cannot be more than the expense amount.');
      return e;
    }
    e.amount = needAmount(b.amount);
    e.note = checkText(b.note, 'The note', 200);
    if (type === 'income') {
      const k = L.income_kinds.find(x => same(x, cleanText(b.kind)));
      if (!k) fail('Choose an income category.');
      e.kind = k; e.account = cleanText(b.account);
      if (!hasAcct(L, e.account)) fail('Choose the account the money went into.');
      return e;
    }
    e.from = cleanText(b.from); e.to = cleanText(b.to);
    if (!hasAcct(L, e.from)) fail('Choose the account the money moves from.');
    if (!hasAcct(L, e.to)) fail('Choose the account the money moves to.');
    if (same(e.from, e.to)) fail('Choose two different accounts.');
    return e;
  }

  /* Problems that stop an unsent entry from going in the file: a name the lists no longer have, or a date the main tracker no longer takes. */
  function problems(e, L, today) {
    if (!L) return ['Load the lists from the main tracker.'];
    const out = [], acct = a => { if (!hasAcct(L, a)) out.push(`The account ${a} is not in the lists any more.`); };
    if (e.date < earliest(today)) out.push(`Dated before ${earliest(today)}, so the main tracker will not take it. Add it on the Mac if it is still allowed there, then delete it here.`);
    const catOk = (c, s) => { const C = findCat(L, c); if (!C || !C.subs.some(x => same(x, s))) out.push(`${c} / ${s} is not in the lists any more. Edit the entry.`); };
    if (e.type === 'expense') { acct(e.account); if (e.parts) e.parts.forEach(p => catOk(p.category, p.subcategory)); else catOk(e.category, e.subcategory); }
    else if (e.type === 'income') { acct(e.account); if (!L.income_kinds.some(x => same(x, e.kind))) out.push(`The income category ${e.kind} is not in the lists any more. Edit the entry.`); }
    else { acct(e.from); acct(e.to); }
    return [...new Set(out)];
  }

  const status = e => e.done_at ? 'done' : e.sent_at ? 'sent' : 'new';
  const byId = (db, id) => db.entries.find(e => e.id === id) || fail('That entry is no longer on this phone.');
  const copy = x => JSON.parse(JSON.stringify(x));

  /* Every change goes through here and returns a new copy of the data. The copy on the phone is replaced only when the change is saved. */
  function write(db0, action, d = {}, today = todayStr(), at = now()) {
    const db = copy(db0), touch = () => { db.changes = (db.changes || 0) + 1; };
    switch (action) {
      case 'lists': db.lists = readLists(d.text); db.lists.loaded_at = at; touch(); break;
      case 'add': {
        const e = cleanEntry(d, db.lists, today);
        db.entries.push(Object.assign({ id: newId() }, e, { created_at: at, updated_at: at, sent_at: null, done_at: null })); touch(); break;
      }
      case 'edit': {
        const old = byId(db, d.id);
        if (status(old) !== 'new') fail('This entry was already sent to the Mac. Correct it there.');
        const e = cleanEntry(d, db.lists, today);
        for (const k of ['category', 'subcategory', 'reimb', 'parts', 'kind', 'account', 'from', 'to', 'vendor']) delete old[k];
        Object.assign(old, e, { updated_at: at }); touch(); break;
      }
      case 'delete': {
        const old = byId(db, d.id);
        if (status(old) === 'sent') fail('This entry was sent to the Mac. If the Mac refused it, choose Send again later or move it back to Not sent first.');
        db.entries = db.entries.filter(e => e.id !== d.id); touch(); break;
      }
      case 'sent': {
        const ids = new Set(d.ids || []);
        db.entries.forEach(e => { if (ids.has(e.id) && !e.done_at) { e.sent_at = at; e.sent_file = d.file || ''; } });
        db.sends = [{ at, file: d.file || '', count: ids.size }, ...(db.sends || [])].slice(0, 20); touch(); break;
      }
      case 'unsend': {
        const e = byId(db, d.id);
        if (status(e) !== 'sent') fail('Only an entry that was sent and not confirmed can be moved back.');
        e.sent_at = null; e.sent_file = ''; touch(); break;
      }
      case 'confirm': { // the confirmation file from the main tracker, after an import
        let j; try { j = typeof d.text === 'string' ? JSON.parse(d.text) : d.text; } catch (e) { fail('This file could not be read.'); }
        if (!j || j.format !== 'tracker-confirm' || !Array.isArray(j.ids)) fail('This is not a confirmation file from the main tracker.');
        const ids = new Set(j.ids.map(String)); let n = 0;
        db.entries.forEach(e => { if (ids.has(e.id) && !e.done_at) { e.done_at = at; if (!e.sent_at) e.sent_at = at; n++; } });
        db.last_confirm = { at, count: n, known: db.entries.filter(e => ids.has(e.id)).length, in_file: ids.size }; touch(); break;
      }
      case 'clear_done': {
        const before = d.before || '9999-12-31', n = db.entries.length;
        db.entries = db.entries.filter(e => !(e.done_at && e.date < before));
        if (db.entries.length !== n) touch(); break;
      }
      default: fail('Unknown change.');
    }
    return db;
  }

  /* The file for the main tracker, in the shape its phone import reads. Amounts go as text with two decimals. */
  function sendFile(db, today = todayStr(), at = now(), all = false) {
    const pick = db.entries.filter(e => all ? status(e) === 'sent' : status(e) === 'new');
    const held = [], go = [];
    for (const e of pick) { const p = problems(e, db.lists, today); (p.length ? held : go).push(e); }
    go.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.created_at < b.created_at ? -1 : 1);
    const label = e => `${e.date} ${e.type === 'expense' ? (e.parts ? 'Bill' : e.subcategory) : e.type === 'income' ? e.kind : 'Transfer'}`.slice(0, 30);
    const entries = go.map(e => {
      const o = { id: e.id, label: label(e), type: e.type, date: e.date, amount: rmText(e.amount) };
      if (e.type === 'expense') {
        Object.assign(o, { account: e.account, vendor: e.vendor || '', note: e.note || '' });
        if (e.parts) o.parts = e.parts.map(p => ({ category: p.category, subcategory: p.subcategory, amount: rmText(p.amount), reimb: p.reimb ? rmText(p.reimb) : '', note: p.note || '' }));
        else Object.assign(o, { category: e.category, subcategory: e.subcategory, reimb: e.reimb ? rmText(e.reimb) : '' });
      } else if (e.type === 'income') Object.assign(o, { kind: e.kind, account: e.account, note: e.note || '' });
      else Object.assign(o, { from: e.from, to: e.to, note: e.note || '' });
      return o;
    });
    const stamp = at.replace(/[-:]/g, '').replace('T', '-').slice(0, 13);
    return { name: `phone-entries-${stamp}.json`, ids: go.map(e => e.id), held: held.map(e => e.id),
      text: JSON.stringify({ format: 'tracker-entries', version: 2, made: at, count: entries.length, entries }, null, 1) };
  }

  /* Totals of what was entered on this phone, for a quick look. The Mac holds the real balances. */
  function totals(db, today) {
    const month = today.slice(0, 7), live = db.entries.filter(e => e.type === 'expense');
    const sum = f => live.filter(f).reduce((a, e) => a + e.amount, 0);
    const byCat = {};
    for (const e of live.filter(e => e.date.startsWith(month))) for (const p of (e.parts || [e])) byCat[p.category] = (byCat[p.category] || 0) + p.amount;
    const unsent = db.entries.filter(e => status(e) === 'new');
    return { today: sum(e => e.date === today), month: sum(e => e.date.startsWith(month)), by_cat: Object.entries(byCat).sort((a, b) => b[1] - a[1]),
      unsent: unsent.length, unsent_sum: unsent.filter(e => e.type === 'expense').reduce((a, e) => a + e.amount, 0),
      sent: db.entries.filter(e => status(e) === 'sent').length, done: db.entries.filter(e => status(e) === 'done').length };
  }

  /* ---- Backups: one file holding everything on the phone, with a check number so a damaged file is caught ---- */
  const CRC = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t.push(c >>> 0); } return t; })();
  function crc32(s) { const b = new TextEncoder().encode(s); let c = 0xFFFFFFFF; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return ((c ^ 0xFFFFFFFF) >>> 0).toString(16).padStart(8, '0'); }
  function makeBackup(db, at = now()) {
    const data = JSON.stringify(db);
    return JSON.stringify({ format: 'daily-phone-backup', version: 1, saved_at: at, entries: db.entries.length, check: crc32(data), data });
  }
  function readBackup(text) {
    let j; try { j = JSON.parse(text); } catch (e) { fail('This file could not be read.'); }
    if (!j || j.format !== 'daily-phone-backup' || typeof j.data !== 'string') fail('This is not a backup of the daily expenses phone page.');
    if (crc32(j.data) !== j.check) fail('This backup is damaged. Its check number does not match, so it was not loaded.');
    const db = JSON.parse(j.data);
    if (!db || !Array.isArray(db.entries)) fail('This backup is damaged.');
    return { db, saved_at: j.saved_at, entries: db.entries.length };
  }

  return { InputError, todayStr, now, earliest, validDate, cleanText, checkText, amountSen, needAmount, rm, rmText, newId, readLists, empty,
    cleanEntry, problems, status, write, sendFile, totals, makeBackup, readBackup, crc32 };
});

/* Daily expenses phone page: the screens and this phone's storage.
   Everything stays in this browser's own storage on this phone. The page's security policy blocks every connection
   except loading its own files, so nothing can be sent anywhere. Files leave only when you share them yourself. */
const C = DailyCore, VERSION_TEXT = '1.0';
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rm = C.rm;
let DB = null, META = {}, IDB = null;

/* ---------- Storage ---------- */
function idb() {
  return IDB || (IDB = new Promise((res, rej) => {
    const r = indexedDB.open('daily-expenses-phone', 1); // its own store, apart from the trip tracker's
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
}
async function kvGet(k) {
  const d = await idb();
  return new Promise((res, rej) => { const q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
}
async function kvSet(pairs) { // all keys are saved together, or none
  const d = await idb();
  return new Promise((res, rej) => {
    const t = d.transaction('kv', 'readwrite'), s = t.objectStore('kv');
    for (const [k, v] of pairs) v === undefined ? s.delete(k) : s.put(v, k);
    t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('Saving was stopped.'));
  });
}
let asked = false;
async function keepStorage() {
  if (asked) return; asked = true;
  try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) { /* not offered here */ }
}
async function boot() {
  DB = (await kvGet('data')) || C.empty();
  META = (await kvGet('meta')) || {};
}
/* Makes a change and saves it. Returns true when saved. */
async function change(action, d) {
  try {
    const nd = C.write(DB, action, d, C.todayStr(), C.now());
    META.last_change_at = C.now();
    await kvSet([['data', nd], ['meta', META]]);
    DB = nd; keepStorage();
    return true;
  } catch (e) {
    alert(e instanceof C.InputError ? e.message : 'Something went wrong, and nothing was saved. ' + (e && e.message ? e.message : ''));
    return false;
  }
}

/* ---------- Files ---------- */
async function deliver(name, text) {
  const file = new File([text], name, { type: 'application/json' });
  if (matchMedia('(pointer:coarse)').matches && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; }
    catch (e) { if (e && e.name === 'AbortError') return false; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  return true;
}
function pickFile(handler) {
  let i = document.getElementById('picker');
  if (!i) { i = document.createElement('input'); Object.assign(i, { type: 'file', id: 'picker', hidden: true }); document.body.appendChild(i); }
  i.value = '';
  i.onchange = async () => { const f = i.files && i.files[0]; if (f) { if (f.size > 5e6) { alert('That file is too large.'); return; } await handler(await f.text(), f.name); } };
  i.click();
}

/* ---------- Backups: one file per day, each holding everything on the phone ---------- */
async function backupNow() {
  if (!(await deliver(`daily-phone-${C.todayStr()}.json`, C.makeBackup(DB, C.now())))) return;
  Object.assign(META, { last_backup_date: C.todayStr(), last_backup_at: C.now(), backed_changes: DB.changes || 0 });
  await kvSet([['meta', META]]);
  draw();
}
function loadBackup() {
  pickFile(async text => {
    let r;
    try { r = C.readBackup(text); } catch (e) { alert(e instanceof C.InputError ? e.message : 'This file could not be read.'); return; }
    let msg = `Load the backup saved ${String(r.saved_at).replace('T', ' ')}, with ${r.entries} entries? It replaces everything on this phone.`;
    const lost = (DB.changes || 0) - (r.db.changes || 0);
    if (lost > 0) msg += `\n\nThis phone has ${lost} more changes than the backup, and they will be lost.`;
    if (!confirm(msg)) return;
    const t = C.now(), saved = String(r.saved_at || '');
    META = { last_change_at: t, last_backup_at: saved, last_backup_date: saved.slice(0, 10), backed_changes: r.db.changes || 0 };
    await kvSet([['data', r.db], ['meta', META]]);
    DB = r.db; keepStorage(); resetForm(); draw();
  });
}
function backupMark() {
  const n = Math.max((DB.changes || 0) - (META.backed_changes || 0), 0);
  return n ? `<button class="x" style="text-decoration:none;text-align:left" onclick="backupNow()"><span class="mut">Backup</span><br><b class="warn">${n} ${n === 1 ? 'change' : 'changes'} not backed up</b></button>`
    : '<span><span class="mut">Backup</span><br><b>Up to date</b></span>';
}
function backupBar() {
  const today = C.todayStr(), unsaved = (DB.changes || 0) > (META.backed_changes || 0);
  if (!unsaved || (META.last_backup_date || '') >= today || META.dismissed === today) return '';
  return `<div class="box warnbox"><b>Back up your entries?</b> <span class="mut">${META.last_backup_date ? 'Changes since your backup on ' + META.last_backup_date : 'Nothing has been backed up yet, and your entries'} are only on this phone.</span>
    <div class="row" style="margin:8px 0 0"><button class="go" onclick="backupNow()">Back up</button><button class="x" onclick="laterToday()">Later today</button></div></div>`;
}
async function laterToday() { META.dismissed = C.todayStr(); await kvSet([['meta', META]]); draw(); }

/* ---------- The form ---------- */
let F = null, editing = null, curTab = 'add';
const L = () => DB.lists;
function blankForm(keep = {}) {
  const l = L() || {}, cat = (l.cats || [])[0];
  return { type: keep.type || 'expense', date: keep.date || C.todayStr(), amount: '', category: keep.category || (cat ? cat.name : ''), subcategory: '',
    account: l.main_card || ((l.accts || [])[0] || {}).name || '', vendor: '', note: '', rc: false, reimb: '', split: false, parts: [],
    kind: (l.income_kinds || [])[0] || '', iacct: '', from: l.main_bank || '', to: l.main_card || '' };
}
function resetForm(keep) { editing = null; F = blankForm(keep); }
function incomeAccount(kind) { const l = L(); return (kind === 'Salary' && l.salary_account) || l.main_bank || (l.accts[0] || {}).name || ''; }
const subsOf = c => ((L().cats.find(x => x.name === c) || {}).subs || []);
function newPart() { const p = F.parts[F.parts.length - 1], c = p ? p.category : F.category || (L().cats[0] || {}).name; return { category: c, subcategory: subsOf(c)[0] || '', amount: '', note: '', rc: false, reimb: '' }; }

function sel(id, opts, val, attrs = '') {
  return `<select id="${id}" ${attrs}>${opts.map(o => `<option value="${esc(o)}"${o === val ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
}
function chips(list, val, fn) { return list.map(x => `<button class="chip sm${x === val ? ' on' : ''}" onclick='${fn}(${esc(JSON.stringify(x))})'>${esc(x)}</button>`).join(''); }
function shown(text) { const v = C.amountSen(text); return text && String(text).trim() ? (v == null ? '<span class="bad">Not a number or formula</span>' : v < 0 ? '<span class="bad">Below zero</span>' : '= ' + rm(v)) : ''; }
function formHtml() {
  const l = L();
  if (!l) return `<div class="box warnbox"><b>Load the lists from your main tracker first.</b><p class="mut" style="margin:6px 0 0">On the Mac, open Settings, then Phone capture, and download the lists for the phone. Send the file here by AirDrop, then go to Settings on this page and load it.</p><div class="row" style="margin-top:8px"><button class="go" onclick="loadLists()">Load the lists</button></div></div>`;
  const accts = l.accts.map(a => a.name), today = C.todayStr(), min = C.earliest(today);
  let h = `<div class="chips">${['expense', 'income', 'transfer'].map(t => `<button class="chip${F.type === t ? ' on' : ''}" onclick="setType('${t}')">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}</div>
  <div class="row"><input type="date" id="f_date" value="${F.date}" min="${min}" max="${today}" aria-label="Date" onchange="F.date=this.value">
  <button class="chip sm" onclick="setDate(0)">Today</button><button class="chip sm" onclick="setDate(1)">Yesterday</button></div>
  <div class="row"><input id="f_amt" inputmode="decimal" autocomplete="off" placeholder="${F.split ? 'Bill total (RM)' : 'Amount (RM)'}" value="${esc(F.amount)}" style="flex:1 1 150px;font-size:20px" aria-label="Amount" oninput="F.amount=this.value;$('#f_amtv').innerHTML=shown(this.value);if(F.split)remain()">
  <span class="ops">${['+', '-', '*', '/'].map(o => `<button class="chip sm" onclick="op('#f_amt','${o}')" aria-label="${o}">${{ '+': '+', '-': '&minus;', '*': '&times;', '/': '&divide;' }[o]}</button>`).join('')}</span></div>
  <div class="mut" id="f_amtv" style="font-size:14px;min-height:20px">${shown(F.amount)}</div>`;
  if (F.type === 'expense') {
    if (!F.split) {
      const subs = subsOf(F.category);
      if (!subs.includes(F.subcategory)) F.subcategory = subs[0] || '';
      h += `<div class="lab">Category</div><div class="chips">${chips(l.cats.map(c => c.name), F.category, 'setCat')}</div>
      <div class="lab">Subcategory</div><div class="chips">${subs.length ? chips(subs, F.subcategory, 'setSub') : '<span class="bad" style="font-size:14px">This category has no subcategory. Add one on the Mac and load the lists again.</span>'}</div>`;
    } else {
      h += `<div class="lab">Bill lines</div><div id="parts">${F.parts.map((p, i) => partHtml(p, i)).join('')}</div>
      <div class="row"><button class="chip sm" onclick="addPart()">Add a line</button></div><div id="rem" class="mut" style="font-size:14px"></div>`;
    }
    h += `<div class="lab">Payment method</div><div class="row">${sel('f_acct', accts, F.account, 'onchange="F.account=this.value" aria-label="Payment method"')}</div>
    <div class="row"><input id="f_vendor" list="vendors" placeholder="Vendor (optional)" value="${esc(F.vendor)}" style="flex:1 1 200px" oninput="F.vendor=this.value" aria-label="Vendor"></div>
    <datalist id="vendors">${vendors().map(v => `<option value="${esc(v)}">`).join('')}</datalist>
    <div class="row"><input id="f_note" placeholder="Note (optional)" value="${esc(F.note)}" style="flex:1 1 200px" oninput="F.note=this.value" aria-label="Note"></div>`;
    if (!F.split) h += `<div class="row"><label class="mut" style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox" id="f_rc"${F.rc ? ' checked' : ''} onchange="F.rc=this.checked;if(!F.rc)F.reimb='';draw()">Reimbursable</label>${F.rc ? `<input id="f_reimb" inputmode="decimal" placeholder="Reimbursable RM" value="${esc(F.reimb)}" style="width:150px" oninput="F.reimb=this.value" aria-label="Reimbursable amount">` : ''}</div>`;
    h += `<div class="row"><button class="x" onclick="splitMode(${!F.split})">${F.split ? 'Back to a single expense' : 'Split this bill across subcategories'}</button></div>`;
  } else if (F.type === 'income') {
    if (!F.iacct) F.iacct = incomeAccount(F.kind);
    h += `<div class="lab">Income category</div><div class="chips">${chips(l.income_kinds, F.kind, 'setKind')}</div>
    <div class="lab">Into account</div><div class="row">${sel('f_iacct', accts, F.iacct, 'onchange="F.iacct=this.value" aria-label="Into account"')}</div>
    <div class="row"><input id="f_note" placeholder="Note (optional)" value="${esc(F.note)}" style="flex:1 1 200px" oninput="F.note=this.value" aria-label="Note"></div>`;
  } else {
    h += `<div class="row"><label class="mut" for="f_from">From</label>${sel('f_from', accts, F.from, 'onchange="F.from=this.value"')}<label class="mut" for="f_to">To</label>${sel('f_to', accts, F.to, 'onchange="F.to=this.value"')}</div>
    <div class="row"><input id="f_note" placeholder="Note (optional)" value="${esc(F.note)}" style="flex:1 1 200px" oninput="F.note=this.value" aria-label="Note"></div>`;
  }
  h += `<div class="row" style="margin-top:12px"><button class="go" id="save" onclick="save()">${editing ? 'Save correction' : F.split ? 'Save bill' : 'Save'}</button>${editing ? '<button class="chip" onclick="resetForm(F);draw()">Cancel</button>' : ''}</div>
  <div id="saved" class="mut" style="font-size:14px;min-height:20px"></div>`;
  return h;
}
function partHtml(p, i) {
  const l = L(), subs = subsOf(p.category);
  if (!subs.includes(p.subcategory)) p.subcategory = subs[0] || '';
  return `<div class="ln"><div class="row">${sel('p_cat' + i, l.cats.map(c => c.name), p.category, `onchange="F.parts[${i}].category=this.value;F.parts[${i}].subcategory='';draw()" aria-label="Line ${i + 1} category"`)}
    ${sel('p_sub' + i, subs, p.subcategory, `onchange="F.parts[${i}].subcategory=this.value" aria-label="Line ${i + 1} subcategory"`)}</div>
    <div class="row"><input id="p_amt${i}" inputmode="decimal" placeholder="Amount" value="${esc(p.amount)}" style="width:130px" aria-label="Line ${i + 1} amount" oninput="F.parts[${i}].amount=this.value;remain()">
    <button class="x" onclick="useBal(${i})">use balance</button><button class="x" onclick="F.parts.splice(${i},1);draw()">remove</button></div>
    <div class="row"><input placeholder="Note (optional)" value="${esc(p.note)}" style="flex:1 1 140px" aria-label="Line ${i + 1} note" oninput="F.parts[${i}].note=this.value">
    <label class="mut" style="display:inline-flex;gap:6px;align-items:center"><input type="checkbox"${p.rc ? ' checked' : ''} onchange="F.parts[${i}].rc=this.checked;if(!this.checked)F.parts[${i}].reimb='';draw()">Reimbursable</label>${p.rc ? `<input inputmode="decimal" placeholder="RM" value="${esc(p.reimb)}" style="width:110px" aria-label="Line ${i + 1} reimbursable amount" oninput="F.parts[${i}].reimb=this.value">` : ''}</div></div>`;
}
function remain() {
  const el = $('#rem'); if (!el) return;
  const t = C.amountSen(F.amount), s = F.parts.reduce((a, p) => a + (C.amountSen(p.amount) || 0), 0);
  el.innerHTML = t == null || t <= 0 ? 'Enter the bill total above first.' : t - s === 0 ? 'Fully allocated.' : t > s ? 'Balance remaining: ' + rm(t - s) : '<span class="bad">Allocated ' + rm(s - t) + ' more than the total.</span>';
}
function useBal(i) {
  const t = C.amountSen(F.amount), o = F.parts.reduce((a, p, j) => j === i ? a : a + (C.amountSen(p.amount) || 0), 0);
  if (t == null || t <= 0) { alert('Enter the bill total first.'); return; }
  if (t - o <= 0) { alert('Nothing is left to allocate.'); return; }
  F.parts[i].amount = C.rmText(t - o); draw();
}
function addPart() { F.parts.push(newPart()); draw(); }
function splitMode(on) {
  F.split = on;
  if (on && !F.parts.length) { F.parts = [newPart(), newPart()]; F.parts[0].category = F.category; F.parts[0].subcategory = F.subcategory; }
  draw();
}
function op(sel, o) { const el = $(sel); let v = el.value.trim(); if (!v.startsWith('=')) v = '=' + v; el.value = v + o; el.dispatchEvent(new Event('input')); el.focus(); }
function setType(t) { F.type = t; if (t === 'income') F.iacct = incomeAccount(F.kind); draw(); }
function setDate(back) { const d = new Date(); d.setDate(d.getDate() - back); F.date = C.todayStr(d); draw(); }
function setCat(c) { F.category = c; F.subcategory = ''; draw(); }
function setSub(s) { F.subcategory = s; draw(); }
function setKind(k) { F.kind = k; F.iacct = incomeAccount(k); draw(); }
function vendors() {
  const seen = new Map();
  for (const e of DB.entries.slice().reverse()) if (e.vendor && !seen.has(e.vendor.toLowerCase())) seen.set(e.vendor.toLowerCase(), e.vendor);
  return [...seen.values()].slice(0, 60);
}
function body() {
  const b = { type: F.type, date: F.date, amount: F.amount, note: F.note };
  if (F.type === 'expense') {
    Object.assign(b, { account: F.account, vendor: F.vendor });
    if (F.split) b.parts = F.parts.map(p => ({ category: p.category, subcategory: p.subcategory, amount: p.amount, note: p.note, reimb: p.rc ? p.reimb : '' }));
    else Object.assign(b, { category: F.category, subcategory: F.subcategory, reimb: F.rc ? F.reimb : '' });
  } else if (F.type === 'income') Object.assign(b, { kind: F.kind, account: F.iacct });
  else Object.assign(b, { from: F.from, to: F.to });
  return b;
}
async function save() {
  const b = body(), wasEdit = !!editing;
  if (editing) b.id = editing;
  if (!(await change(editing ? 'edit' : 'add', b))) return;
  const keep = { type: F.type, date: F.date, category: F.category };
  resetForm(keep);
  if (wasEdit) { curTab = 'list'; }
  draw();
  const s = $('#saved'); if (s) s.textContent = `Saved ${C.rm(C.amountSen(b.amount) || 0)}. It goes to the Mac with your next send.`;
}
function editEntry(id) {
  const e = DB.entries.find(x => x.id === id); if (!e) return;
  resetForm();
  editing = id;
  Object.assign(F, { type: e.type, date: e.date, amount: C.rmText(e.amount), note: e.note || '' });
  if (e.type === 'expense') {
    Object.assign(F, { account: e.account, vendor: e.vendor || '' });
    if (e.parts) Object.assign(F, { split: true, parts: e.parts.map(p => ({ category: p.category, subcategory: p.subcategory, amount: C.rmText(p.amount), note: p.note || '', rc: !!p.reimb, reimb: p.reimb ? C.rmText(p.reimb) : '' })) });
    else Object.assign(F, { category: e.category, subcategory: e.subcategory, rc: !!e.reimb, reimb: e.reimb ? C.rmText(e.reimb) : '' });
  } else if (e.type === 'income') Object.assign(F, { kind: e.kind, iacct: e.account });
  else Object.assign(F, { from: e.from, to: e.to });
  curTab = 'add'; draw(); scrollTo(0, 0);
}
async function delEntry(id) { if (confirm('Delete this entry from the phone?') && await change('delete', { id })) { if (editing === id) resetForm(); draw(); } }
async function unsend(id) { if (confirm('Move this entry back to Not sent? Do this only if the Mac refused it or the file never arrived. It goes again with your next send.') && await change('unsend', { id })) draw(); }

/* ---------- Lists of entries ---------- */
function describe(e) {
  if (e.type === 'expense') return `${e.parts ? 'Bill: ' + e.parts.map(p => esc(p.subcategory) + ' ' + rm(p.amount)).join(', ') : esc(e.category) + ' / ' + esc(e.subcategory)}<br><small>${e.date} &middot; ${esc(e.account)}${e.vendor ? ' &middot; ' + esc(e.vendor) : ''}${e.note ? ' &middot; ' + esc(e.note) : ''}${e.reimb ? ' &middot; reimbursable ' + rm(e.reimb) : ''}</small>`;
  if (e.type === 'income') return `Income: ${esc(e.kind)}<br><small>${e.date} &middot; into ${esc(e.account)}${e.note ? ' &middot; ' + esc(e.note) : ''}</small>`;
  return `Transfer<br><small>${e.date} &middot; ${esc(e.from)} to ${esc(e.to)}${e.note ? ' &middot; ' + esc(e.note) : ''}</small>`;
}
function itemHtml(e) {
  const st = C.status(e), today = C.todayStr(), p = st === 'new' ? C.problems(e, L(), today) : [];
  const btn = st === 'new' ? `<br><button class="x" onclick="editEntry('${e.id}')">edit</button><button class="x" onclick="delEntry('${e.id}')">delete</button>`
    : st === 'sent' ? `<br><button class="x" onclick="unsend('${e.id}')">move back</button>` : '';
  return `<div class="item${st === 'done' ? ' rev' : ''}"><div>${describe(e)}${p.map(x => `<br><small class="bad">${esc(x)}</small>`).join('')}${st === 'sent' ? `<br><small class="mut">Sent ${esc(String(e.sent_at).replace('T', ' ').slice(0, 16))}</small>` : ''}</div>
    <div>${e.type === 'expense' ? '' : '<small class="mut">' + e.type + '</small><br>'}${rm(e.amount)}${btn}</div></div>`;
}
function listHtml() {
  const by = s => DB.entries.filter(e => C.status(e) === s).sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : a.created_at < b.created_at ? 1 : -1);
  const n = by('new'), s = by('sent'), d = by('done'), min = C.earliest(C.todayStr()), dOld = d.filter(e => e.date < min).length;
  return `<h2>Not sent (${n.length})</h2>${n.map(itemHtml).join('') || '<p class="mut">Nothing waiting to be sent.</p>'}
  <h2>Sent, waiting for the Mac (${s.length})</h2><p class="mut" style="font-size:14px;margin:0 0 6px">Locked here. To fix one, correct it on the Mac. Load the confirmation from the Mac to move them to Imported.</p>${s.map(itemHtml).join('') || '<p class="mut">None.</p>'}
  <h2>Imported (${d.length})</h2>${d.filter(e => e.date >= min).map(itemHtml).join('') || '<p class="mut">None this month or last month.</p>'}
  ${dOld ? `<div class="row" style="margin-top:8px"><span class="mut" style="font-size:14px">${dOld} imported entries are dated before ${min}.</span><button class="chip sm" onclick="clearDone()">Remove them from the phone</button></div>` : ''}`;
}
async function clearDone() {
  const min = C.earliest(C.todayStr());
  if (confirm(`Remove imported entries dated before ${min} from this phone? They are already in the main tracker.`) && await change('clear_done', { before: min })) draw();
}

/* ---------- Send to the Mac ---------- */
function sendHtml() {
  const today = C.todayStr(), f = C.sendFile(DB, today, C.now()), t = C.totals(DB, today), waiting = DB.entries.filter(e => C.status(e) === 'sent').length;
  const sum = DB.entries.filter(e => f.ids.includes(e.id) && e.type === 'expense').reduce((a, e) => a + e.amount, 0);
  return `<p class="mut" style="font-size:14px;margin:0 0 10px">Send makes one file of the entries not sent yet. Choose AirDrop to your Mac, then import it in the main tracker under Settings, Phone capture. Each entry has its own id, so the Mac never adds one twice.</p>
  <div class="cl"><span>Ready to send</span><span>${f.ids.length} ${f.ids.length === 1 ? 'entry' : 'entries'}${sum ? ', expenses ' + rm(sum) : ''}</span></div>
  ${f.held.length ? `<p class="bad" style="font-size:14px">${f.held.length} ${f.held.length === 1 ? 'entry needs' : 'entries need'} fixing first and will stay here. See Entries.</p>` : ''}
  <div class="row" style="margin-top:10px"><button class="go" onclick="sendNow(false)"${f.ids.length ? '' : ' disabled'}>Send to Mac</button></div>
  <h2>After the import</h2>
  <p class="mut" style="font-size:14px;margin:0 0 8px">The Mac offers a confirmation file after the import. AirDrop it back and load it here, so the entries move to Imported. Entries the Mac refused stay as sent, and you can move them back to fix them.</p>
  <div class="row"><button class="chip" onclick="loadConfirm()">Load the confirmation</button>${waiting ? `<button class="chip" onclick="sendNow(true)">Send the ${waiting} waiting entries again</button>` : ''}</div>
  ${DB.last_confirm ? `<p class="mut" style="font-size:14px">Last confirmation ${esc(DB.last_confirm.at.replace('T', ' ').slice(0, 16))}: ${DB.last_confirm.count} moved to Imported.</p>` : ''}
  ${(DB.sends || []).length ? `<details><summary>Files sent</summary>${DB.sends.map(s => `<div class="cl"><span><small>${esc(s.file)}</small></span><span>${s.count}</span></div>`).join('')}</details>` : ''}
  <h2>This month on this phone</h2><p class="mut" style="font-size:14px;margin:0 0 6px">Only what was entered here. The Mac holds the full record and balances.</p>
  <div class="cl"><span>Today</span><span>${rm(t.today)}</span></div><div class="cl"><span><b>This month</b></span><span><b>${rm(t.month)}</b></span></div>
  ${t.by_cat.map(([c, v]) => `<div class="cl"><span class="mut">${esc(c)}</span><span>${rm(v)}</span></div>`).join('')}`;
}
async function sendNow(again) {
  const f = C.sendFile(DB, C.todayStr(), C.now(), again);
  if (!f.ids.length) { alert('Nothing to send.'); return; }
  if (!(await deliver(f.name, f.text))) return;
  if (await change('sent', { ids: f.ids, file: f.name })) draw();
}
function loadConfirm() {
  pickFile(async text => { if (await change('confirm', { text })) { const c = DB.last_confirm; alert(`${c.count} ${c.count === 1 ? 'entry' : 'entries'} moved to Imported.${c.in_file > c.known ? ' ' + (c.in_file - c.known) + ' ids in the file are not on this phone.' : ''}`); draw(); } });
}

/* ---------- Settings ---------- */
function loadLists() {
  pickFile(async text => {
    if (!(await change('lists', { text }))) return;
    const l = L(); resetForm(); alert(`Lists loaded: ${l.cats.length} categories, ${l.accts.length} payment methods, ${l.income_kinds.length} income categories.`); draw();
  });
}
async function wipe() {
  const typed = prompt('This removes every entry and the lists from this phone. Backup files are not touched. Make sure you have a backup.\n\nType DELETE to go ahead.');
  if (typed == null) return;
  if (typed.trim() !== 'DELETE') { alert('Nothing was removed.'); return; }
  DB = C.empty(); META = {};
  await kvSet([['data', DB], ['meta', META]]);
  resetForm(); draw();
}
function setHtml() {
  const l = L();
  return `<h2>Lists from the main tracker</h2>
  ${l ? `<p class="mut" style="font-size:14px;margin:0 0 8px">Made on the Mac ${esc(String(l.made).replace('T', ' ').slice(0, 16))}. ${l.cats.length} categories, ${l.accts.length} payment methods, ${l.income_kinds.length} income categories. Main card ${esc(l.main_card || 'not set')}, main bank ${esc(l.main_bank || 'not set')}.</p>` : '<p class="mut">Not loaded yet.</p>'}
  <p class="mut" style="font-size:14px;margin:0 0 8px">Load them again after you add or rename a category, income category or payment method on the Mac.</p>
  <div class="row"><button class="chip" onclick="loadLists()">Load the lists</button></div>
  <h2>Backup</h2><p class="mut" style="font-size:14px;margin:0 0 8px">${META.last_backup_at ? 'Last backup ' + esc(META.last_backup_at.replace('T', ' ')) + '. ' : 'No backup yet. '}Each backup holds everything on this phone, one file per day. A second backup on the same day uses the same name.</p>
  <div class="row"><button class="chip" onclick="backupNow()">Back up now</button><button class="chip" onclick="loadBackup()">Load a backup</button></div>
  <h2>This phone</h2><p class="mut" style="font-size:14px">Entries are kept only in this browser on this phone. Nothing is sent anywhere unless you share a file. Version ${VERSION_TEXT}.</p>
  <div class="row"><button class="x" onclick="wipe()">Remove everything from this phone</button></div>`;
}

/* ---------- Drawing ---------- */
function tab(t) { curTab = t; draw(); scrollTo(0, 0); }
function draw() {
  if (!F) resetForm();
  const t = C.totals(DB, C.todayStr());
  $('#bal').innerHTML = `<span><span class="mut">Not sent</span><br><b${t.unsent ? ' class="warn"' : ''}>${t.unsent}${t.unsent_sum ? ' &middot; ' + rm(t.unsent_sum) : ''}</b></span><span><span class="mut">Today</span><br><b>${rm(t.today)}</b></span><span><span class="mut">This month</span><br><b>${rm(t.month)}</b></span>` + backupMark();
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('on', b.dataset.t === curTab));
  $('#tab-list').textContent = 'Entries' + (t.unsent ? ` (${t.unsent})` : '');
  $('#bkbar').innerHTML = backupBar();
  $('#view').innerHTML = curTab === 'add' ? (editing ? '<p class="warn" style="margin:0 0 8px">Correcting an entry that has not been sent.</p>' : '') + formHtml()
    : curTab === 'list' ? listHtml() : curTab === 'send' ? sendHtml() : setHtml();
  if (curTab === 'add' && F.split) remain();
}
boot().then(draw).catch(e => { document.body.innerHTML = '<main><h2>This browser could not open its storage</h2><p>' + esc(e && e.message) + '</p><p>In Safari, private browsing blocks storage. Open the page in a normal window.</p></main>'; });
if ('serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname)))
  navigator.serviceWorker.register('sw.js').catch(() => {});

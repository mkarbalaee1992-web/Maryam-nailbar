/* Salono admin panel: Google-Calendar-like view of the appointments. Loaded only when the owner opens the panel. */
(function () {
  'use strict';
  const MON = ['ژانویه','فوریه','مارس','آوریل','مه','ژوئن','ژوئیه','اوت','سپتامبر','اکتبر','نوامبر','دسامبر'];
  const DAY = ['دوشنبه','سه‌شنبه','چهارشنبه','پنجشنبه','جمعه','شنبه','یکشنبه']; // Monday first
  const TX = {
    title: 'پنل مدیریت سالن', login: 'ورود مدیر', email: 'ایمیل', pass: 'رمز عبور', enter: 'ورود', exit: 'خروج از پنل', logout: 'قطع ورود',
    today: 'امروز', day: 'روز', week: 'هفته', month: 'ماه', add: '+ نوبت جدید', refresh: 'به‌روزرسانی', name: 'نام مشتری', date: 'تاریخ',
    start: 'ساعت شروع', services: 'خدمات (اختیاری)', mins: 'مدت (دقیقه)', price: 'مبلغ (لیر)', save: 'ذخیره', cancel: 'انصراف', del: 'حذف نوبت',
    bad: 'ایمیل یا رمز عبور اشتباه است.', noadmin: 'این حساب دسترسی مدیر ندارد.', net: 'ارتباط با سرور برقرار نشد.', needname: 'نام مشتری را بنویسید.',
    clash: 'این ساعت با نوبت دیگری همپوشانی دارد. با این حال ثبت شود؟', sure: 'این نوبت حذف شود؟', yes: 'بله، حذف شود', no: 'نه',
    mine: 'ثبت‌شده توسط شما', app: 'از نرم‌افزار یا سایت', fresh: 'جدید از سایت (هنوز در نرم‌افزار نیست)', more: 'مورد دیگر',
    onlydel: 'این نوبت تازه از سایت رسیده و هنوز وارد نرم‌افزار نشده است. تا آن موقع فقط می‌توانید آن را حذف کنید.',
    lockedname: 'نام را فقط از نرم‌افزار می‌شود تغییر داد.', updated: 'آخرین به‌روزرسانی', err: 'خطا', saving: 'در حال ذخیره…', empty: 'نوبتی نیست',
    badtime: 'ساعت یا مدت درست نیست.', baddate: 'تاریخ درست نیست.',
  };
  const START_H = 8, END_H = 21, HH = 56;
  let C, tok = null, rtok = null, exp = 0, root = null, timer = null;
  const st = { view: 'week', date: null, events: [], names: [], services: [] };

  /* ---------- tiny helpers ---------- */
  const pad = n => String(n).padStart(2, '0');
  const hm = m => pad(Math.floor(m / 60)) + ':' + pad(m % 60);
  const fmt = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const monday = d => addDays(d, -((d.getDay() + 6) % 7));
  const todayStr = () => { const n = C.ist(); return n.y + '-' + pad(n.m) + '-' + pad(n.d); };
  const el = (tag, p = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const k in p) { if (k === 'class') e.className = p[k]; else if (k === 'text') e.textContent = p[k]; else if (k.startsWith('on')) e.addEventListener(k.slice(2), p[k]); else e.setAttribute(k, p[k]); }
    kids.flat().forEach(c => c != null && e.append(c.nodeType ? c : document.createTextNode(c)));
    return e;
  };
  const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

  /* ---------- server access (login + rows; only the owner's account can read or write) ---------- */
  async function authReq(grant, body) {
    let r;
    try { r = await fetch(C.url + '/auth/v1/token?grant_type=' + grant, { method: 'POST', headers: { apikey: C.key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
    catch (e) { throw Object.assign(new Error(TX.net), { net: true }); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(TX.bad), { status: r.status });
    return j;
  }
  function setSession(j) { tok = j.access_token; rtok = j.refresh_token; exp = Date.now() + Math.max(60, (j.expires_in || 3600) - 60) * 1000; try { localStorage.setItem('salono_admin_rt', rtok); } catch (e) {} }
  async function ensure() {
    if (tok && Date.now() < exp) return;
    if (!rtok) throw new Error('no session');
    setSession(await authReq('refresh_token', { refresh_token: rtok }));
  }
  async function rest(path, o = {}) {
    await ensure();
    let r;
    try { r = await fetch(C.url + '/rest/v1/' + path, { ...o, headers: { apikey: C.key, Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json', ...(o.headers || {}) } }); }
    catch (e) { throw new Error(TX.net); }
    if (!r.ok) throw new Error(r.status + ': ' + (await r.text()).slice(0, 160));
    const t = await r.text();
    return t ? JSON.parse(t) : null;
  }
  async function loadRange(d0, d1) {
    const [a, q] = await Promise.all([
      rest(`appts?select=id,local_id,day,start_min,minutes,name,services,total,source&deleted=eq.false&day=gte.${d0}&day=lte.${d1}&order=day,start_min`),
      rest(`requests?select=id,name,date,start_min,minutes,services,total&status=eq.confirmed&date=gte.${d0}&date=lte.${d1}`).catch(() => []),
    ]);
    return [
      ...a.map(r => ({ kind: 'appt', id: r.id, local_id: r.local_id, day: r.day, s: r.start_min, m: r.minutes, name: r.name, services: r.services, total: +r.total, source: r.source })),
      ...q.map(r => ({ kind: 'req', id: r.id, day: r.date, s: r.start_min, m: r.minutes, name: r.name, services: r.services, total: +r.total, source: 'site' })),
    ].sort((x, y) => x.day < y.day ? -1 : x.day > y.day ? 1 : x.s - y.s);
  }

  /* ---------- layout of overlapping events (side by side, like Google Calendar) ---------- */
  function layout(evs) {
    const out = [];
    let cluster = [], end = -1;
    const flush = () => {
      const cols = [];
      cluster.forEach(e => {
        let c = cols.findIndex(last => last <= e.s);
        if (c < 0) { c = cols.length; cols.push(0); }
        cols[c] = e.s + e.m; e._c = c;
      });
      cluster.forEach(e => out.push({ e, c: e._c, n: cols.length }));
      cluster = []; end = -1;
    };
    evs.slice().sort((a, b) => a.s - b.s || b.m - a.m).forEach(e => {
      if (cluster.length && e.s >= end) flush();
      cluster.push(e); end = Math.max(end, e.s + e.m);
    });
    if (cluster.length) flush();
    return out;
  }

  /* ---------- UI ---------- */
  const css = `
  .sa{position:fixed;inset:0;z-index:99999;background:#fff;color:#202124;font:14px/1.4 system-ui,-apple-system,'Segoe UI',Tahoma,sans-serif;display:flex;flex-direction:column;direction:rtl}
  .sa *{box-sizing:border-box}
  .sa button{font:inherit;cursor:pointer;border:1px solid #dadce0;background:#fff;color:#3c4043;border-radius:8px;padding:8px 14px}
  .sa button:hover{background:#f1f3f4}
  .sa button.pri{background:#c2577a;border-color:#c2577a;color:#fff}.sa button.pri:hover{background:#a8466a}
  .sa button.dng{background:#fff;border-color:#d93025;color:#d93025}.sa button.dng:hover{background:#fce8e6}
  .sa button.on{background:#fce4ec;border-color:#c2577a;color:#8e2c5b;font-weight:700}
  .sa input,.sa select{font:inherit;border:1px solid #dadce0;border-radius:8px;padding:9px 10px;width:100%;background:#fff;color:#202124}
  .sa-top{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:10px 14px;border-bottom:1px solid #e0e0e0}
  .sa-top h1{font-size:18px;margin:0 0 0 12px;color:#8e2c5b}
  .sa-top .sp{flex:1}
  .sa-lbl{font-size:18px;font-weight:600;margin:0 8px;min-width:150px}
  .sa-body{flex:1;overflow:auto;position:relative}
  .sa-leg{display:flex;flex-wrap:wrap;gap:14px;padding:8px 14px;border-top:1px solid #e0e0e0;font-size:12px;color:#5f6368}
  .sa-leg i{display:inline-block;width:12px;height:12px;border-radius:3px;margin-left:5px;vertical-align:-2px}
  .sa-grid{direction:ltr;min-width:100%;display:grid}
  .sa-hd{position:sticky;top:0;z-index:5;background:#fff;border-bottom:1px solid #e0e0e0;text-align:center;padding:6px 2px;font-size:12px;color:#70757a}
  .sa-hd b{display:block;font-size:22px;font-weight:400;color:#3c4043;width:40px;height:40px;line-height:40px;margin:2px auto 0;border-radius:50%}
  .sa-hd.today b{background:#c2577a;color:#fff}.sa-hd.today{color:#c2577a}
  .sa-times{position:relative;border-left:1px solid #e0e0e0}
  .sa-times span{position:absolute;right:6px;font-size:11px;color:#70757a;transform:translateY(-50%)}
  .sa-col{position:relative;border-left:1px solid #e0e0e0;background-image:repeating-linear-gradient(to bottom,#e0e0e0 0,#e0e0e0 1px,transparent 1px,transparent ${HH}px);cursor:pointer}
  .sa-col.today{background-color:#fffafc}
  .sa-ev{position:absolute;border-radius:6px;padding:2px 6px;font-size:12px;line-height:1.25;overflow:hidden;border-left:4px solid;cursor:pointer;text-align:start}
  .sa-ev b{display:block;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .sa-ev small{opacity:.8}
  .e-app{background:#fadadd;border-color:#c2577a;color:#5b1a33}.e-admin{background:#d2e3fc;border-color:#1a73e8;color:#0b3d91}.e-req{background:#fff1c2;border-color:#e6a700;color:#5f4500}
  .sa-now{position:absolute;left:0;right:0;height:2px;background:#ea4335;z-index:3;pointer-events:none}
  .sa-now:before{content:'';position:absolute;right:-5px;top:-4px;width:10px;height:10px;border-radius:50%;background:#ea4335}
  .sa-mon{direction:ltr;display:grid;grid-template-columns:repeat(7,1fr);min-height:100%}
  .sa-cell{border-left:1px solid #e0e0e0;border-bottom:1px solid #e0e0e0;min-height:96px;padding:4px;cursor:pointer;overflow:hidden}
  .sa-cell.dim{background:#f8f9fa;color:#9aa0a6}.sa-cell .n{font-size:13px;text-align:center;margin-bottom:2px}
  .sa-cell.today .n b{background:#c2577a;color:#fff;border-radius:50%;display:inline-block;width:24px;height:24px;line-height:24px}
  .sa-chip{font-size:11px;border-radius:4px;padding:1px 5px;margin-bottom:2px;border-left:3px solid;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:start}
  .sa-more{font-size:11px;color:#5f6368;text-align:center}
  .sa-mask{position:fixed;inset:0;background:rgba(32,33,36,.5);z-index:100000;display:flex;align-items:center;justify-content:center;padding:12px;direction:rtl}
  .sa-card{background:#fff;border-radius:14px;padding:18px;width:100%;max-width:430px;max-height:92vh;overflow:auto;box-shadow:0 8px 30px rgba(0,0,0,.3)}
  .sa-card h2{margin:0 0 12px;font-size:17px;color:#8e2c5b}
  .sa-card label{display:block;font-size:12px;color:#5f6368;margin:10px 0 4px}
  .sa-row{display:flex;gap:8px}.sa-row>*{flex:1}
  .sa-svc{max-height:170px;overflow:auto;border:1px solid #dadce0;border-radius:8px;padding:4px 8px}
  .sa-svc label{display:flex;align-items:center;gap:8px;margin:0;padding:5px 0;font-size:13px;color:#202124}
  .sa-svc input{width:auto}.sa-svc em{font-style:normal;color:#80868b;margin-right:auto;font-size:12px}
  .sa-btns{display:flex;gap:8px;margin-top:16px}.sa-btns .sp{flex:1}
  .sa-msg{color:#d93025;font-size:13px;min-height:18px;margin-top:8px}
  .sa-info{background:#fff8e1;border-radius:8px;padding:8px 10px;font-size:13px;margin-top:8px}
  .sa-up{font-size:11px;color:#80868b}
  @media(max-width:700px){.sa-lbl{font-size:15px;min-width:0}.sa-top h1{display:none}}`;

  function modal(content, onClose) {
    const m = el('div', { class: 'sa-mask' }, el('div', { class: 'sa-card' }, content));
    const close = () => { m.remove(); document.removeEventListener('keydown', esc); onClose && onClose(); };
    const esc = e => { if (e.key === 'Escape') close(); };
    m.addEventListener('mousedown', e => { if (e.target === m) close(); });
    document.addEventListener('keydown', esc);
    root.append(m);
    return { close, el: m };
  }
  const busy = () => !!root.querySelector('.sa-mask');

  /* ---------- login ---------- */
  function showLogin(msg) {
    root.replaceChildren();
    const em = el('input', { type: 'email', autocomplete: 'username', dir: 'ltr', placeholder: 'name@example.com' });
    const pw = el('input', { type: 'password', autocomplete: 'current-password', dir: 'ltr' });
    const err = el('div', { class: 'sa-msg', text: msg || '' });
    const go = async () => {
      err.textContent = TX.saving;
      try { setSession(await authReq('password', { email: em.value.trim(), password: pw.value })); await enterPanel(); }
      catch (e) { err.textContent = e.message; }
    };
    pw.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    root.append(el('div', { class: 'sa-mask', style: 'background:#fdf1f5' }, el('div', { class: 'sa-card' },
      el('h2', { text: TX.title }), el('label', { text: TX.email }), em, el('label', { text: TX.pass }), pw, err,
      el('div', { class: 'sa-btns' }, el('button', { class: 'pri', text: TX.enter, onclick: go }), el('div', { class: 'sp' }), el('button', { text: TX.exit, onclick: closePanel })))));
    em.focus();
  }
  async function enterPanel() {
    let ok;
    try { ok = await rest('rpc/is_admin', { method: 'POST', body: '{}' }); } catch (e) { return showLogin(e.message); }
    if (ok !== true) { tok = rtok = null; try { localStorage.removeItem('salono_admin_rt'); } catch (e) {} return showLogin(TX.noadmin); }
    try { st.services = await fetch(C.url + '/rest/v1/services?select=name,price,minutes,grp&order=sort', { headers: { apikey: C.key } }).then(r => r.json()); } catch (e) { st.services = []; }
    st.date = todayStr();
    st.view = innerWidth < 700 ? 'day' : 'week';
    buildShell();
    await reload();
    timer = setInterval(() => { if (!busy() && !document.hidden) reload(true); }, 30000);
  }
  function closePanel() {
    clearInterval(timer); timer = null;
    root && root.remove(); root = null; document.body.style.overflow = '';
  }

  /* ---------- shell + calendar ---------- */
  let lbl, body, upd, btns = {};
  function buildShell() {
    root.replaceChildren();
    lbl = el('div', { class: 'sa-lbl' }); body = el('div', { class: 'sa-body' }); upd = el('span', { class: 'sa-up' });
    ['day', 'week', 'month'].forEach(v => { btns[v] = el('button', { text: TX[v], onclick: () => { st.view = v; reload(); } }); });
    root.append(
      el('div', { class: 'sa-top' }, el('h1', { text: TX.title }),
        el('button', { text: TX.today, onclick: () => { st.date = todayStr(); reload(); } }),
        el('button', { text: '›', title: 'قبلی', onclick: () => step(-1) }), el('button', { text: '‹', title: 'بعدی', onclick: () => step(1) }), lbl,
        el('div', { class: 'sp' }), btns.day, btns.week, btns.month,
        el('button', { class: 'pri', text: TX.add, onclick: () => openForm({ day: st.date, s: 600 }) }),
        el('button', { text: '⟳', title: TX.refresh, onclick: () => reload() }),
        el('button', { text: TX.logout, onclick: logout }), el('button', { text: TX.exit, onclick: closePanel })),
      body,
      el('div', { class: 'sa-leg' }, el('span', {}, el('i', { style: 'background:#d2e3fc;border-left:3px solid #1a73e8' }), TX.mine),
        el('span', {}, el('i', { style: 'background:#fadadd;border-left:3px solid #c2577a' }), TX.app),
        el('span', {}, el('i', { style: 'background:#fff1c2;border-left:3px solid #e6a700' }), TX.fresh), el('span', { class: 'sp', style: 'flex:1' }), upd));
  }
  function logout() { tok = rtok = null; try { localStorage.removeItem('salono_admin_rt'); } catch (e) {} showLogin(); }
  function step(n) {
    const d = parse(st.date);
    if (st.view === 'month') { d.setDate(1); d.setMonth(d.getMonth() + n); } else d.setDate(d.getDate() + n * (st.view === 'week' ? 7 : 1));
    st.date = fmt(d); reload();
  }
  function range() {
    const d = parse(st.date);
    if (st.view === 'day') return [st.date, st.date];
    if (st.view === 'week') { const m = monday(d); return [fmt(m), fmt(addDays(m, 6))]; }
    const first = new Date(d.getFullYear(), d.getMonth(), 1), m = monday(first);
    return [fmt(m), fmt(addDays(m, 41))];
  }
  async function reload(quiet) {
    const [a, b] = range();
    try { st.events = await loadRange(a, b); upd.textContent = TX.updated + ': ' + hm(C.ist().min); }
    catch (e) { upd.textContent = TX.err + ': ' + e.message; if (!quiet) { /* keep the old events on screen */ } }
    try { const nm = new Set(st.names); st.events.forEach(e => nm.add(e.name)); st.names = [...nm]; } catch (e) {}
    draw();
  }
  function cls(e) { return e.kind === 'req' ? 'e-req' : e.source === 'admin' ? 'e-admin' : 'e-app'; }
  function draw() {
    Object.entries(btns).forEach(([k, b]) => b.classList.toggle('on', k === st.view));
    const d = parse(st.date);
    if (st.view === 'month') lbl.textContent = MON[d.getMonth()] + ' ' + d.getFullYear();
    else if (st.view === 'day') lbl.textContent = DAY[(d.getDay() + 6) % 7] + ' ' + d.getDate() + ' ' + MON[d.getMonth()] + ' ' + d.getFullYear();
    else { const m = monday(d), e = addDays(m, 6); lbl.textContent = m.getMonth() === e.getMonth() ? `${m.getDate()}–${e.getDate()} ${MON[m.getMonth()]} ${e.getFullYear()}` : `${m.getDate()} ${MON[m.getMonth()]} – ${e.getDate()} ${MON[e.getMonth()]} ${e.getFullYear()}`; }
    const sc = body.scrollTop;
    body.replaceChildren(st.view === 'month' ? drawMonth() : drawGrid());
    if (st.view !== 'month') body.scrollTop = sc || Math.max(0, (new Date().getHours() - START_H - 1) * HH);
    else body.scrollTop = 0;
  }
  function drawGrid() {
    const days = st.view === 'day' ? [parse(st.date)] : Array.from({ length: 7 }, (_, i) => addDays(monday(parse(st.date)), i));
    const evs = st.events.filter(e => days.some(d => fmt(d) === e.day));
    const h0 = Math.min(START_H, ...evs.map(e => Math.floor(e.s / 60))), h1 = Math.max(END_H, ...evs.map(e => Math.ceil((e.s + e.m) / 60)));
    const g = el('div', { class: 'sa-grid', style: `grid-template-columns:54px repeat(${days.length},minmax(${st.view === 'day' ? 0 : 110}px,1fr))` });
    g.append(el('div', { class: 'sa-hd' }));
    const today = todayStr();
    days.forEach(d => g.append(el('div', { class: 'sa-hd' + (fmt(d) === today ? ' today' : '') }, DAY[(d.getDay() + 6) % 7], el('b', { text: d.getDate() }))));
    const tcol = el('div', { class: 'sa-times', style: `height:${(h1 - h0) * HH}px` });
    for (let h = h0; h < h1; h++) tcol.append(el('span', { style: `top:${(h - h0) * HH}px`, text: h > h0 ? pad(h) + ':00' : '' }));
    g.append(tcol);
    days.forEach(d => {
      const ds = fmt(d);
      const col = el('div', { class: 'sa-col' + (ds === today ? ' today' : ''), style: `height:${(h1 - h0) * HH}px` });
      col.addEventListener('click', ev => {
        const r = col.getBoundingClientRect();
        openForm({ day: ds, s: h0 * 60 + Math.floor((ev.clientY - r.top) / HH * 2) * 30 });
      });
      layout(evs.filter(e => e.day === ds)).forEach(({ e, c, n }) => {
        const top = (e.s - h0 * 60) / 60 * HH, hgt = Math.max(22, e.m / 60 * HH - 2);
        const rtl = /[\u0600-\u06FF]/.test(e.name);
        const b = el('div', { class: 'sa-ev ' + cls(e), dir: rtl ? 'rtl' : 'ltr', style: `top:${top}px;height:${hgt}px;width:calc(${100 / n}% - 3px);left:calc(${100 / n * c}% + 1px)`, title: `${e.name}\n${hm(e.s)}–${hm(e.s + e.m)}` },
          hgt < 34 ? el('b', {}, el('bdi', { dir: 'ltr', text: hm(e.s) }), ' ', e.name) : [el('b', { text: e.name }), el('small', { dir: 'ltr', style: 'display:block;text-align:' + (rtl ? 'right' : 'left'), text: hm(e.s) + '–' + hm(e.s + e.m) })]);
        b.addEventListener('click', ev => { ev.stopPropagation(); openEvent(e); });
        col.append(b);
      });
      if (ds === today) { const nm = C.ist().min; if (nm >= h0 * 60 && nm <= h1 * 60) col.append(el('div', { class: 'sa-now', style: `top:${(nm - h0 * 60) / 60 * HH}px` })); }
      g.append(col);
    });
    return g;
  }
  function drawMonth() {
    const d = parse(st.date), first = new Date(d.getFullYear(), d.getMonth(), 1), start = monday(first), today = todayStr();
    const g = el('div', { class: 'sa-mon' });
    DAY.forEach(n => g.append(el('div', { class: 'sa-hd', text: n })));
    for (let i = 0; i < 42; i++) {
      const c = addDays(start, i), ds = fmt(c), list = st.events.filter(e => e.day === ds);
      const cell = el('div', { class: 'sa-cell' + (c.getMonth() !== d.getMonth() ? ' dim' : '') + (ds === today ? ' today' : '') }, el('div', { class: 'n' }, ds === today ? el('b', { text: c.getDate() }) : String(c.getDate())));
      list.slice(0, 3).forEach(e => cell.append(el('div', { class: 'sa-chip ' + cls(e), dir: /[\u0600-\u06FF]/.test(e.name) ? 'rtl' : 'ltr' }, el('bdi', { dir: 'ltr', text: hm(e.s) }), ' ', e.name)));
      if (list.length > 3) cell.append(el('div', { class: 'sa-more', text: '+' + (list.length - 3) + ' ' + TX.more }));
      cell.addEventListener('click', () => { st.date = ds; st.view = 'day'; reload(); });
      g.append(cell);
    }
    return g;
  }

  /* ---------- appointment details / form ---------- */
  function openEvent(e) {
    const info = [el('h2', { text: e.name }), el('div', {}, `${e.day}  ·  ${hm(e.s)} – ${hm(e.s + e.m)}`)];
    if (e.services) info.push(el('div', { style: 'margin-top:6px', text: e.services }));
    if (e.total) info.push(el('div', { style: 'margin-top:6px', text: e.total + ' ₺' }));
    if (e.kind === 'req') info.push(el('div', { class: 'sa-info', text: TX.onlydel }));
    const btnsEl = el('div', { class: 'sa-btns' });
    const m = modal([info, btnsEl]);
    if (e.kind === 'appt') btnsEl.append(el('button', { class: 'pri', text: 'ویرایش / تغییر زمان', onclick: () => { m.close(); openForm(e); } }));
    btnsEl.append(el('button', { class: 'dng', text: TX.del, onclick: () => { m.close(); confirmDelete(e); } }), el('div', { class: 'sp' }), el('button', { text: TX.cancel, onclick: m.close }));
  }
  function confirmDelete(e) {
    const msg = el('div', { class: 'sa-msg' });
    const m = modal([el('h2', { text: TX.sure }), el('div', { text: `${e.name} · ${e.day} · ${hm(e.s)}` }), msg,
      el('div', { class: 'sa-btns' }, el('button', { class: 'dng', text: TX.yes, onclick: async () => {
        try { await removeEvent(e); m.close(); await reload(); } catch (x) { msg.textContent = x.message; }
      } }), el('div', { class: 'sp' }), el('button', { text: TX.no, onclick: () => m.close() }))]);
  }
  async function removeEvent(e) {
    if (e.kind === 'req') return rest('requests?id=eq.' + e.id, { method: 'PATCH', body: JSON.stringify({ status: 'cancelled' }), headers: { Prefer: 'return=minimal' } });
    if (e.local_id) return rest('appts?id=eq.' + e.id, { method: 'PATCH', body: JSON.stringify({ deleted: true }), headers: { Prefer: 'return=minimal' } });
    return rest('appts?id=eq.' + e.id, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
  }
  function openForm(e) {
    const isNew = !e.id, lockName = !isNew && !(e.source === 'admin' && !e.local_id);
    const name = el('input', { value: e.name || '', list: 'sa-names', autocomplete: 'off' });
    if (lockName) name.setAttribute('readonly', '');
    const dl = el('datalist', { id: 'sa-names' }); st.names.forEach(n => dl.append(el('option', { value: n })));
    const day = el('input', { type: 'date', value: e.day || st.date, dir: 'ltr' });
    const start = el('input', { type: 'time', step: 300, value: hm(e.s != null ? e.s : 600), dir: 'ltr' });
    const mins = el('input', { type: 'number', min: 5, max: 720, step: 5, value: e.m || 60, dir: 'ltr' });
    const price = el('input', { type: 'number', min: 0, step: 10, value: e.total || 0, dir: 'ltr' });
    let manual = !isNew;
    mins.addEventListener('input', () => { manual = true; });
    const chosen = new Set((e.services || '').split(', ').filter(Boolean));
    const list = el('div', { class: 'sa-svc' });
    const recalc = () => {
      let sm = 0, sp = 0;
      st.services.forEach(s => { if (chosen.has(s.name)) { sm += s.minutes; sp += +s.price; } });
      if (!manual && sm > 0) mins.value = sm;
      if (!manual || isNew) price.value = sp;
    };
    st.services.forEach(s => {
      const cb = el('input', { type: 'checkbox' }); cb.checked = chosen.has(s.name);
      cb.addEventListener('change', () => { cb.checked ? chosen.add(s.name) : chosen.delete(s.name); recalc(); });
      list.append(el('label', {}, cb, s.name, el('em', { dir: 'ltr', text: `${+s.price} ₺ · ${s.minutes}′` })));
    });
    const msg = el('div', { class: 'sa-msg' });
    const save = async () => {
      const n = name.value.trim(), s = toMin(start.value || '00:00'), mm = parseInt(mins.value, 10);
      if (!n) { msg.textContent = TX.needname; return; }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day.value)) { msg.textContent = TX.baddate; return; }
      if (!(mm >= 5 && mm <= 720) || !start.value) { msg.textContent = TX.badtime; return; }
      msg.textContent = TX.saving;
      try {
        const same = (await loadRange(day.value, day.value)).filter(x => x.id !== e.id);
        if (same.some(x => x.s < s + mm && s < x.s + x.m) && !(await ask(TX.clash))) { msg.textContent = ''; return; }
        const svc = [...chosen].join(', '), body = { day: day.value, start_min: s, minutes: mm, name: n, services: svc, total: Math.max(0, +price.value || 0) };
        if (isNew) await rest('appts', { method: 'POST', body: JSON.stringify({ ...body, source: 'admin' }), headers: { Prefer: 'return=minimal' } });
        else { if (lockName) delete body.name; await rest('appts?id=eq.' + e.id, { method: 'PATCH', body: JSON.stringify(body), headers: { Prefer: 'return=minimal' } }); }
        m.close(); st.date = day.value; await reload();
      } catch (x) { msg.textContent = x.message; }
    };
    const m = modal([dl, el('h2', { text: isNew ? TX.add.replace('+ ', '') : e.name }),
      el('label', { text: TX.name }), name, lockName ? el('div', { class: 'sa-up', text: TX.lockedname }) : '',
      el('div', { class: 'sa-row' }, el('div', {}, el('label', { text: TX.date }), day), el('div', {}, el('label', { text: TX.start }), start)),
      el('label', { text: TX.services }), list,
      el('div', { class: 'sa-row' }, el('div', {}, el('label', { text: TX.mins }), mins), el('div', {}, el('label', { text: TX.price }), price)), msg,
      el('div', { class: 'sa-btns' }, el('button', { class: 'pri', text: TX.save, onclick: save }),
        !isNew ? el('button', { class: 'dng', text: TX.del, onclick: () => { m.close(); confirmDelete(e); } }) : '', el('div', { class: 'sp' }), el('button', { text: TX.cancel, onclick: () => m.close() }))]);
    if (isNew) name.focus();
  }
  function ask(text) {
    return new Promise(res => {
      let done = false; const fin = v => { if (!done) { done = true; res(v); } };
      const m = modal([el('h2', { text: text }), el('div', { class: 'sa-btns' }, el('button', { class: 'pri', text: 'بله', onclick: () => { fin(true); m.close(); } }), el('div', { class: 'sp' }), el('button', { text: 'خیر', onclick: () => { fin(false); m.close(); } }))], () => fin(false));
    });
  }

  /* ---------- public entry ---------- */
  window.SalonoAdmin = {
    async open(cfg) {
      C = cfg;
      if (root) return;
      if (!document.getElementById('sa-css')) document.head.append(el('style', { id: 'sa-css', text: css }));
      root = el('div', { class: 'sa' });
      document.body.append(root); document.body.style.overflow = 'hidden';
      try { rtok = localStorage.getItem('salono_admin_rt'); } catch (e) {}
      if (rtok) { try { await ensure(); return await enterPanel(); } catch (e) { rtok = null; } }
      showLogin();
    },
    _t: { layout, fmt, parse, monday, hm },
  };
})();

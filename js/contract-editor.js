/* The contract page. The contract itself is the editor: click any words and
   type. Price, payments and buyer details sit in the panel beside it and do
   their own math, so the contract always adds up (Kelsey 2026-12-22).

   Saved on the contract row as config.editor:
     { v, fields:{buyer,…}, lines:[{id,label,amount,note}],
       payments:[{id,key,role,name,when,pct|amt,paid}], payTouched, html:{main,setServices} }
   The LAST payment has no amount of its own: it is always whatever is left. */
(function(root){
  'use strict';
  var S = null;                 // what's open: { row, ed, showing, kind, quoteId }
  var timer = null, saving = false, dirty = false;
  var FIELDS = [['buyer','Buyer (full legal name)'],['buyerAddr','Buyer mailing address'],['phone','Buyer phone'],['email','Buyer email'],
    ['project','Project name'],['site','Building site address'],['city','Ships to (city, state)'],['date','Contract date'],['rep','Salesperson'],
    ['model','Model / home name'],['sqft','Size (square feet)']];
  var INPUTS = { buyer:'c-buyer', buyerAddr:'c-buyer-addr', phone:'c-phone', email:'c-email', project:'c-project', site:'c-site-addr', city:'c-city', date:'c-date', rep:'c-salesman' };
  function $(id){ return document.getElementById(id); }
  function esc(s){ return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  function money(n){ n = Math.round(n * 100) / 100; var a = Math.abs(n), c = a % 1 ? 2 : 0; return (n < 0 ? '-$' : '$') + a.toLocaleString('en-US', { minimumFractionDigits:c, maximumFractionDigits:c }); }
  function parseMoney(t){ var s = String(t == null ? '' : t), n = parseFloat(s.replace(/[^0-9.]/g, '')); if(!isFinite(n)) return 0; return /^\s*[-−(]|\$\s*[-−]/.test(s) ? -n : n; }
  function uid(){ return Math.random().toString(36).slice(2, 8); }
  function clone(x){ return JSON.parse(JSON.stringify(x)); }
  function frameDoc(){ var f = $('mk-frame'); return f && f.contentDocument; }
  function textOf(el){ return (el ? el.textContent : '').replace(/\s+/g, ' ').trim(); }
  function each(list, fn){ Array.prototype.forEach.call(list, fn); }

  // ------------------------------------------------------------------ math
  function total(ed){ return Math.round(ed.lines.reduce(function(a, l){ return a + (Number(l.amount) || 0); }, 0) * 100) / 100; }
  // Percents are of the total; on a kit, of what's left after Engineering.
  function pctBase(ed){
    var eng = ed.payments.filter(function(p, i){ return p.role === 'engineering' && i < ed.payments.length - 1; })[0];
    return total(ed) - (eng ? Number(eng.amt) || 0 : 0);
  }
  function amounts(ed){
    var t = total(ed), base = pctBase(ed), used = 0;
    return ed.payments.map(function(p, i){
      if(i === ed.payments.length - 1) return Math.round((t - used) * 100) / 100;
      var a = p.pct != null ? Math.round(base * p.pct / 100) : (Number(p.amt) || 0);
      used += a; return a;
    });
  }
  function payNames(ed){
    var n = 0;
    return ed.payments.map(function(p){ n++; return /^final payment/i.test(p.name) ? p.name : 'Payment ' + n + ' — ' + (p.name || 'Payment'); });
  }
  // What the portal bills from.
  function stages(ed){
    var am = amounts(ed), nm = payNames(ed);
    return ed.payments.map(function(p, i){ return { key: p.key, name: nm[i], desc: p.when, amount: am[i], paid: p.paid }; })
      .filter(function(s){ return !s.paid; }).map(function(s){ delete s.paid; return s; });
  }

  // ------------------------------------------------------------------ making the first draft
  // Render the standard contract with a marker wherever a buyer detail goes,
  // so each one can be kept in step with the panel afterwards.
  function draft(mode, fields, which){
    var keep = {}, tok = function(k){ return '\u27e6' + k + '\u27e7'; };
    Object.keys(INPUTS).forEach(function(k){ var el = $(INPUTS[k]); keep[k] = el.value; el.value = tok(k); });
    var name = mode === 'shell' ? 'CURRENT' : mode === 'modular' ? 'CURRENT_MODULAR' : 'CURRENT_CUSTOM', cur = root[name], photos = root.modelPhotoUrls;
    var c = Object.assign({}, cur), urls = photos(mode === 'custom' ? (cur.photo || '') : cur.m[0]);
    if(mode === 'custom'){ c.name = tok('model'); c.sqft = { valueOf: function(){ return 1; }, toLocaleString: function(){ return tok('sqft'); } }; }
    else { c.m = cur.m.slice(); c.m[0] = tok('model'); c.m[mode === 'shell' ? 1 : 2] = tok('sqft'); }
    root[name] = c; root.modelPhotoUrls = function(){ return urls; };
    try { return root.zkCaptureDoc(which === 'setServices' ? 'setServices' : mode); }
    finally { root[name] = cur; root.modelPhotoUrls = photos; Object.keys(keep).forEach(function(k){ $(INPUTS[k]).value = keep[k]; }); }
  }
  function parse(html){
    var d = new DOMParser().parseFromString(html, 'text/html');
    each(d.querySelectorAll('script'), function(s){
      var m = /var urls=(\[.*?\]);var box=document\.getElementById\("([^"]+)"\)/.exec(s.textContent);
      if(m && d.getElementById(m[2])) d.getElementById(m[2]).setAttribute('data-photos', m[1]);
    });
    return clean(d);
  }
  // Nothing saved in a contract can run as code.
  function clean(d){
    each(d.querySelectorAll('script,iframe,object,embed,.noprint'), function(e){ e.remove(); });
    each(d.querySelectorAll('*'), function(e){
      Array.prototype.slice.call(e.attributes).forEach(function(a){ if(/^on/i.test(a.name) || (/^(href|src)$/i.test(a.name) && /^\s*javascript:/i.test(a.value))) e.removeAttribute(a.name); });
    });
    return d;
  }
  // A steel home's contract never says we're buying lumber for it.
  function steelWords(d, el){
    var w = d.createTreeWalker(el, 4), n;
    while((n = w.nextNode())) if(/lumber/i.test(n.nodeValue)) n.nodeValue = n.nodeValue.replace(/\blumber\b/g, 'light-gauge steel').replace(/\bLumber\b/g, 'Light-gauge steel');
  }
  function placeFields(d){
    var w = d.createTreeWalker(d.body, 4), n, nodes = [];
    while((n = w.nextNode())) if(n.nodeValue.indexOf('\u27e6') !== -1) nodes.push(n);
    nodes.forEach(function(t){
      var frag = d.createDocumentFragment();
      t.nodeValue.split(/(\u27e6\w+\u27e7)/).forEach(function(part){
        var m = /^\u27e6(\w+)\u27e7$/.exec(part);
        if(m){ var s = d.createElement('span'); s.setAttribute('data-f', m[1]); frag.appendChild(s); }
        else if(part) frag.appendChild(d.createTextNode(part));
      });
      t.parentNode.replaceChild(frag, t);
    });
    d.title = 'Contract';
  }
  function tagTotals(d, amount){
    var show = '$' + Math.round(amount).toLocaleString('en-US'), w = d.createTreeWalker(d.body, 4), n, nodes = [];
    while((n = w.nextNode())) if(n.nodeValue.trim() === show) nodes.push(n);
    nodes.forEach(function(t){ var s = d.createElement('span'); s.setAttribute('data-total', '1'); t.parentNode.replaceChild(s, t); s.textContent = show; });
  }
  function tagTables(d){
    each(d.querySelectorAll('table'), function(t){
      var rows = t.rows; if(rows.length < 2) return;
      var first = textOf(rows[0]), last = textOf(rows[rows.length - 1].cells[0]);
      if(/^estimated timing/i.test(first)) t.setAttribute('data-num', 'cover');
      else if(/when due/i.test(first) && /^payment/i.test(first)) t.setAttribute('data-num', 'pay');
      else if(/^(contract total|total price)$/i.test(last)) t.setAttribute('data-num', 'cost');
    });
  }
  function linesFromDoc(d, want){
    var t = d.querySelector('table[data-num="cost"]'), out = [];
    if(t) each(Array.prototype.slice.call(t.rows, 1, -1), function(r){
      out.push({ id: uid(), label: textOf(r.cells[0]), amount: parseMoney(textOf(r.cells[1]) === 'PAID' ? (/was (\$[\d,.]+)/.exec(textOf(r.cells[2])) || [])[1] : textOf(r.cells[1])), note: textOf(r.cells[2]) });
    });
    return balance(out, want);
  }
  function balance(lines, want){
    var diff = Math.round((want - lines.reduce(function(a, l){ return a + l.amount; }, 0)) * 100) / 100;
    if(Math.abs(diff) >= 0.01) lines.push({ id: uid(), label: 'Price adjustment', amount: diff, note: '' });
    return lines;
  }
  function firstPayments(mode, c, seedSteel){
    return root.zkSchedule(mode, c).map(function(b){
      var r = b.row, p = { id: uid(), key: root.ZK.Schedule.stageKey(b), role: r.role + (r.half ? '-' + r.half : ''), name: b.title,
        when: (seedSteel ? b.when.replace(/\blumber\b/g, 'light-gauge steel') : b.when).replace(/^[\d.]+% of the contract remainder\.\s*/, '').replace(/^[\d.]+% plus any/, 'The balance plus any').replace(/until Payment \d+ is received/, 'until this payment is received') };
      if(r.fixed){ p.amt = b.paid ? b.was : b.amount; if(b.paid) p.paid = true; } else p.pct = Number(r.pct) || 0;
      return p;
    });
  }
  function build(mode, seed, assembly){
    var c = mode === 'shell' ? root.CURRENT : mode === 'modular' ? root.CURRENT_MODULAR : root.CURRENT_CUSTOM;
    var f = {}; Object.keys(INPUTS).forEach(function(k){ f[k] = $(INPUTS[k]).value.trim(); });
    f.model = mode === 'custom' ? c.name : c.m[0]; f.sqft = String(mode === 'custom' ? (c.sqft || '') : c.m[mode === 'shell' ? 1 : 2]);
    if(!f.project) f.project = f.model + ' project';
    var d = parse(draft(mode, f, 'main')), want = seed.total != null ? seed.total : (mode === 'modular' ? c.total : c.contract);
    if(seed.steel){ steelWords(d, d.body); if(mode === 'shell') f.model += ' (steel)'; }
    placeFields(d); tagTables(d); tagTotals(d, mode === 'modular' ? c.total : c.contract);
    var ed = { v:1, mode: mode, steel: seed.steel || undefined, fields: f, lines: seed.lines && seed.lines.length ? balance(seed.lines.map(function(l){ return Object.assign({ id: uid() }, l); }), want) : linesFromDoc(d, want),
      payments: firstPayments(mode, c, seed.steel), payTouched: false, html: {} };
    paint(d, ed);
    ed.html.main = pack(d);
    if(assembly){ var s = parse(draft(mode, f, 'setServices')); placeFields(s); paint(s, ed); ed.html.setServices = pack(s); }
    return ed;
  }

  // ------------------------------------------------------------------ numbers and details -> the contract
  function fillTable(t, rows, from, keepLast){
    var proto = t._proto || (t._proto = t.rows[from].cloneNode(true)), body = t.rows[from].parentNode, end = keepLast ? t.rows[t.rows.length - 1] : null;
    while(t.rows.length > from + (keepLast ? 1 : 0)) t.rows[from].remove();
    rows.forEach(function(vals){
      var tr = proto.cloneNode(true);
      vals.forEach(function(v, i){ if(tr.cells[i]){ tr.cells[i].textContent = v; tr.cells[i].style.color = ''; tr.cells[i].style.fontWeight = ''; } });
      if(end) body.insertBefore(tr, end); else body.appendChild(tr);
    });
  }
  // A $0 line prints INCLUDED, unless its price isn't set yet (shipping with no miles).
  function lineAmount(l){ return Number(l.amount) ? money(l.amount) : l.open ? 'NOT INCLUDED' : 'INCLUDED'; }
  function boxAmount(l){ return !Number(l.amount) && l.open ? 'Not included' : money(Number(l.amount) || 0); }
  function paint(d, ed){
    each(d.querySelectorAll('[data-f]'), function(s){ s.textContent = ed.fields[s.getAttribute('data-f')] || '____________________'; });
    var t = total(ed), am = amounts(ed), nm = payNames(ed);
    each(d.querySelectorAll('[data-total]'), function(s){ s.textContent = money(t); });
    each(d.querySelectorAll('table[data-num="cost"]'), function(tb){
      if(!ed.lines.length) return;
      fillTable(tb, ed.lines.map(function(l){ return [l.label, lineAmount(l), l.note || '']; }), 1, true);
    });
    if(!ed.payTouched) return;      // untouched: the standard wording stays word for word
    each(d.querySelectorAll('table[data-num="cover"]'), function(tb){ fillTable(tb, ed.payments.map(function(p, i){ return [nm[i], p.paid ? 'PAID' : money(am[i])]; }), 1, false); });
    each(d.querySelectorAll('table[data-num="pay"]'), function(tb){ fillTable(tb, ed.payments.map(function(p, i){ return [nm[i], p.paid ? 'PAID' : money(am[i]), p.when]; }), 1, false); });
    var w = d.createTreeWalker(d.body, 4), n;
    while((n = w.nextNode())){
      if(/calculated as 45% \/ 45% \/ 10%/.test(n.nodeValue)) n.nodeValue = n.nodeValue.replace(/Payments 2, 3, and Final are calculated as[^.]*\./, 'The payments above add up to the Contract Total.');
      if(/billed engineering first, then 45%/.test(n.nodeValue)) n.nodeValue = n.nodeValue.replace(/Contract is billed engineering first[^.]*\. Sums to the contract total\./, 'The payments above add up to the contract total.');
    }
    each(d.querySelectorAll('[data-payparas]'), function(box){ paintClauses(d, box, ed, nm); });
  }
  // Under the payment table: only the protective wording for each payment. The
  // due dates live in the table, so the contract can't say two different things.
  function paintClauses(d, box, ed, nm){
    if(box.getAttribute('data-payparas') !== 'linked'){
      var isMod = ed.mode === 'modular', h = '';
      ed.payments.forEach(function(p){
        var c = root.ZK.Schedule.clause(p.role, isMod ? 'modular' : ed.mode === 'custom' ? 'home' : 'kit');
        if(c) h += '<div data-pay="' + p.id + '">' + c + '</div>';
      });
      h += isMod ? '' : root.ZK.Schedule.clause('always', ed.mode === 'custom' ? 'home' : 'kit');
      box.innerHTML = h; if(ed.steel) steelWords(d, box); box.setAttribute('data-payparas', 'linked');
    }
    each(box.querySelectorAll('[data-pay]'), function(el){
      var i = ed.payments.map(function(p){ return p.id; }).indexOf(el.getAttribute('data-pay'));
      if(i < 0){ el.remove(); return; }
      each(el.querySelectorAll('[data-payname]'), function(s){ s.textContent = nm[i]; });
      each(el.querySelectorAll('[data-payno]'), function(s){ s.textContent = /^final payment/i.test(ed.payments[i].name) ? 'the Final Payment' : 'Payment ' + (i + 1); });
    });
  }

  // ------------------------------------------------------------------ html in and out
  function pack(d){
    var c = d.documentElement.cloneNode(true);
    each(c.querySelectorAll('[data-tool]'), function(e){ e.remove(); });
    each(c.querySelectorAll('[contenteditable]'), function(e){ e.removeAttribute('contenteditable'); });
    each(c.querySelectorAll('img'), function(i){ if(i.getAttribute('src') === root.ZIPKIT_LOGO) i.setAttribute('src', 'zk-logo'); });
    each(c.querySelectorAll('[data-photos]'), function(b){ b.style.backgroundImage = b.style.backgroundImage.indexOf('url(') !== -1 ? 'linear-gradient(135deg,#d85a30,#993c1d)' : b.style.backgroundImage; });
    return '<!DOCTYPE html>' + c.outerHTML;
  }
  function unpack(html){
    var d = clean(new DOMParser().parseFromString(html, 'text/html'));
    each(d.querySelectorAll('img[src="zk-logo"]'), function(i){ i.setAttribute('src', root.ZIPKIT_LOGO); });
    return '<!DOCTYPE html>' + d.documentElement.outerHTML;
  }
  var DOC_CSS = '@media screen{body{padding:14px 18px!important;outline:0}[data-num],[data-f],[data-total]{cursor:pointer}[data-num]:hover,[data-f]:hover,[data-total]:hover{outline:2px solid #d85a30;outline-offset:2px}'
    + '[data-f]{background:rgba(216,90,48,.14);border-radius:3px}p:hover,li:hover,td:hover{background:rgba(216,90,48,.06)}}'
    + '@media screen and (max-width:640px){table{table-layout:fixed;width:100%!important}td,th{word-break:break-word}img{max-width:100%;height:auto!important}div[style*="space-between"]{flex-wrap:wrap;gap:10px}}';
  function show(which){
    S.showing = which;
    var f = $('mk-frame');
    f.onload = function(){
      var d = frameDoc(), st = d.createElement('style'); st.setAttribute('data-tool', '1'); st.textContent = DOC_CSS; d.head.appendChild(st);
      each(d.querySelectorAll('[data-photos]'), function(box){
        var urls = []; try { urls = JSON.parse(box.getAttribute('data-photos')); } catch(e){}
        (function next(i){ if(i >= urls.length) return; var im = new Image(); im.onload = function(){ box.style.backgroundImage = 'url("' + urls[i] + '")'; }; im.onerror = function(){ next(i + 1); }; im.src = urls[i]; })(0);
      });
      if(locked()) return;
      d.body.contentEditable = 'true';
      each(d.querySelectorAll('[data-num],[data-f],[data-total],[data-payname],[data-payno]'), function(e){ e.contentEditable = 'false'; });
      d.addEventListener('input', touch);
      d.addEventListener('paste', function(ev){ ev.preventDefault(); d.execCommand('insertText', false, (ev.clipboardData || root.clipboardData).getData('text/plain')); });
      d.addEventListener('drop', function(ev){ ev.preventDefault(); });
      d.addEventListener('click', docClick);
      d.defaultView.addEventListener('scroll', hideRowBar);
    };
    f.srcdoc = unpack(S.ed.html[which]);
    hideRowBar();
    $('mk-tab-main').setAttribute('aria-pressed', which === 'main'); $('mk-tab-setservices').setAttribute('aria-pressed', which === 'setServices');
  }
  function docClick(ev){
    var f = ev.target.closest('[data-f]'), num = ev.target.closest('[data-num]'), tot = ev.target.closest('[data-total]');
    if(f) return jump('#ce-f-' + f.getAttribute('data-f'));
    if(num) return jump(num.getAttribute('data-num') === 'cost' ? '#ce-lines input' : '#ce-pays input');
    if(tot) return jump('#ce-lines input[data-l="amount"]');
    var tr = ev.target.closest('tr');
    if(tr) rowBar(tr); else hideRowBar();
  }
  function jump(sel){ hideRowBar(); var e = document.querySelector(sel); if(!e) return; var c = e.closest('.ce-card'); c.classList.remove('flash'); void c.offsetWidth; c.classList.add('flash'); e.scrollIntoView({ block:'center' }); e.focus(); if(e.select) e.select(); }

  // ------------------------------------------------------------------ add / remove / flip a line in any list
  var barRow = null;
  function hideRowBar(){ barRow = null; $('ce-rowbar').hidden = true; }
  function flipKind(tr){
    if(!tr) return '';
    var last = textOf(tr.cells[tr.cells.length - 1]);
    if(/^(NOT )?INCLUDED$/i.test(last)) return 'inc';
    if(tr.cells.length === 3 && ((textOf(tr.cells[1]) === 'X') !== (textOf(tr.cells[2]) === 'X'))) return 'x';
    return '';
  }
  function rowBar(tr){
    barRow = tr; var b = $('ce-rowbar'), r = tr.getBoundingClientRect(), f = $('mk-frame').getBoundingClientRect(), k = flipKind(tr);
    $('ce-flip').hidden = !k; $('ce-flip').textContent = k === 'x' ? 'Switch seller / buyer' : 'Switch included / not included';
    b.hidden = false; b.style.top = Math.max(f.top + 4, f.top + r.top - b.offsetHeight - 4) + 'px'; b.style.left = Math.max(8, Math.min(f.left + r.left, root.innerWidth - b.offsetWidth - 8)) + 'px';
  }
  function rowAct(what){
    var tr = barRow; if(!tr) return;
    if(what === 'del') { tr.remove(); hideRowBar(); }
    else if(what === 'add'){
      var n = tr.cloneNode(true); each(n.cells, function(c, i){ if(i === 0) c.textContent = 'New item (click to type)'; });
      tr.parentNode.insertBefore(n, tr.nextSibling);
      var d = frameDoc(), rg = d.createRange(), sel = d.getSelection(); d.body.focus(); rg.selectNodeContents(n.cells[0]); sel.removeAllRanges(); sel.addRange(rg); rowBar(n);
    } else if(flipKind(tr) === 'x'){ var a = tr.cells[1], b = tr.cells[2], h = a.textContent; a.textContent = b.textContent; b.textContent = h; a.style.fontWeight = b.style.fontWeight = '700'; a.style.textAlign = b.style.textAlign = 'center'; }
    else { var c = tr.cells[tr.cells.length - 1], not = /^NOT/i.test(textOf(c)); c.textContent = not ? 'INCLUDED' : 'NOT INCLUDED'; c.style.color = not ? '' : '#888'; }
    touch();
  }

  // ------------------------------------------------------------------ the panel
  function locked(){ return !!(S && S.row && S.row.config && S.row.config.signed_at); }
  function panel(){
    var ed = S.ed, dis = locked() ? ' disabled' : '', h = '';
    h += '<section class="ce-card"><h2>Price</h2><div id="ce-lines">' + ed.lines.map(function(l, i){
      return '<div class="ce-line"><input aria-label="What it is" data-l="label" data-i="' + i + '" value="' + esc(l.label) + '"' + dis + '><input aria-label="Price" class="ce-amt" data-l="amount" data-i="' + i + '" value="' + esc(boxAmount(l)) + '" inputmode="text"' + dis + '><button type="button" class="ce-x" data-act="line-del" data-i="' + i + '" aria-label="Remove ' + esc(l.label) + '"' + dis + '>×</button>'
        + '<input class="ce-note" aria-label="Note" data-l="note" data-i="' + i + '" value="' + esc(l.note || '') + '" placeholder="Note (optional)"' + dis + '></div>';
    }).join('') + '</div><button type="button" class="mk-btn sm" data-act="line-add"' + dis + '>+ Add a line</button><p class="ce-hint">Renaming a line never changes the price. $0 prints as Included. For a discount, type a minus: -500.</p><div class="ce-total"><span>Contract total</span><b id="ce-total"></b></div></section>';
    h += '<section class="ce-card"><h2>Payments</h2><div id="ce-pays">' + ed.payments.map(function(p, i){
      var last = i === ed.payments.length - 1;
      return '<div class="ce-pay"><div class="ce-pay-top"><b>' + (i + 1) + '</b><input aria-label="Payment name" data-p="name" data-i="' + i + '" value="' + esc(p.name) + '"' + dis + '><input class="ce-amt" aria-label="Amount" data-p="amount" data-i="' + i + '"' + (last ? ' readonly title="Always whatever is left"' : '') + dis + '><button type="button" class="ce-x" data-act="pay-del" data-i="' + i + '" aria-label="Remove payment"' + (ed.payments.length < 2 ? ' disabled' : dis) + '>×</button></div>'
        + '<textarea rows="2" aria-label="When it\'s due" data-p="when" data-i="' + i + '" placeholder="When is it due?"' + dis + '>' + esc(p.when) + '</textarea>'
        + '<div class="ce-pay-foot"><label><input type="checkbox" data-p="paid" data-i="' + i + '"' + (p.paid ? ' checked' : '') + dis + '> Already paid</label><span data-pinfo="' + i + '"></span>'
        + (i ? '<button type="button" class="ce-link" data-act="pay-up" data-i="' + i + '"' + dis + '>Move up</button>' : '') + '</div></div>';
    }).join('') + '</div><button type="button" class="mk-btn sm" data-act="pay-add"' + dis + '>+ Add a payment</button><p class="ce-hint">Type dollars (40000) or a percent (30%). The last payment is always the rest, so it always adds up.</p><p class="ce-bad" id="ce-paybad" role="alert" hidden></p></section>';
    h += '<section class="ce-card"><h2>Buyer &amp; home</h2>' + FIELDS.map(function(f){ return '<label class="ce-f" for="ce-f-' + f[0] + '">' + f[1] + '<input id="ce-f-' + f[0] + '" data-field="' + f[0] + '" value="' + esc(ed.fields[f[0]]) + '" autocomplete="off"' + dis + '></label>'; }).join('') + '<p class="ce-hint">Change it once here and it changes everywhere in the contract.</p></section>';
    $('ce-panel').innerHTML = h; numbers();
  }
  function numbers(){
    var ed = S.ed, am = amounts(ed), t = total(ed);
    $('ce-total').textContent = money(t);
    each(document.querySelectorAll('#ce-pays [data-p="amount"]'), function(e){ var i = +e.getAttribute('data-i'); if(e !== document.activeElement || e.readOnly) e.value = money(am[i]); });
    each(document.querySelectorAll('[data-pinfo]'), function(e){ var i = +e.getAttribute('data-pinfo'), p = ed.payments[i]; e.textContent = i === ed.payments.length - 1 ? 'the rest' : p.pct != null ? p.pct + '%' : ''; });
    var over = am[am.length - 1] < 0, bad = $('ce-paybad'); bad.hidden = !over;
    if(over) bad.textContent = 'These payments are ' + money(-am[am.length - 1]) + ' more than the contract total. Lower one of them.';
  }
  function onPanel(ev){
    var e = ev.target, ed = S.ed, i = +e.getAttribute('data-i'), k;
    if(e.hasAttribute('data-field')){ ed.fields[e.getAttribute('data-field')] = e.value; }
    else if((k = e.getAttribute('data-l'))){ ed.lines[i][k] = k === 'amount' ? parseMoney(e.value) : e.value; if(k === 'amount'){ ed.payTouched = true; if(ed.lines[i].open && !/not/i.test(e.value)){ delete ed.lines[i].open; ed.lines[i].note = ''; document.querySelector('[data-l="note"][data-i="' + i + '"]').value = ''; } } }
    else if((k = e.getAttribute('data-p'))){
      var p = ed.payments[i];
      if(k === 'paid') p.paid = e.checked;
      else if(k === 'amount'){ if(e.readOnly) return; delete p.pct; delete p.amt; if(/%/.test(e.value)) p.pct = parseMoney(e.value); else p.amt = parseMoney(e.value); }
      else p[k] = e.value;
      ed.payTouched = true;
    } else return;
    numbers(); repaint(); touch();
  }
  function onAct(ev){
    var b = ev.target.closest('[data-act]'); if(!b || locked()) return;
    var ed = S.ed, i = +b.getAttribute('data-i'), a = b.getAttribute('data-act'), focus = null;
    if(a === 'line-add'){ ed.lines.push({ id: uid(), label:'New item', amount:0, note:'' }); focus = '#ce-lines [data-l="label"][data-i="' + (ed.lines.length - 1) + '"]'; }
    if(a === 'line-del'){ ed.lines.splice(i, 1); ed.payTouched = true; }
    if(a === 'pay-add'){ var at = Math.max(0, ed.payments.length - 1), id = uid(); ed.payments.splice(at, 0, { id: id, key:'custom-' + id, role:'custom', name:'New payment', when:'', amt:0 }); ed.payTouched = true; focus = '#ce-pays [data-p="name"][data-i="' + at + '"]'; }
    if(a === 'pay-del' || a === 'pay-up'){
      var was = amounts(ed);           // keep every other payment's dollars where they are
      if(a === 'pay-del') ed.payments.splice(i, 1);
      else { ed.payments[ed.payments.length - 1].amt = was[was.length - 1]; delete ed.payments[ed.payments.length - 1].pct; var x = ed.payments[i]; ed.payments[i] = ed.payments[i - 1]; ed.payments[i - 1] = x; }
      ed.payTouched = true;
    }
    panel(); repaint(); touch();
    if(focus){ var f = document.querySelector(focus); f.focus(); f.select(); }
  }
  function repaint(){ var d = frameDoc(); if(d && d.body) paint(d, S.ed); 
    var other = S.showing === 'main' ? 'setServices' : 'main';
    if(S.ed.html[other]){ var o = new DOMParser().parseFromString(S.ed.html[other], 'text/html'); paint(o, S.ed); S.ed.html[other] = pack(o); } }

  // ------------------------------------------------------------------ saving (by itself)
  function say(t, bad){ var e = $('ce-saved'); e.textContent = t; e.className = bad ? 'bad' : ''; }
  function touch(){ dirty = true; say('Saving…'); clearTimeout(timer); timer = setTimeout(save, 900); }
  function rowData(){
    var ed = S.ed, cfg = clone(S.row.config || {}), t = total(ed), d = frameDoc();
    if(d && d.body && d.body.innerHTML.length > 500) ed.html[S.showing] = pack(d);
    cfg.editor = clone(ed);
    // Payments already invoiced stay billed the way they were.
    if(!(Array.isArray(S.row.invoices) && S.row.invoices.length)) cfg.payment_schedule = stages(ed);
    return { model: ed.fields.model || S.row.model, buyer_name: ed.fields.buyer || null, buyer_email: ed.fields.email || null, buyer_phone: ed.fields.phone || null,
      project_name: ed.fields.project || null, total: t, contract_amount: t, config: cfg };
  }
  async function save(){
    clearTimeout(timer);
    if(!dirty || !S || locked()) return true;
    if(saving){ timer = setTimeout(save, 400); return false; }
    saving = true; dirty = false;
    try { S.row = await root.zkQuotes.update(S.row.id, rowData()); if(!dirty) say('All changes saved'); return true; }
    catch(e){ console.error(e); dirty = true; say('Not saved. Check your internet. Trying again…', true); timer = setTimeout(save, 5000); return false; }
    finally { saving = false; }
  }
  async function saved(){ for(var i = 0; i < 40 && (dirty || saving); i++){ await save(); if(dirty || saving) await new Promise(function(r){ setTimeout(r, 150); }); } return !dirty; }

  // ------------------------------------------------------------------ opening
  function status(){
    var c = S.row.config || {}, lk = locked();
    root.zkMakeStatus('<b>' + esc(S.row.quote_number) + '</b> · ' + (lk ? 'Signed ' + root.zkMakeDate(c.signed_at) + '. The signed copy is kept as is.' : c.sent_at ? 'Sent ' + root.zkMakeDate(c.sent_at) + '. Waiting for the signed copy.' : 'Not sent yet.'));
    $('mk-sent').hidden = !!(c.sent_at || lk); $('mk-signed').hidden = lk; $('ce-version').hidden = !lk;
    $('ce-over').hidden = lk || !c.from_quote; $('ce-tip').hidden = lk; $('ce-tip').innerHTML = '<b>Click anything in the contract and type.</b> It saves by itself.' + (S.ed.note ? '<br><b>Heads up:</b> ' + esc(S.ed.note) : ''); if(lk) say('');
  }
  function open(row){
    S = { row: row, ed: clone(row.config.editor), showing:'main' };
    root.ZK_CONTRACT_ROW = row; dirty = false;
    document.body.classList.add('zk-make'); $('zk-make').hidden = false; $('mk-actions').hidden = false; $('ce-body').hidden = false;
    $('mk-tab-main').hidden = $('mk-tab-setservices').hidden = !S.ed.html.setServices;
    say('All changes saved'); status(); panel(); show('main');
  }
  async function print(){
    var am = amounts(S.ed); if(am[am.length - 1] < 0){ jump('#ce-pays input'); return; }
    await saved(); var w = $('mk-frame').contentWindow; w.focus(); w.print();
  }
  async function mark(what){
    if(!(await saved())) return;
    var cfg = clone(S.row.config), n = new Date(), iso = n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0') + '-' + String(n.getDate()).padStart(2, '0');
    cfg[what + '_at'] = iso; if(what === 'signed' && !cfg.sent_at) cfg.sent_at = iso;
    try { open(await root.zkQuotes.update(S.row.id, { config: cfg })); } catch(e){ say('Couldn\'t save that. Try again.', true); }
  }
  // A signed contract is never rewritten; changing it starts a new version.
  async function newVersion(){
    var r = S.row, d = rowData(), cfg = d.config; delete cfg.signed_at; delete cfg.sent_at; cfg.version_of = r.id; cfg.payment_schedule = stages(S.ed);
    try { var made = await root.zkQuotes.save(Object.assign(d, { product_kind: r.product_kind, brand: r.brand, units: r.units, quote_data: null, config: cfg })); location.href = '?open=' + encodeURIComponent(made.id); }
    catch(e){ say('Couldn\'t make a new version. Try again.', true); }
  }
  function startOver(){
    var b = $('ce-over');
    if(!b.classList.contains('sure')){ b.classList.add('sure'); b.textContent = 'Sure? This erases your changes'; setTimeout(function(){ b.classList.remove('sure'); b.textContent = 'Start over from the quote'; }, 5000); return; }
    clearTimeout(timer); dirty = false; location.href = '?fromQuote=' + encodeURIComponent(S.row.config.from_quote) + '&make=1&over=1';
  }

  document.addEventListener('DOMContentLoaded', function(){
    $('ce-panel').addEventListener('input', onPanel);
    $('ce-panel').addEventListener('click', onAct);
    $('ce-panel').addEventListener('focusout', function(e){ if(e.target.matches('[data-l="amount"]')) e.target.value = boxAmount(S.ed.lines[+e.target.getAttribute('data-i')]); setTimeout(numbers, 0); });
    $('ce-rowbar').addEventListener('mousedown', function(e){ e.preventDefault(); });
    $('ce-rowbar').addEventListener('click', function(e){ var b = e.target.closest('[data-row]'); if(b) rowAct(b.getAttribute('data-row')); });
  });
  root.addEventListener('beforeunload', function(e){ if(dirty || saving){ save(); e.preventDefault(); e.returnValue = ''; } });

  (root.ZK = root.ZK || {}).ContractEditor = { build: build, open: open, stages: stages, total: total, amounts: amounts, show: function(w){ if(!S.ed.html[w]) return; if(!locked()) S.ed.html[S.showing] = pack(frameDoc()); show(w); },
    print: print, mark: mark, newVersion: newVersion, startOver: startOver, state: function(){ return S; }, saved: saved };
})(window);

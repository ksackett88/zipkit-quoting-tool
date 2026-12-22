# Every contract type, clicked through in a real browser. Local test store only.
# Needs: pip install playwright, Google Chrome, and "python -m http.server 8765" running in the repo.
import re,json,sys
from playwright.sync_api import sync_playwright
B='http://localhost:8765/'
CASES={'kit':dict(t='shell',p='kolob',st='ID',o={'miles':'340','windows':'andersen_100','snow':'tier1'}),
'gallatin':dict(t='modular',p='gallatin',st='UT',o={'miles':'100','windows':'andersen_100_series'}),
'multi':dict(t='modular',p='gallatin',st='CO',u=5,o={'miles':'300'}),
'bridger_steel':dict(t='shell',p='bridger',st='TX',o={'frame':'steel','steelPrice':'98000','miles':'900'}),
'garage_steel':dict(t='garage',p='garage-2-car',st='UT',o={'frame':'steel','steelPrice':'31000','miles':'60'}),
'garage':dict(t='garage',p='garage-3-car',st='UT',o={'miles':'60'}),
'steel':dict(t='steel',st='TX',proj=dict(projectName='Shop',buildCost='148500',engineering='5200',sqft='2400'),o={'miles':'900','scope':'Red iron stairs & rails'}),
'custom':dict(t='custom',st='UT',proj=dict(projectName='The Della',buildCost='300000',engineering='9000',sqft='1800'),o={}),
'hangar':dict(t='hangar',p=None,st='UT',o={}),
'ridgeline':dict(t='modular',p='ridgeline',st='UT',u=2,o={'miles':'250'}),
'dakota':dict(t='modular',p='dakota',st='ID',u=3,o={'miles':'90'})}
bad=0
def ok(n,c,d=''):
    global bad
    if not c: bad+=1
    print(('PASS ' if c else 'FAIL ')+n,'' if c else d)
with sync_playwright() as pw:
    b=pw.chromium.launch(channel='chrome',args=['--no-sandbox'])
    for key,c in CASES.items():
        ctx=b.new_context(viewport={'width':1440,'height':950}); g=ctx.new_page(); errs=[]
        g.on('pageerror',lambda e:errs.append(str(e)[:200])); g.on('dialog',lambda d:d.accept())
        ctx.add_init_script("localStorage.setItem('zk-test-store','1')")
        g.goto(B+'quote.html'); g.wait_for_selector('[data-cust=name]'); g.wait_for_timeout(500)
        g.fill('[data-cust=name]','Pat <b>Buyer</b>'); g.fill('[data-cust=city]','Town'); g.locator('[data-cust=state]').select_option(c['st'])
        g.click('[data-next=product]')
        if c['t']=='steel': g.click('[data-type=custom]')
        if c['t']!='shell': g.click(f"[data-type={c['t']}]")
        if 'proj' in c:
            for k,v in c['proj'].items(): g.fill(f'[data-key={k}]',v)
            g.click('[data-next=options]')
        else: g.locator(f"[data-product={c['p']}]" if c['p'] else '[data-product]').first.click()
        g.wait_for_timeout(200); g.evaluate("document.querySelectorAll('details').forEach(d=>d.open=true)")
        if c.get('u'): g.fill('[data-key=units]',str(c['u']))
        for k,v in c['o'].items():
            e=g.locator(f'[data-key={k}]')
            if e.first.get_attribute('data-kind')=='choice': g.locator(f'[data-key={k}][value={v}]').check(force=True)
            elif e.first.get_attribute('data-kind')=='select': e.select_option(v)
            else: e.fill(v)
        g.click('[data-next=review]'); g.wait_for_timeout(200)
        want=g.evaluate("(()=>{var r=ZK.Flow.result();return r.contract+(ZK.Flow.state.cfg.type==='modular'?0:(r.quote.engineering||0)-(r.promoCredit||0))})()")
        g.click('button[data-contract]')
        def ready():
            g.wait_for_url('**Generator**'); 
            g.wait_for_function("(window.ZK&&ZK.ContractEditor.state()&&document.getElementById('mk-frame').contentDocument.querySelector('[data-num=cost]'))||document.getElementById('mk-status').className.includes('bad')",timeout=20000); g.wait_for_timeout(300)
        ready()
        doc=lambda: re.sub(r'\s+',' ',g.frame_locator('#mk-frame').locator('body').inner_text())
        E=lambda js:g.evaluate(js)
        tot=lambda:E("ZK.ContractEditor.total(ZK.ContractEditor.state().ed)")
        n=lambda s:key+': '+s
        ok(n('opens, total matches quote'),abs(tot()-want)<1,f'{tot()} vs {want} {g.inner_text("#mk-status")}')
        ok(n('no leftover adjustment line'),not E("ZK.ContractEditor.state().ed.lines.some(l=>l.label=='Price adjustment')"),E("JSON.stringify(ZK.ContractEditor.state().ed.lines)"))
        if key=='gallatin':
            d=doc(); ok(n('Andersen prints, Cascade gone'),'Andersen' in d and 'Cascade' not in d); 
        if key in('gallatin','multi'):
            ok(n('set is included, no +10% crew charge'),'Crane set onto the foundation X' in doc() and not E("ZK.ContractEditor.state().ed.lines.some(l=>/assembly/i.test(l.label))"))
        if 'steel' in key:
            d0=doc(); ok(n('steel contract: says steel, no lumber'),'steel' in d0.lower() and 'lumber' not in d0.lower())
            if key!='steel': ok(n('typed steel price is the kit price'),(98000 if 'bridger' in key else 31000) in E("ZK.ContractEditor.state().ed.lines.map(l=>l.amount)") and '(steel)' in d0)
        if key=='steel': ok(n('scope from quote prints'),'Red iron stairs & rails' in doc())
        ok(n('no raw tokens'),'\u27e6' not in doc() and '{{' not in doc() and '@@' not in doc())

        # price untouched by wording
        t0=tot(); g.locator('[data-l=label]').first.fill('Renamed thing'); g.locator('[data-l=note]').first.fill('black windows'); 
        ok(n('rename keeps price'),tot()==t0 and 'Renamed thing' in doc() and 'black windows' in doc())
        # fields
        g.fill('#ce-f-sqft','777'); g.fill('#ce-f-model','Big One'); g.fill('#ce-f-buyerAddr','9 New Rd')
        d=doc(); ok(n('size/model/address everywhere'),'777' in d and 'Big One' in d and '9 New Rd' in d)
        # payments
        a=g.locator('[data-p=amount]'); a.nth(0).fill('10,000'); a.nth(1).fill('25%'); a.nth(1).blur()
        g.locator('[data-p=name]').nth(1).fill('Roof On'); g.locator('[data-p=when]').nth(1).fill('Due when the roof is on.')
        s=E("ZK.ContractEditor.amounts(ZK.ContractEditor.state().ed)"); d=doc()
        ok(n('payments add up'),abs(sum(s)-tot())<0.01 and s[0]==10000,str(s)); ok(n('payment edits print'),'Roof On' in d and 'Due when the roof is on.' in d and '$10,000' in d)
        if 'steel' in key: ok(n('still no lumber after payment edits'),'lumber' not in d.lower())
        ok(n('no stale due wording'),'Due upon completion of framing' not in d and 'Within ten (10) calendar days of Seller' not in d.split('Due when the roof is on.')[-1][:60] and '45% / 45%' not in d)
        g.click('[data-act=pay-add]'); g.keyboard.type('Extra step'); g.locator('[data-act=pay-del]').nth(0).click()
        s=E("ZK.ContractEditor.amounts(ZK.ContractEditor.state().ed)"); ok(n('add/remove payment still adds up'),abs(sum(s)-tot())<0.01 and 'Extra step' in doc(),str(s))
        g.locator('[data-l=amount]').first.fill('200000'); g.locator('[data-l=amount]').first.blur(); s=E("ZK.ContractEditor.amounts(ZK.ContractEditor.state().ed)")
        ok(n('price change flows'),abs(sum(s)-tot())<0.01 and f"${round(tot()):,}" in doc(),str((s,tot())))
        # free typing + list rows
        fr=g.frame_locator('#mk-frame'); para=fr.locator('p',has_text='legally binding').first if fr.locator('p',has_text='legally binding').count() else fr.locator('div',has_text='legally binding agreement').last
        para.click(); g.keyboard.press('End'); g.keyboard.type(' ZQTYPED ')
        ok(n('type anywhere'),'ZQTYPED' in doc())
        row=fr.locator('tr',has_text='Drywall' if c['t']!='modular' else 'Crane set').last; row.locator('td').first.click(); before=row.inner_text()
        g.click('#ce-flip'); ok(n('flip a scope line'),row.inner_text()!=before,before)
        g.click('[data-row=add]'); g.keyboard.type('Hot tub pad'); ok(n('add a scope line'),'Hot tub pad' in doc()); 
        g.wait_for_function("document.getElementById('ce-saved').textContent==='All changes saved'",timeout=8000)
        d1=doc(); t1=tot(); rid=E("ZK.ContractEditor.state().row.id")
        g.goto(B+'ZipKit_Contract_Generator.html?open='+rid); ready()
        ok(n('reopen identical'),doc()==d1 and tot()==t1,'')
        if doc()!=d1:
            x,y=d1,doc(); i=next((i for i in range(min(len(x),len(y))) if x[i]!=y[i]),-1); print('   ',x[i-60:i+80],'|||',y[i-60:i+80])
        r=E(f"zkQuotes.get('{rid}')"); ok(n('portal billing matches'),abs(sum(z['amount'] for z in r['config']['payment_schedule'])-t1)<0.01 and r['contract_amount']==t1)
        # reopening from quote opens same contract
        g.goto(B+'quote.html?open='+r['config']['from_quote']+'&step=contract'); ready()
        ok(n('portal -> contract keeps edits'),'Hot tub pad' in doc() and E("ZK.ContractEditor.state().row.id")==rid)
        g.click('#mk-signed'); g.wait_for_timeout(500)
        ok(n('signed copy locked'),E("document.getElementById('mk-frame').contentDocument.body.contentEditable")!='true' and g.locator('#ce-panel input:not([disabled])').count()==0)
        g.click('#ce-version'); g.wait_for_timeout(1500); ready()
        ok(n('new version editable, original kept'),E("ZK.ContractEditor.state().row.id")!=rid and 'Hot tub pad' in doc() and g.locator('#ce-panel input:not([disabled])').count()>3)
        # contract saved before this change
        E(f"(async()=>{{var r=await zkQuotes.get('{rid}');var c=r.config;delete c.editor;delete c.signed_at;delete c.from_quote;await zkQuotes.update(r.id,{{config:c,total:133540,contract_amount:133540}})}})()")
        g.goto(B+'ZipKit_Contract_Generator.html?open='+rid); ready(); ok(n('older contract keeps its saved price'),tot()==133540 and '$133,540' in doc(),str(tot()))
        ok(n('no script errors'),not errs,str(errs)); ctx.close()
    b.close()
print('FAILS',bad)
sys.exit(1 if bad else 0)

"""Independent browser acceptance suite. Python 3 + Playwright + Chromium."""
import json,os,tempfile,threading,http.server,functools,pathlib,sys
from playwright.sync_api import sync_playwright
root=pathlib.Path(__file__).resolve().parents[2]
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*a): pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(root)))
threading.Thread(target=server.serve_forever,daemon=True).start()
url='http://127.0.0.1:%s/index.html'%server.server_port
errors=[];results=[];out=os.environ.get('ACCEPTANCE_DIR')
if out:pathlib.Path(out).mkdir(exist_ok=True,parents=True)
def ck(label,condition,detail=None):
 if not condition:raise AssertionError((label,detail))
 print('PASS',label,str(detail or '')[:150],flush=True)
 results.append({'name':label,'detail':detail})
def pic(p,name):
 if out:p.screenshot(path=out+'/'+name+'.png')
def setup(p):
 p.set_default_timeout(3800)
 p.on('dialog',lambda d:d.accept())
 p.on('pageerror',lambda e:errors.append(str(e)))
 p.on('console',lambda m:errors.append(m.text) if m.type=='error' else None)
 p.on('response',lambda r:errors.append(str(r.status)+' '+r.url) if r.status>=400 else None)
def nav(p,mode):
 if p.locator('#menuBtn').is_visible():p.locator('#menuBtn').click()
 p.locator('[data-mode="'+mode+'"]').click()
def a(p,key):return p.locator('[data-act="'+key+'"]').first
def b(p,key):return p.locator('[data-e64="'+key+'"]').first
def data(p):return p.evaluate('JSON.parse(localStorage["m1trainer.v3"])')
def session(p):return p.evaluate('M1Exam64.getActiveSession()')
def download(p):
 nav(p,'progress')
 with p.expect_download() as w:a(p,'export').click()
 return json.loads(w.value.path().read_text())
def upload(p,s):
 p.locator('#importFile').set_input_files({'name':'progress.json','mimeType':'application/json','buffer':json.dumps(s).encode()})
 p.wait_for_function("document.querySelector('#banner').innerText.includes('восстановлен')")
def overflow(p):
 return p.evaluate('document.documentElement.scrollWidth-innerWidth')
diff='[data-act=mark][data-v=difficult]'
def marked(p,id):return p.evaluate('id=>M1Progress.isDifficult(id)',id)
def main(w):
 browser=w.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,args=['--no-sandbox','--disable-gpu'])
 print('Chromium',browser.version)
 ctx=browser.new_context(viewport={'width':390,'height':844},has_touch=True)
 ctx.on('page',setup)
 p=ctx.new_page();p.goto(url)
 ck('First learn card',p.locator(diff).is_visible() and len(data(p)['studyLog'])==1 and not data(p)['log'])
 pic(p,'learn390')
 ck('Mobile answer label below text',p.locator('.opt.correct').first.evaluate('e=>e.querySelector(".mark").getBoundingClientRect().top>=e.children[1].getBoundingClientRect().bottom-1'))
 p.locator(diff).tap()
 a(p,'mark').first.wait_for()
 p.locator('[data-v=review]').click()
 s=data(p);one=s['studyLog'][0]['id']
 ck('Independent review and difficult marks',marked(p,one) and s['stats'][one]['review'] and s['stats'][one]['difficultAt']>0)
 ck('Review count in selector','(1)' in p.locator('option[value=review]').inner_text())
 a(p,'next').click();p.locator(diff).click()
 two=p.locator(diff).get_attribute('data-id')
 p.reload()
 ck('Learn resume',two==p.locator(diff).get_attribute('data-id') and len(data(p)['studyLog'])==2)
 nav(p,'practice')
 p.locator('#scope').select_option('sec:motorcycle')
 card=p.locator(diff);id=card.get_attribute('data-id')
 if marked(p,id):card.click()
 ck('Difficult button before answering',card.is_visible() and card.bounding_box()['height']>=43)
 ctx.set_offline(True)
 card.click();ck('Offline after initial load',marked(p,id))
 ctx.set_offline(False)
 wrong=p.evaluate('''() => {let t=JSON.parse(localStorage["m1trainer.v3"]).pr;return t.order.findIndex(v=>v!==M1_QUESTIONS.find(q=>q.id===t.id).correct)}''')
 p.locator('[data-act=pick][data-v="%d"]'%wrong).click()
 ck('Explanation, misconception and source after answer','Частое заблуждение' in p.locator('.expl').inner_text() and p.locator('.src').is_visible())
 card.click();ck('Remove mark after answering',not marked(p,id))
 card.click();p.reload()
 st=data(p)
 ck('Practice resume, one log, wrong timestamp',st['pr']['done'] and st['pr']['id']==id and marked(p,id) and len(st['log'])==1 and st['stats'][id]['lastWrongAt']==st['log'][0]['time'])
 pic(p,'practice390')
 nav(p,'progress')
 ck('Nonzero error, due and history counters',p.locator('.stat').filter(has_text='Активных ошибок').locator('strong').inner_text()=='1' and p.locator('.stat').filter(has_text='Повторить сегодня').locator('strong').inner_text()=='1')
 nav(p,'mistakes')
 total=p.evaluate('M1Progress.difficultCount()')
 ck('Every mark has a review card',total>=2 and p.locator(diff).count()>=total,total)
 a(p,'difficult-learn').click()
 ids=set()
 for i in range(total):
  ids.add(p.locator(diff).get_attribute('data-id'))
  assert 'Частое заблуждение' in p.locator('.expl').inner_text() and p.locator('.src').is_visible()
  if i<total-1:a(p,'next').click()
 ck('Learn all marked',ids=={k for k,t in st['stats'].items() if t.get('mark')=='difficult'},sorted(ids))
 nav(p,'mistakes');a(p,'difficult-practice').click()
 tested=set()
 for i in range(total):
  tested.add(p.locator(diff).get_attribute('data-id'))
  a(p,'pick').click()
  if i==0:p.reload();assert a(p,'pnext').is_visible()
  assert 'Частое заблуждение' in p.locator('.expl').inner_text()
  a(p,'pnext').click()
 ck('Complete difficult round and reload',tested==ids and a(p,'again').is_visible())
 a(p,'again').click();ck('Repeat round',a(p,'pick').is_visible())
 nav(p,'mistakes');p.locator(diff).first.click()
 ck('Remove from list',p.evaluate('M1Progress.difficultCount()')==total-1)
 nav(p,'exam');a(p,'exam-start').click();a(p,'exam-pick').click();a(p,'exam-next').click();p.reload()
 ck('Ordinary exam resume',data(p)['exam']['i']==1 and len(data(p)['exam']['ans'])==1)
 a(p,'exam-prev').click();a(p,'exam-restart').click();a(p,'exam-confirm').click()
 ck('Interrupted ordinary exam',len(data(p)['examHistory'])==1 and data(p)['examHistory'][0]['answered']==1)
 a(p,'exam-pick').click();a(p,'exam-submit').click()
 old_exam=data(p)['exam']
 attempts=[e for e in data(p)['log'] if e['mode']=='exam']
 ck('Ordinary selection time / skipped without invented times',len(attempts)==10 and all((e['answeredAt'] is None) if e['skipped'] else (0<e['answeredAt']==old_exam['answerTimes'][e['id']]<=e['time']) for e in attempts))
 ck('Ordinary review contains 10 flags',p.locator(diff).count()==10,p.locator(diff).count())
 review=p.locator(diff).nth(6);rid=review.get_attribute('data-id')
 review.scroll_into_view_if_needed();p.wait_for_timeout(100)
 y=p.evaluate('scrollY');old=marked(p,rid);review.click();p.wait_for_timeout(120)
 new=p.evaluate('scrollY')
 ck('Ordinary toggle with nonzero scroll',y>100 and abs(y-new)<3 and marked(p,rid)!=old,[y,new])
 nh=len(data(p)['log']);p.reload()
 ck('Ordinary no double counting',len(data(p)['log'])==nh and len(data(p)['examHistory'])==2)
 nav(p,'exam64')
 if not b(p,'bysec').is_checked():b(p,'bysec').check()
 b(p,'new').click();b(p,'pick').click();b(p,'next').click()
 snap=session(p);p.reload();b(p,'resume').click()
 ck('64 exact reload state',session(p)==snap)
 b(p,'new').click();ex=session(p)
 ck('64 order and interruption',[ex['sectionOf'][k] for k in ex['order']]==['signs']*20+['rules']*20+['motorcycle']*24 and data(p)['examHistory'][-1]['abandoned'])
 for n in [1,20,21,40,41,64]:
  p.locator('#e64Num').fill(str(n));p.locator('#e64Num').press('Enter')
  assert session(p)['cursor']==n-1
  assert overflow(p)<=0
  if n in [1,21,41]:
   p.evaluate("scrollTo(0,0)");pic(p,'section'+str(n))
  b(p,'pick').click()
 ck('Visible sections / six boundary questions',len(session(p)['answers'])==6)
 b(p,'submit').click()
 entries=[e for e in data(p)['log'] if e['mode']=='exam64']
 times=session(p)['answerTimes']
 ck('Exam64 retains selection times',len(entries)==64 and len(times)==6 and all((e['answeredAt'] is None) if e['skipped'] else (0<e['answeredAt']==times[e['id']]<=e['time']) for e in entries))
 ck('64 post-exam flags and sources',p.locator('[data-e64=diff]').count()==64 and p.locator('.expl').count()>=64 and p.locator('#stage .src').count()>=64)
 btn=p.locator('[data-e64=diff]').nth(23)
 rid=btn.get_attribute('data-v');old=marked(p,rid)
 btn.scroll_into_view_if_needed();p.wait_for_timeout(150);y=p.evaluate('scrollY')
 btn.click();p.wait_for_timeout(140);new=p.evaluate('scrollY')
 ck('64 toggle with nonzero scroll',y>100 and abs(new-y)<3 and marked(p,rid)!=old,[y,new])
 if old:btn.click()
 p.reload();b(p,'review').click()
 ck('64 review reload retains mark and no rescore',marked(p,rid) and len(data(p)['log'])==nh+64)
 b(p,'open-diff').click()
 ck('64 review opens difficult practice',data(p)['ui']['scope']=='difficult' and a(p,'pick').is_visible())
 nav(p,'exam64');b(p,'new').click();b(p,'pick').click();b(p,'next').click()
 payload=download(p)
 ck('History order and outcomes',[x['abandoned'] for x in payload['data']['examHistory']]==[True,False,True,False] and [x['abandoned'] for x in payload['exam64History']]==[False,True] and payload['exam64History'][0]['skipped']==58)
 a(p,'reset-all').click();ck('Full reset',not data(p)['stats'] and not session(p))
 upload(p,payload);after=download(p)
 for k in ['examHistory','stats','log','studyLog','drills','exam64Recorded']:
  ck('Roundtrip '+k,after['data'][k]==payload['data'][k])
 ck('Roundtrip 64 live + history',after['exam64']==payload['exam64'] and after['exam64History']==payload['exam64History'])
 nav(p,'learn');p.locator('#scope').select_option('all')
 t=ctx.new_page();t.goto(url+'#practice');t.wait_for_timeout(220)
 r= p.locator(diff).get_attribute('data-id');before=marked(p,r)
 p.locator(diff).click()
 t.wait_for_function('([id,old])=>M1Progress.isDifficult(id)!==old',arg=[r,before])
 rev=data(t)['_rev'];t.wait_for_timeout(500)
 ck('Two tabs, no echo writes, diff mark',rev==data(t)['_rev'] and t.evaluate('M1Progress.mode()')=='practice' and p.evaluate('M1Progress.mode()')=='learn',rev)
 t.evaluate('id=>M1Progress.toggleDifficult(id)',r)
 p.wait_for_function('([id,old])=>M1Progress.isDifficult(id)===old',arg=[r,before])
 p.wait_for_timeout(350)
 ck('Reverse sync, no echo',data(p)['_rev']==rev+1)
 nav(t,'practice');t.locator('#scope').select_option('all')
 if a(t,'pnext').is_visible():a(t,'pnext').click()
 count=data(t)['session']['n']
 a(t,'pick').click()
 p.wait_for_timeout(220)
 p.locator(diff).click()
 ck('Saving a flag in a second tab keeps the practice counter',data(p)['session']['n']==count+1)
 t.close()
 nav(p,'progress')
 raw=p.evaluate('()=>[localStorage["m1trainer.v3"],localStorage[M1Exam64.KEY],localStorage[M1Exam64.HIST]]')
 p.evaluate('''()=>{const set=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==="m1trainer.v3")throw new DOMException("Test","QuotaExceededError");set.call(this,k,v)}}''')
 a(p,'reset-all').click()
 ck('Simulated quota failure, reset rollback',raw==p.evaluate('()=>[localStorage["m1trainer.v3"],localStorage[M1Exam64.KEY],localStorage[M1Exam64.HIST]]'))
 p.evaluate('''d=>{try{M1Progress.importFromJsonText(JSON.stringify({...d,exam64:null,exam64History:[]}))}catch(e){window.importError=e.message}}''',payload)
 ck('Simulated quota failure, import rollback',p.evaluate('!!window.importError') and raw==p.evaluate('()=>[localStorage["m1trainer.v3"],localStorage[M1Exam64.KEY],localStorage[M1Exam64.HIST]]'))
 p.reload()
 sig=p.evaluate('''async ()=>{let items=[...M1_SIGNS.map(s=>s.img||'assets/signs/'+s.id+'.jpg'),...new Set(M1_LESSONS.map(l=>l.diagram))];for(let src of items){let img=new Image();img.src=src;await img.decode();if(!img.naturalWidth)throw Error(src)}return items.length}''')
 ck('Decode all signs + diagrams',sig>=117,sig)
 svgs=[f.relative_to(root).as_posix() for f in sorted(root.glob('assets/**/*.svg'))]
 check=p.evaluate('''async files=>{let fails=[],labels=0;for(let file of files){
 let host=document.createElement("div");host.style="position:absolute;left:0;top:0;width:390px;visibility:hidden";document.body.append(host);
 host.innerHTML=await (await fetch(file)).text();let svg=host.querySelector("svg");await document.fonts.ready;
 let b=svg.viewBox.baseVal,r=svg.getScreenCTM().inverse();
 for(let e of svg.querySelectorAll('text,tspan')){
 let rect=e.getBBox(),m=r.multiply(e.getScreenCTM());labels++;
 for(let x of [rect.x,rect.x+rect.width])for(let y of [rect.y,rect.y+rect.height]){
 let pt=new DOMPoint(x,y).matrixTransform(m);
 if(pt.x<b.x-.25||pt.y<b.y-.25||pt.x>b.x+b.width+.25||pt.y>b.y+b.height+.25)fails.push([file,e.textContent,pt.x,pt.y]);
 }}host.remove()}return {labels,files:files.length,fails}}''',svgs)
 ck('SVG transformed text getBBox',not check['fails'],check)
 for width,height in [(320,680),(360,800),(390,844),(430,932),(440,956),(844,390),(1024,768),(1366,768),(1920,1080)]:
  p.set_viewport_size({'width':width,'height':height});p.wait_for_timeout(80)
  report={}
  for mode in ['learn','practice','mistakes','exam','exam64','signs','lessons','progress']:
   nav(p,mode);report[mode]=overflow(p)
   if mode=='exam64':
    b(p,'resume').click();report['64.active']=overflow(p)
    if width==1366:pic(p,'exam1366')
  ck('No horizontal overflow %sx%s'%(width,height),max(report.values())<=0,report)
 ctx.close()
 blocked=browser.new_context()
 blocked.on('page',setup)
 blocked.add_init_script("Object.defineProperty(window,'localStorage',{get(){throw new DOMException('blocked','SecurityError')}})")
 p=blocked.new_page();p.goto(url);p.locator(diff).click()
 target=p.locator(diff).get_attribute('data-id')
 ck('Blocked warning', 'недоступно' in p.locator('#banner').inner_text())
 nav(p,'exam64');b(p,'new').click();b(p,'pick').click();b(p,'next').click()
 payload=download(p);a(p,'reset-all').click();upload(p,payload)
 ck('Blocked memory roundtrip',session(p)==payload['exam64'] and session(p)['cursor']==1 and marked(p,target))
 complete=browser.new_context(viewport={'width':360,'height':800},has_touch=True)
 complete.on('page',setup)
 p=complete.new_page();p.goto(url)
 # The actual DOM is exercised. Comparing display with the supplied key checks rendering, not the law.
 rowcheck="""async mode=>{
   const key='m1trainer.v3', ids=[], marks=[], $=selector=>document.querySelector('#stage '+selector);
   for(let i=0;i<M1_QUESTIONS.length;i++){
     const q=M1_QUESTIONS[i], flag=$('[data-v=difficult]');
     function expect(truth,what){if(!truth)throw new Error(q.id+' '+mode+' '+what)}
     expect($('.q').textContent===q.q,'prompt');expect(flag?.dataset.id===q.id && flag.getBoundingClientRect().height>=43,'flag');
     const choices=[...document.querySelectorAll('#stage .opt')];
     const labels=choices.map(o=>o.children[1].textContent);
     expect(labels.length===4 && q.options.every(opt=>labels.includes(opt)),'four options');
     if(mode==='practice'){
       expect(!$('.correct'),'no hints before click');
       expect(!!$('.signbox img')===(!!q.signId&&!q.hideSignImage),'image visibility');
       if(i%17===0){flag.click();marks.push(q.id)}
       [...document.querySelectorAll('#stage .opt')].find(el=>el.children[1].textContent===q.options[q.correct]).click();
     }
     const right=$('.opt.correct');
     expect(right && right.children[1].textContent===q.options[q.correct],'correct shown');
     expect(document.querySelectorAll('#stage .opt.correct').length===1,'one correct');
     expect($('.expl').textContent.includes(q.explanation)&&$('.expl').textContent.includes(q.misconception),'explanation');
     expect($('.src').textContent.includes(q.source),'source');
     expect(!!$('.signbox img')===!!q.signId,'reveal');
     expect(document.documentElement.scrollWidth<=innerWidth,'no overflow');
     if(mode==='practice'){
       const s=JSON.parse(localStorage.getItem(key));
       expect(s.pr.done && s.pr.ok && s.stats[q.id].c===1 && s.log.length===i+1 && s.log.at(-1).id===q.id,'score/log');
       expect($('[data-v=difficult]').dataset.id===q.id,'flag after');
       $('[data-act=pnext]').click();
     }else if(i<M1_QUESTIONS.length-1)$('[data-act=next]').click();
     ids.push(q.id);
     if(i%18===0)await new Promise(r=>setTimeout(r,0));
   }
   return {ids,marks};
 }"""
 first=p.evaluate(rowcheck,'learn');p.reload()
 ck('Entire Learn bank, prompt/4 options/key/explanation/source/width, reload',len(set(first['ids']))==455 and [x['id']for x in data(p)['studyLog']]==first['ids'],len(first['ids']))
 nav(p,'practice')
 second=p.evaluate(rowcheck,'practice');p.reload()
 whole=data(p)
 ck('Entire Practice bank, hidden images,4 options, key, 455 logs in order and reload',first['ids']==second['ids']==[x['id']for x in whole['log']] and whole['session']=={'n':455,'ok':455},whole['session'])
 nav(p,'mistakes')
 flags=p.locator(diff).evaluate_all('elements=>elements.map(e=>e.dataset.id)')
 ck('All periodic marks reachable from mistakes after 455 questions',set(flags)==set(second['marks']),len(flags))
 complete.close()
 ck('Zero console/page/HTTP errors',not errors,errors)
 if out:(pathlib.Path(out)/'playwright.json').write_text(json.dumps({'engine':browser.version,'passed':len(results),'results':results,'errors':errors},indent=2,ensure_ascii=False))
 browser.close()
try:
 with sync_playwright() as w:main(w)
finally:server.shutdown();print('Errors',errors)

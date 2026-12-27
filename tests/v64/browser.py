import asyncio,json,threading,os, functools, contextlib, http.server
from playwright.async_api import async_playwright
from pathlib import Path
BASE=Path(__file__).resolve().parents[2]
class Quiet(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(BASE)));threading.Thread(target=server.serve_forever,daemon=True).start()
URL=f'http://127.0.0.1:{server.server_port}/'
async def main():
 results=[];errors=[]
 async with async_playwright() as p:
  b=await p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),headless=True,args=['--no-sandbox'])
  for w,h in [(390,844),(440,956),(844,390),(1280,900)]:
   page=await b.new_page(viewport={'width':w,'height':h});page.on('pageerror',lambda err:errors.append(str(err)))
   await page.goto(URL); await page.wait_for_selector('#stage .card')
   async def nav(mode):
    if await page.locator('#menuBtn').is_visible():
     await page.locator('#menuBtn').click()
    await page.locator(f'nav button[data-mode="{mode}"]').click()
    await page.wait_for_timeout(40)
   def chk(name,ok):
    results.append({'viewport':f'{w}x{h}','check':name,'pass':bool(ok)})
   chk('all scripts',await page.evaluate('window.M1_QUESTIONS.length===368 && window.M1_SIGNS.length===74 && window.M1_LESSONS.length===18'))
   chk('header compact desktop/mobile',await page.locator('header').evaluate('(el)=>el.getBoundingClientRect().height') < (120 if w<720 or h<=500 else 200))
   chk('no horizontal overflow',await page.evaluate('document.documentElement.scrollWidth<=innerWidth'))
   for mode in ['learn','practice','exam','mistakes','signs','progress','lessons','exam64']:
    try:
     await nav(mode)
     chk(mode+' renders',len(await page.locator('#stage').inner_text())>20)
     chk(mode+' no missing images',await page.evaluate("Array.from(document.querySelectorAll('#stage img')).every(i=>i.complete&&i.naturalWidth>0)"))
    except Exception as ex:chk(mode+' renders',False);errors.append(str(ex))
   try:
    await page.locator('[data-e64="new"]').click()
    chk('64 nav',await page.locator('[data-e64="goto"]').count()==64)
    await page.locator('[data-e64="pick"]').first.click()
    await page.locator('[data-e64="next"]').click()
    await page.reload();await page.wait_for_timeout(50)
    await nav('exam64');await page.locator('[data-e64="resume"]').click()
    chk('restored position + answer',await page.evaluate("JSON.parse(localStorage.getItem('m1trainer.v63.exam64.session')).cursor===1 && Object.keys(JSON.parse(localStorage.getItem('m1trainer.v63.exam64.session')).answers).length===1"))
    if w==390:
     # complete every answer through real DOM using the persisted permutations and bank
     for i in range(64):
      await page.locator("details.jump summary").click()
      await page.locator(f'[data-e64="goto"][data-v="{i}"]').click()
      idx=await page.evaluate("""()=>{let s=JSON.parse(localStorage.getItem('m1trainer.v63.exam64.session')),id=s.order[s.cursor],q=M1_QUESTIONS.find(q=>q.id===id);return s.perms[id].indexOf(q.correct)}""")
      await page.locator(f'[data-e64="pick"][data-v="{idx}"]').click()
     page.on('dialog',lambda d: asyncio.create_task(d.accept()))
     await page.locator('[data-e64="submit"]').click()
     chk('64/64 real browser score', '64 из 64' in await page.locator('#stage').inner_text())
     chk('64 review items',await page.locator('#stage .src').count()==128)
     chk('exam64 recorded in progress',await page.evaluate("(()=>{let s=JSON.parse(localStorage.getItem('m1trainer.v3'));return s.examHistory.filter(e=>e.mode==='exam64').length===1 && Object.values(s.stats).reduce((n,q)=>n+q.c,0)===64})()"))
     await nav('progress')
     chk('progress shows completed simulation','Завершённых симуляций' in await page.locator('#stage').inner_text())
     await nav('exam64');await page.locator('[data-e64=review]').click()
     chk('review idempotent',await page.evaluate("JSON.parse(localStorage.getItem('m1trainer.v3')).examHistory.filter(e=>e.mode==='exam64').length===1"))
     await page.reload(); await nav('exam64');await page.locator('[data-e64=review]').click()
     chk('reload review idempotent',await page.evaluate("JSON.parse(localStorage.getItem('m1trainer.v3')).examHistory.filter(e=>e.mode==='exam64').length===1"))
    chk('no horizontal overflow exam',await page.evaluate('document.documentElement.scrollWidth<=innerWidth'))
   except Exception as ex:chk('exam workflow',False);errors.append(str(ex))
   await page.close()
  await b.close()
 print(json.dumps({'passed':sum(r['pass'] for r in results),'total':len(results),'failed':[r for r in results if not r['pass']],'errors':errors,'details':results},ensure_ascii=False,indent=2))
asyncio.run(main())
server.shutdown()

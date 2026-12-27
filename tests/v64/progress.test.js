const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'../..'),files=['questions.js','signs.js','lessons.js','app.js'],E=require('../../exam64.js');
function run(initial={}){
 const map=new Map(Object.entries(initial)),els=new Map(),events={};
 const localStorage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,String(v))};
 const element=()=>({innerHTML:'',value:'',style:{setProperty(){}},classList:{toggle(){},add(){},remove(){}},dataset:{},textContent:''});
 const doc={querySelector:s=>{if(!els.has(s))els.set(s,element());return els.get(s)},querySelectorAll:()=>[],addEventListener:(n,fn)=>{events[n]=fn},documentElement:element(),body:element()};
 const w={confirm:()=>true};const ctx={window:w,document:doc,localStorage,console,Date,Math,Set,Map};
 for(const f of files)vm.runInNewContext(fs.readFileSync(path.join(root,f),'utf8'),ctx,{filename:f});
 return {w,map,els,events,get:()=>JSON.parse(map.get('m1trainer.v3'))};
}
test('v6.3 stored progress retained; old in-flight exam backed up and versioned mastery reset',()=>{
 const s={v:3,ui:{mode:'progress'},stats:{'m1-010':{qv:4,seen:true,c:7,w:2,streak:3,rightDays:[1,2],lvl:4,due:8,lastWrong:1,bm:true}},pr:{id:'m1-010'},sq:{id:'warn-slippery-when-wet'},exam:{ids:['m1-010'],ans:{},submitted:false},examHistory:[]};
 const t=run({'m1trainer.v3':JSON.stringify(s)}),x=t.get();assert.equal(x.bankVersion,65);assert.equal(x.pr,null);assert.equal(x.exam,null);assert.equal(x.sq,null);assert.equal(x.examHistory[0].reason,'bank-updated');assert.equal(x.stats['m1-010'].c,7);assert.equal(x.stats['m1-010'].w,2);assert.equal(x.stats['m1-010'].streak,0);assert.equal(x.stats['m1-010'].bm,true);
});
test('exam64 results record all 64 once, unanswered in mistakes, reload does not double count',()=>{
 const t=run(),q=t.w.M1_QUESTIONS,ex=E.generateExam(q,42);ex.startedAt=123;ex.submitted=true;ex.answers={};for(const id of ex.order.slice(0,52))ex.answers[id]=ex.perms[id].indexOf(q.find(x=>x.id===id).correct);const sc=E.score(ex,q);
 assert(t.w.M1Progress.recordExam64(ex,sc));assert(!t.w.M1Progress.recordExam64(ex,sc));let s=t.get();assert.equal(s.examHistory.length,1);assert.equal(s.examHistory[0].correct,52);assert.equal(Object.values(s.stats).reduce((n,x)=>n+x.c,0),52);assert.equal(Object.values(s.stats).reduce((n,x)=>n+x.w,0),12);
 const u=run(Object.fromEntries(t.map));assert(!u.w.M1Progress.recordExam64(ex,sc));assert.equal(u.get().examHistory.length,1);
});
test('all legacy sections render in DOM stub without thrown exceptions',()=>{
 const t=run();for(const mode of ['learn','practice','exam','mistakes','signs','progress','lessons']){const target={closest:s=>s==='nav button[data-mode]'?{dataset:{mode},disabled:false}:null};t.events.click({target});assert(t.els.get('#stage').innerHTML.includes('card'),mode)}
});
const act=(t,act,v)=>t.events.click({target:{closest:s=>s==='[data-act]'?{dataset:{act,v}}:null}});
const nav=(t,mode)=>t.events.click({target:{closest:s=>s==='nav button[data-mode]'?{dataset:{mode}}:null}});
test('frequent mistakes, completed feedback, resume and repeat round',()=>{
 const t=run();nav(t,'practice');let p=t.get().pr;
 const wrong=(u)=>{const a=u.get().pr;act(u,'pick',a.order.findIndex(x=>x!==u.w.M1_QUESTIONS.find(q=>q.id===a.id).correct))};
 wrong(t);nav(t,'mistakes');act(t,'mistake-practice');assert.equal(t.get().pr.id,p.id);wrong(t);nav(t,'mistakes');assert.match(t.els.get('#stage').innerHTML,/Частые ошибки · 1/);act(t,'frequent');wrong(t);nav(t,'progress');
 const u=run(Object.fromEntries(t.map));assert.equal(u.get().log.length,3);act(u,'continue');assert.equal(u.get().ui.mode,'practice');assert.equal(u.get().pr.done,true);act(u,'pnext');assert.match(u.els.get('#stage').innerHTML,/Круг завершён/);act(u,'again');assert.equal(u.get().pr.id,p.id);
});
test('sign quiz can drill just one wrong sign',()=>{
 const t=run();nav(t,'signs');t.events.change({target:{id:'signSub',value:'quiz'}});let p=t.get().sq;act(t,'squiz-pick',p.opts.findIndex(x=>!x.isCorrect));nav(t,'mistakes');act(t,'signwrong');assert.equal(t.get().sq.id,p.id);assert.equal(t.get().sq.opts.length,4);
});
test('6.4 keeps lesson, practice order and answers during upgrade',()=>{
 const t=run();nav(t,'practice');act(t,'pick',1);const d=t.get();d.bankVersion=64;d.notice='old notice';d.ui.lesson=5;const u=run({'m1trainer.v3':JSON.stringify(d)});assert.deepEqual(u.get().pr,d.pr);assert.equal(u.get().notice,'');assert.equal(u.get().ui.lesson,5);assert.equal(u.get().bankVersion,65)
});
test('64 screen, answer, skip, jump, persistence, finish, review',()=>{
 const t=run(), w=t.w, events={},stage={};
 w.localStorage={getItem:k=>t.map.get(k)??null,setItem:(k,v)=>t.map.set(k,v)};
 w.document={addEventListener:(n,f)=>events[n]=f,getElementById:()=>stage};
 vm.runInNewContext(fs.readFileSync(path.join(root,'exam64.js'),'utf8'),{window:w,document:w.document,console});
 const tap=(e64,v)=>events.click({target:{closest:s=>s==='[data-e64]'?{dataset:{e64,v}}:null}});
 tap('new');assert.match(stage.innerHTML,/Номера вопросов/);tap('pick',2);tap('skip');assert.match(stage.innerHTML,/Вопрос 2 из 64/);
 tap('goto',14);tap('home');w.resume64();assert.match(stage.innerHTML,/Вопрос 15 из 64/);
 tap('submit');tap('review');assert.equal(t.get().examHistory.length,1);assert.equal(t.get().log.length,64);
});
for(const [size,n] of [['short',10],['medium',20],['full',368]]) test('M1 navigation, restore and restart '+size,()=>{
 const t=run(); nav(t,'exam');act(t,'exam-start',size);
 const html=()=>t.els.get('#stage').innerHTML;
 assert.equal(t.get().exam.ids.length,n);
 assert(html().indexOf('exam-next')<html().indexOf('exam-strip'));
 assert.equal(html().match(/data-act="exam-goto"/g).length,n);
 act(t,'exam-pick',2); const before=t.get().exam;
 act(t,'exam-next');assert.equal(t.get().exam.i,1);act(t,'exam-prev');assert.deepEqual(t.get().exam,before);
 act(t,'exam-prev');assert.match(html(),/Продолжить с вопроса/);act(t,'exam-resume');assert.deepEqual(t.get().exam,before);
 t.els.set('#examNumber',{value:String(n)});t.events.submit({target:{id:'examJump'},preventDefault(){}});
 assert.equal(t.get().exam.i,n-1);act(t,'exam-next');assert.equal(t.get().exam.i,n-1);
 const u=run(Object.fromEntries(t.map));assert.equal(u.get().exam.i,n-1);act(u,'exam-goto',0);
 act(u,'exam-restart');assert.match(u.els.get('#stage').innerHTML,/Да, начать заново/);
 act(u,'exam-cancel');assert.deepEqual(u.get().exam,before);
 act(u,'exam-restart');act(u,'exam-confirm');assert.equal(u.get().exam.ids.length,n);
 assert.deepEqual(u.get().exam.ans,{});assert.equal(u.get().examHistory[0].answered,1);
 nav(u,'progress');assert.match(u.els.get('#stage').innerHTML,/прервана/);
});

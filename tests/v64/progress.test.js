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
 const t=run({'m1trainer.v3':JSON.stringify(s)}),x=t.get();assert.equal(x.bankVersion,64);assert.equal(x.pr,null);assert.equal(x.exam,null);assert.equal(x.sq,null);assert.equal(x.examHistory[0].reason,'bank-updated');assert.equal(x.stats['m1-010'].c,7);assert.equal(x.stats['m1-010'].w,2);assert.equal(x.stats['m1-010'].streak,0);assert.equal(x.stats['m1-010'].bm,true);
});
test('exam64 results record all 64 once, unanswered in mistakes, reload does not double count',()=>{
 const t=run(),q=t.w.M1_QUESTIONS,ex=E.generateExam(q,42);ex.startedAt=123;ex.submitted=true;ex.answers={};for(const id of ex.order.slice(0,52))ex.answers[id]=ex.perms[id].indexOf(q.find(x=>x.id===id).correct);const sc=E.score(ex,q);
 assert(t.w.M1Progress.recordExam64(ex,sc));assert(!t.w.M1Progress.recordExam64(ex,sc));let s=t.get();assert.equal(s.examHistory.length,1);assert.equal(s.examHistory[0].correct,52);assert.equal(Object.values(s.stats).reduce((n,x)=>n+x.c,0),52);assert.equal(Object.values(s.stats).reduce((n,x)=>n+x.w,0),12);
 const u=run(Object.fromEntries(t.map));assert(!u.w.M1Progress.recordExam64(ex,sc));assert.equal(u.get().examHistory.length,1);
});
test('all legacy sections render in DOM stub without thrown exceptions',()=>{
 const t=run();for(const mode of ['learn','practice','exam','mistakes','signs','progress','lessons']){const target={closest:s=>s==='nav button[data-mode]'?{dataset:{mode},disabled:false}:null};t.events.click({target});assert(t.els.get('#stage').innerHTML.includes('card'),mode)}
});

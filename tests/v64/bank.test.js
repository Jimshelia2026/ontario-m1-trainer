const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'../..'), win={};
for(const f of ['questions.js','signs.js','lessons.js'])vm.runInNewContext(fs.readFileSync(path.join(root,f),'utf8'),{window:win});
const Q=win.M1_QUESTIONS,S=win.M1_SIGNS,L=win.M1_LESSONS,E=require('../../exam64.js'), byId=new Map(Q.map(q=>[q.id,q]));
test('complete bank, unique IDs, key indices, sources, sign assets and valid metadata',()=>{
 assert.equal(Q.length,336);assert.equal(byId.size,336);assert.equal(S.length,61);assert.equal(new Set(S.map(s=>s.id)).size,61);assert.equal(L.length,18);
 for(const q of Q){assert(q.q&&q.source&&q.explanation&&q.conceptId&&q.studyEligible);assert.equal(q.options.length,4,q.id);assert.equal(new Set(q.options).size,4,q.id);assert(q.correct>=0&&q.correct<=3,q.id);if(q.signId)assert(S.some(s=>s.id===q.signId),q.id);if(q.examEligible)assert(E.isEligible(q),q.id)}
 for(const s of S){assert(fs.existsSync(path.join(root,'assets/signs',s.id+'.jpg')),s.id);assert(s.source&&s.response)}
 for(const l of L)if(l.diagram)assert(fs.existsSync(path.join(root,l.diagram)),l.id)
 assert.equal(Q.filter(q=>q.id.startsWith('m1-v64-')).length,61)
 assert.equal(Q.filter(q=>q.examSection==='signs'&&/^(Что означает (?:дорожный )?знак|Как правильно действовать при знаке)\s+[«"]/.test(q.q)).length,0)
});
test('targeted regressions: school bus, HOV, slippery image, tire tracks, licence and ABS',()=>{
 for(const id of ['154','155','v63-007'])assert.match(byId.get('m1-'+id).explanation,/красн.*STOP.*20 м/);
 assert.match(byId.get('m1-168').explanation,/включая водителя/);
 assert.match(byId.get('m1-010').misconception,/любого колеса/);
 assert.match(byId.get('m1-018').explanation,/60 дней/);
 assert.notDeepEqual(fs.readFileSync(path.join(root,'assets/signs/warn-slippery-when-wet.jpg')),fs.readFileSync(path.join(root,'assets/signs/warn-snowmobile-crossing.jpg')));
});
test('10,000 deterministic full 64-question sessions; quotas, unique concepts, unique signs, <=2 per family, no excluded questions',()=>{
 const count=new Map();for(let seed=0;seed<10000;seed++){const ex=E.generateExam(Q,seed);assert(ex.ok,JSON.stringify(ex));assert(E.validatePlan(ex,Q).ok);assert.equal(ex.order.length,64);const qs=ex.order.map(id=>byId.get(id));assert.equal(new Set(qs.map(q=>q.conceptId)).size,64);for(const s of E.SECTIONS)assert.equal(qs.filter(q=>q.examSection===s).length,E.QUOTAS[s]);const signs=qs.filter(q=>q.examSection==='signs');assert.equal(new Set(signs.map(q=>q.signId)).size,20);for(const q of signs)assert(signs.filter(x=>x.signFamily===q.signFamily).length<=2);for(const q of qs){assert(E.isEligible(q));count.set(q.id,(count.get(q.id)||0)+1)}}
 assert.deepEqual(E.generateExam(Q,42),E.generateExam(Q,42));assert.equal(count.size,E.buildPool(Q).length);
 console.log('Frequencies over 10000:',Math.min(...count.values()),Math.max(...count.values()));
});
test('score, threshold, invalid pool and changed fingerprint',()=>{
 const ex=E.generateExam(Q,99);for(const n of [0,51,52,64]){ex.answers={};for(const id of ex.order.slice(0,n))ex.answers[id]=ex.perms[id].indexOf(byId.get(id).correct);const sc=E.score(ex,Q);assert.equal(sc.correct,n);assert.equal(sc.passed,n>=52)}
 assert(!E.generateExam(Q.filter(q=>q.examSection!=='rules'),1).ok);
 const altered=JSON.parse(JSON.stringify(Q));altered[0].v++;assert.notEqual(E.bankFingerprint(Q),E.bankFingerprint(altered));
});

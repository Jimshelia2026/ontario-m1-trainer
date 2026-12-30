const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'), win={};
vm.runInNewContext(fs.readFileSync(path.join(root,'questions.js'),'utf8'),{window:win});
const Q=win.M1_QUESTIONS,E=require('../exam64.js'),pool=E.buildPool(Q);
const fields=['id','examSection','topic','topicL1','topicL2','topicL3','conceptId','signId','signFamily','licensingTag','examEligible','studyEligible','hideSignImage','needsReview','verificationStatus','source'];
function csv(x){return '"'+String(x??'').replaceAll('"','""')+'"'}
const data=fields.join(',')+'\n'+Q.map(q=>fields.map(f=>csv(q[f])).join(',')).join('\n')+'\n';
fs.writeFileSync(path.join(root,'data/classification.csv'),data);
const counts=Object.fromEntries(E.SECTIONS.map(s=>[s,{all:Q.filter(q=>q.examSection===s).length,eligible:pool.filter(q=>q.examSection===s).length,concepts:new Set(pool.filter(q=>q.examSection===s).map(q=>q.conceptId)).size}]));
const report={version:'6.7.1',total:Q.length,eligible:pool.length,previous:448,addedV671:Q.filter(q=>q.id.startsWith('m1-v671-')).length,retiredDuplicates:Object.keys(win.M1_LEGACY_ID_MAP||{}).length,addedV66:Q.filter(q=>q.id.startsWith('m1-v66-')).length,addedV67:Q.filter(q=>q.id.startsWith('m1-v67-')).length,hiddenSignImages:Q.filter(q=>q.hideSignImage===true).length,counts,bankFingerprint:E.bankFingerprint(Q)};
const txt=JSON.stringify(report,null,2)+'\n';
fs.writeFileSync(path.join(root,'data/build_report.json'),txt);
fs.writeFileSync(path.join(root,'data/build_stdout.txt'),txt);
console.log(txt);

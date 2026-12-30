const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const win = {};
for (const f of ['questions.js', 'signs.js', 'lessons.js']) {
  vm.runInNewContext(fs.readFileSync(path.join(root, f), 'utf8'), { window: win });
}
const Q = win.M1_QUESTIONS;
const LEGACY = win.M1_LEGACY_ID_MAP || {};
const S = win.M1_SIGNS;
const L = win.M1_LESSONS;
const E = require('../../exam64.js');
const byId = new Map(Q.map(q => [q.id, q]));

test('v6.7.1 bank integrity: 455 active questions, 100 signs & hand signals, 18 lessons with valid SVG diagrams', () => {
  assert.equal(Q.length, 455);
  assert.equal(byId.size, 455);
  assert.equal(S.length, 100);
  assert.equal(new Set(S.map(s => s.id)).size, 100);
  assert.equal(L.length, 18);

  // Legacy ID map targets must all exist and retired IDs must not be active
  assert.equal(Object.keys(LEGACY).length, 3);
  for (const [oldId, newId] of Object.entries(LEGACY)) {
    assert(!byId.has(oldId), `Retired ID ${oldId} should not be active`);
    assert(byId.has(newId), `Legacy target ${newId} must exist`);
  }

  for (const q of Q) {
    assert(q.q && q.misconception && q.source && q.explanation && q.conceptId && q.studyEligible, q.id);
    assert.equal(q.options.length, 4, q.id);
    assert.equal(new Set(q.options).size, 4, q.id);
    assert(Number.isInteger(q.correct) && q.correct >= 0 && q.correct <= 3, q.id);
    if (q.signId) assert(S.some(s => s.id === q.signId), q.id);
    if (q.examEligible) assert(E.isEligible(q), q.id);
    // No internal audit notes leaked into learner-facing text
    assert(!/не извлечена|первичный e-Laws не проверен|официальная поисковая выдержка|выбор полосы в вопросе не проверяется/i.test(q.explanation), q.id);
  }
  for (const s of S) {
    const relImg = s.img || path.join('assets/signs', s.id + '.jpg');
    assert(fs.existsSync(path.join(root, relImg)), `${s.id} missing ${relImg}`);
    assert(s.source && s.response, s.id);
    assert(!/ведите машину/i.test(s.response + ' ' + (s.note || '')), s.id);
  }
  for (const l of L) {
    assert(l.diagram && fs.existsSync(path.join(root, l.diagram)), `Lesson ${l.id} must have a valid SVG diagram`);
    assert(!/официальная поисковая выдержка/i.test(l.body), l.id);
  }
  // Exact verified count of hidden sign image cards is 46
  const hiddenSigns = Q.filter(q => q.hideSignImage === true);
  assert.equal(hiddenSigns.length, 46);
  for (const q of hiddenSigns) {
    assert.equal(q.examEligible, false, q.id);
  }
  // Safety priority SVG check: school-bus-emergency.svg must use OR ("или"), never AND ("и" / "+")
  const busSvg = fs.readFileSync(path.join(root, 'assets/diagrams/school-bus-emergency.svg'), 'utf8');
  assert(!/красными огнями и STOP|красные \+ STOP/.test(busSvg), 'school-bus-emergency.svg must use OR (или)');
  assert(/красные огни или STOP/.test(busSvg) && /красные огни или знак STOP/.test(busSvg));
});

test('v6.6 content regressions: m1-v65-013, m1-282, m1-300, m1-v64-042, m1-v64-046, prop-06/12/20 equivalents', () => {
  const q13 = byId.get('m1-v65-013');
  assert.match(q13.options[q13.correct], /центру своей полосы/i);
  assert.match(q13.explanation, /Driver’s Handbook, стр\. 75/);
  assert.match(q13.explanation, /стр\. 48/);
  assert(!/HTA s\. 148/.test(q13.explanation));

  assert.match(byId.get('m1-282').explanation, /следов колёс|tire tracks/i);
  assert.match(byId.get('m1-300').explanation, /HTA s\. 140\(1\)/);
  assert.match(byId.get('m1-v64-042').explanation, /красными или красно-синими/i);
  assert(!/Когда обгон разрешён/.test(byId.get('m1-v64-046').options.join(' ')));

  // New v6.6 / v6.6.1 legally critical questions
  const qStunt = byId.get('m1-v66-006');
  assert.match(qStunt.options[qStunt.correct], /Превышение на 40 км\/ч.*50 км\/ч.*сама скорость 150 км\/ч/);
  assert.match(qStunt.source, /O\. Reg\. 455\/07/);

  const qWarn = byId.get('m1-v66-012');
  assert.match(qWarn.options[qWarn.correct], /7 дней/);
  assert.match(qWarn.explanation, /10 лет/);
  assert.match(qWarn.q, /0,05–0,079/);

  const qM2 = byId.get('m1-v66-015');
  assert.match(qM2.explanation, /повторно подать на уровень Level Two/i);

  const qBikeBox = byId.get('m1-v66-024');
  assert.equal(qBikeBox.options[qBikeBox.correct], 'Остановиться до стоп-линии перед велобоксом, не въезжая в него');

  const qTail = byId.get('m1-v66-038');
  assert.match(qTail.options[qTail.correct], /Увеличить дистанцию до транспорта впереди; когда дорога освободится для безопасного обгона — плавно замедлиться/);

  const qBridge = byId.get('m1-v66-019');
  assert.match(qBridge.q, /обзор ограничен/i);
  assert.match(qBridge.explanation, /HTA s\. 149\(1\)\(a\)/);

  // School crossing guard has distinct conceptId and is examEligible
  assert.equal(byId.get('m1-v63-s01').conceptId, 'rules.school-crossing.guard-stop');
  assert.equal(byId.get('m1-v63-s01').examEligible, true);

  // Semantic duplicate pairs must share conceptId so exam64 never picks both in one session
  assert.equal(byId.get('m1-v65-006').conceptId, byId.get('m1-v66-020').conceptId);
  assert.equal(byId.get('m1-v64-021').conceptId, byId.get('m1-v66-042').conceptId);
  assert.equal(byId.get('m1-v64-019').conceptId, byId.get('m1-v66-040').conceptId);
  assert.equal(byId.get('m1-010').conceptId, byId.get('m1-v66-043').conceptId);
});

for (const orderedBySection of [false,true]) test((orderedBySection?'section order ':'mixed ')+'10,000 deterministic 64-question simulations: quotas, uniqueness, fairness, and answer randomization', () => {
  const RUNS = 10000;
  const SEED_START = orderedBySection?110000:100000;
  const pool = E.buildPool(Q);
  const qCount = new Map(pool.map(q => [q.id, 0]));
  const famCount = new Map();
  const posCount = [0, 0, 0, 0];

  for (let i = 0; i < RUNS; i++) {
    const seed = SEED_START + i;
    const ex = E.generateExam(Q, seed,{orderedBySection});
    if(orderedBySection)ex.order.forEach((id,n)=>assert.equal(byId.get(id).examSection,n<20?'signs':n<40?'rules':'motorcycle'));
    for(const pair of ['011 040','040 272','023 098','060 extra-019','093 282','extra-020 279','v64-038 v66-029','v66-010 v67-032','032 270','v65-006 v66-020','v64-021 v66-042','v64-019 v66-040','010 v66-043','053 297','038 271','008 068','052 289','033 034']){
      const [a,b]=pair.split(' ').map(x=>'m1-'+x);
      assert.equal(byId.get(a).conceptId,byId.get(b).conceptId);
      assert(!ex.order.includes(a)||!ex.order.includes(b),pair);
    }
    assert(ex.ok, `Seed ${seed} failed: ${JSON.stringify(ex)}`);
    assert(E.validatePlan(ex, Q).ok, `Seed ${seed} plan invalid`);
    assert.equal(ex.order.length, 64);

    const seenIds = new Set();
    const seenConcepts = new Set();
    const seenSigns = new Set();
    const secCounts = { signs: 0, rules: 0, motorcycle: 0 };
    const runFams = new Map();

    for (const id of ex.order) {
      assert(!seenIds.has(id));
      seenIds.add(id);
      const q = byId.get(id);
      assert(E.isEligible(q));
      assert(!seenConcepts.has(q.conceptId));
      seenConcepts.add(q.conceptId);
      secCounts[q.examSection]++;
      if (q.examSection === 'signs') {
        assert(!seenSigns.has(q.signId));
        seenSigns.add(q.signId);
        const f = q.signFamily;
        runFams.set(f, (runFams.get(f) || 0) + 1);
        assert(runFams.get(f) <= 2);
        famCount.set(f, (famCount.get(f) || 0) + 1);
      }
      const perm = ex.perms[id];
      const shownCorrect = perm.indexOf(q.correct);
      assert(shownCorrect >= 0 && shownCorrect <= 3);
      posCount[shownCorrect]++;
      qCount.set(id, (qCount.get(id) || 0) + 1);
    }
    assert.deepEqual(secCounts, { signs: 20, rules: 20, motorcycle: 24 });
    // Explicitly assert duplicate pairs NEVER co-occur in any of the 10,000 seeds!
    assert(!(seenIds.has('m1-v65-006') && seenIds.has('m1-v66-020')), `Seed ${seed} co-selected shoulder pair`);
    assert(!(seenIds.has('m1-v64-021') && seenIds.has('m1-v66-042')), `Seed ${seed} co-selected animal pair`);
    assert(!(seenIds.has('m1-v64-019') && seenIds.has('m1-v66-040')), `Seed ${seed} co-selected object pair`);
    assert(!(seenIds.has('m1-010') && seenIds.has('m1-v66-043')), `Seed ${seed} co-selected wheel-lock pair`);
  }

  // Reproducibility check (shuffled & DriveTest section-ordered)
  assert.deepEqual(E.generateExam(Q, 100042), E.generateExam(Q, 100042));
  const ordered = E.generateExam(Q, 100042, { orderedBySection: true });
  assert(ordered.ok && ordered.orderedBySection === true);
  assert(ordered.order.slice(0, 20).every(id => byId.get(id).examSection === 'signs'));
  assert(ordered.order.slice(20, 40).every(id => byId.get(id).examSection === 'rules'));
  assert(ordered.order.slice(40, 64).every(id => byId.get(id).examSection === 'motorcycle'));

  // Every eligible question selected at least once, none selected 100% of runs
  const counts = [...qCount.values()];
  const neverSelected = [...qCount.entries()].filter(([, c]) => c === 0).map(([id]) => id);
  const alwaysSelected = [...qCount.entries()].filter(([, c]) => c === RUNS).map(([id]) => id);
  assert.equal(neverSelected.length, 0, `Never selected: ${neverSelected.join(',')}`);
  assert.equal(alwaysSelected.length, 0, `Always selected: ${alwaysSelected.join(',')}`);

  // Answer position uniformity (~25% each across 640,000 instances)
  const totalInst = RUNS * 64;
  for (let p = 0; p < 4; p++) {
    const share = posCount[p] / totalInst;
    assert(share > 0.245 && share < 0.255, `Position ${p} biased: ${(share * 100).toFixed(2)}%`);
  }

  const sortedByFreq = [...qCount.entries()].sort((a, b) => a[1] - b[1]);
  const summary = {
    runs: RUNS,
    seedRange: [SEED_START, SEED_START + RUNS - 1],
    poolSize: pool.length,
    minFreq: sortedByFreq[0],
    maxFreq: sortedByFreq[sortedByFreq.length - 1],
    neverSelectedCount: neverSelected.length,
    alwaysSelectedCount: alwaysSelected.length,
    answerPositionShares: posCount.map(c => Number((c * 100 / totalInst).toFixed(3))),
    signFamilyShares: Object.fromEntries([...famCount.entries()].sort((a, b) => b[1] - a[1]))
  };
  if (process.env.SAVE_GEN_REPORT) {
    fs.writeFileSync(process.env.SAVE_GEN_REPORT+(orderedBySection?".ordered.json":".mixed.json"), JSON.stringify(summary, null, 2));
  }
  console.log('10,000-seed generator summary:', JSON.stringify(summary));
});

test('scoring accuracy: 51/64=79.7%, 52/64=81.3%, separate wrong vs skipped, strict section targets', () => {
  const ex = E.generateExam(Q, 99);
  const setExact = (nRight, nWrong) => {
    ex.answers = {};
    for (let i = 0; i < nRight; i++) {
      const id = ex.order[i];
      ex.answers[id] = ex.perms[id].indexOf(byId.get(id).correct);
    }
    for (let i = nRight; i < nRight + nWrong; i++) {
      const id = ex.order[i];
      const rightIdx = ex.perms[id].indexOf(byId.get(id).correct);
      ex.answers[id] = (rightIdx + 1) % 4;
    }
    return E.score(ex, Q);
  };

  const s51 = setExact(51, 13);
  assert.equal(s51.correct, 51);
  assert.equal(s51.wrong, 13);
  assert.equal(s51.skipped, 0);
  assert.equal(s51.percent, 79.7);
  assert.equal(s51.percentText, '79.7%');
  assert.equal(s51.passed, false);

  const s52 = setExact(52, 12);
  assert.equal(s52.correct, 52);
  assert.equal(s52.percent, 81.3);
  assert.equal(s52.percentText, '81.3%');
  assert.equal(s52.passed, true);

  const sMix = setExact(50, 8);
  assert.equal(sMix.correct, 50);
  assert.equal(sMix.wrong, 8);
  assert.equal(sMix.skipped, 6);
  assert.equal(sMix.answered, 58);

  // Strict section target check: 20/20 signs + 20/20 rules + 12/24 motorcycle = 52/64 overall PASS, but strict FAIL
  ex.answers = {};
  let motoRight = 0;
  for (const id of ex.order) {
    const sec = ex.sectionOf[id];
    const rIdx = ex.perms[id].indexOf(byId.get(id).correct);
    if (sec === 'signs' || sec === 'rules') ex.answers[id] = rIdx;
    else if (motoRight < 12) { ex.answers[id] = rIdx; motoRight++; }
    else ex.answers[id] = (rIdx + 1) % 4;
  }
  const sStrictFail = E.score(ex, Q);
  assert.equal(sStrictFail.correct, 52);
  assert.equal(sStrictFail.passed, true);
  assert.equal(sStrictFail.strictPassed, false);
  assert.equal(sStrictFail.sectionDetails.signs.strictOk, true);
  assert.equal(sStrictFail.sectionDetails.rules.strictOk, true);
  assert.equal(sStrictFail.sectionDetails.motorcycle.strictOk, false);
});

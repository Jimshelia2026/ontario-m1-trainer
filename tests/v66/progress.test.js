const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const files = ['questions.js', 'signs.js', 'lessons.js', 'app.js'];
const E = require('../../exam64.js');

function run(initial = {}, opts = {}) {
  const map = new Map(Object.entries(initial));
  const els = new Map();
  const events = {};
  const winEvents = {};
  const alerts = [];
  let writeCount = 0;
  let confirmVal = opts.confirm !== undefined ? opts.confirm : true;
  let failOnKey = opts.failOnKey || null;

  const localStorage = opts.blockedStorage
    ? {
        getItem() { throw new Error('SecurityError: blocked'); },
        setItem() { throw new Error('SecurityError: blocked'); },
        removeItem() { throw new Error('SecurityError: blocked'); }
      }
    : {
        getItem: k => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => {
          if (failOnKey && failOnKey(k)) throw new Error('QuotaExceededError');
          writeCount++;
          map.set(k, String(v));
        },
        removeItem: k => map.delete(k)
      };

  const element = () => ({
    innerHTML: '', value: '', textContent: '',
    style: { setProperty() {} },
    classList: { toggle() {}, add() {}, remove() {} },
    dataset: {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    appendChild() {},
    scrollIntoView() {}
  });
  const doc = {
    querySelector: s => { if (!els.has(s)) els.set(s, element()); return els.get(s); },
    querySelectorAll: () => [],
    addEventListener: (n, fn) => { (events[n] = events[n] || []).push(fn); },
    documentElement: element(),
    body: element(),
    getElementById: id => doc.querySelector('#' + id),
    createElement: () => ({ click() {}, remove() {} })
  };
  const w = {
    confirm: () => confirmVal,
    alert: m => alerts.push(m),
    scrollY: 0, pageYOffset: 0,
    scrollTo(_, y) { w.scrollY = y; w.pageYOffset = y; },
    addEventListener: (n, fn) => { (winEvents[n] = winEvents[n] || []).push(fn); },
    localStorage,
    document: doc
  };
  const ctx = {
    window: w, document: doc, localStorage, console, Date, Math, Set, Map, JSON, Array, Object, Number, String,
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL() {} },
    Blob: class { constructor(parts) { ctx._lastBlobText = parts.join(''); } }
  };
  for (const f of files) {
    vm.runInNewContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f });
  }
  if (opts.loadExam64) {
    vm.runInNewContext(fs.readFileSync(path.join(root, 'exam64.js'), 'utf8'), ctx, { filename: 'exam64.js' });
  }
  return {
    ctx, w, map, els, events, winEvents, alerts,
    fire: (n, ev) => (events[n] || []).forEach(fn => fn(ev)),
    fireWin: (n, ev) => (winEvents[n] || []).forEach(fn => fn(ev)),
    setConfirm: v => { confirmVal = v; },
    setFailOnKey: fn => { failOnKey = fn; },
    getWriteCount: () => writeCount,
    resetWriteCount: () => { writeCount = 0; },
    get: () => (map.has('m1trainer.v3') ? JSON.parse(map.get('m1trainer.v3')) : null)
  };
}

const act = (t, a, v, id) => t.fire('click', { target: { closest: s => (s === '[data-act]' ? { dataset: { act: a, v, id } } : null) } });
const nav = (t, mode) => t.fire('click', { target: { closest: s => (s === 'nav button[data-mode]' ? { dataset: { mode } } : null) } });

test('Regression: isDue() does NOT flag merely viewed cards as due or mistakes', () => {
  const t = run();
  const s = t.get();
  const seenIds = Object.keys(s.stats).filter(id => s.stats[id].seen);
  assert.equal(seenIds.length, 1);
  assert.equal(s.stats[seenIds[0]].due, null);
  nav(t, 'progress');
  const html = t.els.get('#stage').innerHTML;
  assert.match(html, /Повторить сегодня<\/span><strong>0<\/strong>/);
  assert.match(html, /Активных ошибок<\/span><strong>0<\/strong>/);
  act(t, 'start-due');
  assert.match(t.els.get('#stage').innerHTML, /На сегодня повторов по расписанию нет/);
});

test('Realistic v6.5.2 -> v6.6.1 migration preserves all progress, merges legacy IDs, normalizes due=0', () => {
  const v652State = {
    v: 3, bankVersion: 65,
    ui: { mode: 'progress', lesson: 7, scope: 'all', idx: 12 },
    stats: {
      'm1-018': { qv: 1, seen: true, c: 2, w: 1, streak: 1, lvl: 1, due: 999999, rightDays: [10], lastWrong: 9, bm: false },
      'm1-extra-001': { qv: 1, seen: true, c: 1, w: 2, streak: 0, lvl: 0, due: 0, rightDays: [], lastWrong: 11, bm: true },
      'm1-055': { qv: 1, seen: true, c: 3, w: 0, streak: 3, lvl: 3, due: 999999, rightDays: [1, 2], lastWrong: null, bm: false },
      'm1-001': { qv: 1, seen: true, c: 0, w: 0, streak: 0, lvl: 0, due: 0, rightDays: [], lastWrong: null, bm: false },
      'm1-v65-013': { qv: 1, seen: true, c: 4, w: 1, streak: 3, lvl: 3, due: 999999, rightDays: [1, 2], lastWrong: null, bm: true }
    },
    lessonsDone: { 'lesson-01': true, 'lesson-02': true },
    examHistory: [{ mode: 'exam64', date: '2026-12-20T10:00:00Z', correct: 54, size: 64, abandoned: false }]
  };
  const t = run({ 'm1trainer.v3': JSON.stringify(v652State) });
  const x = t.get();
  assert.equal(x.bankVersion, 661);
  assert.equal(x.ui.lesson, 7);
  assert.equal(x.stats['m1-extra-001'], undefined);
  assert.equal(x.stats['m1-018'].c, 3);
  assert.equal(x.stats['m1-018'].w, 3);
  assert.equal(x.stats['m1-018'].bm, true);
  assert.equal(x.stats['m1-055'], undefined);
  assert.equal(x.stats['m1-022'].c, 3);
  assert.equal(x.stats['m1-001'].due, null);
  assert.equal(x.stats['m1-v65-013'].streak, 0);
  assert.equal(x.stats['m1-v65-013'].qv, 2);
});

test('v6.6.1 Defect #1: ALL old ordinary-exam migration scenarios (full@367, short/medium with m1-055, submitted, partially migrated, JSON import) never crash or double-count', () => {
  const baseIds = ['m1-055', 'm1-001', 'm1-003', 'm1-004', 'm1-005', 'm1-006', 'm1-007', 'm1-008', 'm1-009', 'm1-010'];
  const baseOrder = Object.fromEntries(baseIds.map(id => [id, [0, 1, 2, 3]]));

  // 1a. Full exam at last cursor (i = 367) from v6.5.2 (368 IDs including retired ones)
  const qSample = run().w.M1_QUESTIONS.slice(0, 365).map(q => q.id);
  const full368Ids = [...qSample, 'm1-extra-001', 'm1-201', 'm1-055'];
  const fullState = {
    v: 3, bankVersion: 65, ui: { mode: 'exam' }, stats: {}, examHistory: [],
    exam: { size: 'full', ids: full368Ids, order: Object.fromEntries(full368Ids.map(id => [id, [0, 1, 2, 3]])), ans: { 'm1-001': 0 }, i: 367, submitted: false, recorded: false, startedAt: 111 }
  };
  const tFull = run({ 'm1trainer.v3': JSON.stringify(fullState) });
  assert.equal(tFull.get().exam, null);
  assert.equal(tFull.get().examHistory.length, 1);
  assert.equal(tFull.get().examHistory[0].abandoned, true);
  assert.equal(tFull.get().examHistory[0].answered, 1);
  assert([...tFull.map.keys()].some(k => k.startsWith('m1trainer.v3.staleExam.')));
  assert.match(tFull.get().notice, /перенесена в историю/i);

  // 1b. Short exam with retired m1-055 (previously crashed on order['m1-022'].map)
  const shortState = {
    v: 3, bankVersion: 65, ui: { mode: 'exam' }, stats: {}, examHistory: [],
    exam: { size: 'short', ids: baseIds, order: baseOrder, ans: { 'm1-055': 1 }, i: 0, submitted: false, recorded: false, startedAt: 222 }
  };
  const tShort = run({ 'm1trainer.v3': JSON.stringify(shortState) });
  assert.equal(tShort.get().exam, null);
  assert.equal(tShort.get().examHistory.length, 1);

  // 1c. Already partially migrated state (bankVersion=66, m1-022 in ids but order/ans still under m1-055!)
  const partialIds = ['m1-022', ...baseIds.slice(1)];
  const partialState = {
    v: 3, bankVersion: 66, ui: { mode: 'exam' }, stats: {}, examHistory: [],
    exam: { size: 'medium', ids: partialIds, order: baseOrder, ans: { 'm1-055': 1 }, i: 0, submitted: false, recorded: false, startedAt: 333 }
  };
  const tPart = run({ 'm1trainer.v3': JSON.stringify(partialState) });
  assert.equal(tPart.get().exam, null);
  assert.equal(tPart.get().examHistory.length, 1);

  // 1d. Submitted old exam containing m1-055: NEVER crashes, NEVER rescores, NEVER double-counts!
  const subState = {
    v: 3, bankVersion: 65, ui: { mode: 'exam' }, stats: {},
    examHistory: [{ mode: 'exam', date: '2026-12-20T10:00:00Z', size: 10, correct: 8, abandoned: false }],
    exam: { size: 'short', ids: baseIds, order: baseOrder, ans: { 'm1-055': 1 }, i: 0, submitted: true, recorded: true, startedAt: 444 }
  };
  const tSub = run({ 'm1trainer.v3': JSON.stringify(subState) });
  assert.equal(tSub.get().exam.legacySubmitted, true);
  assert.equal(tSub.get().examHistory.length, 1); // NOT double-counted!
  assert.match(tSub.els.get('#stage').innerHTML, /8.*\/.*10/);
  assert.match(tSub.els.get('#stage').innerHTML, /без повторного пересчёта/i);

  // Reloading submitted legacy exam still keeps examHistory length at 1
  const tSub2 = run(Object.fromEntries(tSub.map));
  assert.equal(tSub2.get().examHistory.length, 1);

  // 1e. JSON import containing old unsubmitted exam with m1-055 archives cleanly once (no crash)
  const tImp = run();
  const payload = JSON.stringify({ format: 'm1-progress', version: 3, data: shortState, exam64: null });
  assert.equal(tImp.w.M1Progress.importFromJsonText(payload), true);
  assert.equal(tImp.get().exam, null);
  assert.equal(tImp.get().examHistory.length, 1);
  // Re-importing the exact same JSON again does NOT double-archive if history already has archiveKey
  const after1 = JSON.stringify({ format: 'm1-progress', version: 3, data: Object.assign({}, shortState, { examHistory: tImp.get().examHistory }), exam64: null });
  assert.equal(tImp.w.M1Progress.importFromJsonText(after1), true);
  assert.equal(tImp.get().examHistory.length, 1);
});

test('v6.6.1 Defect #2: Two tabs (Practice & Learn) have ZERO storage-event ping-pong, preserve local tab UI & merge concurrent edits', () => {
  const tabA = run();
  nav(tabA, 'practice');
  const sharedInitial = JSON.stringify(tabA.get());
  const tabB = run({ 'm1trainer.v3': sharedInitial });
  nav(tabB, 'learn');

  // Quiet period check: fire 6 alternating storage events between Tab A (Practice) and Tab B (Learn)
  tabA.resetWriteCount();
  tabB.resetWriteCount();
  let latest = JSON.stringify(tabB.get());
  for (let i = 0; i < 6; i++) {
    const target = i % 2 === 0 ? tabA : tabB;
    target.fireWin('storage', { key: 'm1trainer.v3', newValue: latest });
    latest = JSON.stringify(target.get());
  }
  assert.equal(tabA.getWriteCount(), 0, 'Tab A must perform ZERO writes during storage sync');
  assert.equal(tabB.getWriteCount(), 0, 'Tab B must perform ZERO writes during storage sync');
  assert.equal(tabA.get().ui.mode, 'practice', 'Tab A keeps its local Practice mode');
  assert.equal(tabB.get().ui.mode, 'learn', 'Tab B keeps its local Learn mode');

  // Concurrent edits in both tabs: Tab A answers a Practice question, Tab B marks a lesson done
  act(tabA, 'pick', 0);
  const aAfter = tabA.get();
  nav(tabB, 'lessons');
  act(tabB, 'ldone', null, 'lesson-01');
  const bAfter = tabB.get();

  // Deliver Tab B's update to Tab A -> Tab A keeps its Practice answer AND gets lesson-01, with ZERO follow-up writes!
  tabA.resetWriteCount();
  tabA.fireWin('storage', { key: 'm1trainer.v3', newValue: JSON.stringify(bAfter) });
  assert.equal(tabA.getWriteCount(), 0);
  assert.equal(tabA.get().ui.mode, 'practice');
  assert.match(tabA.els.get('#banner').innerHTML, /другой открытой вкладки|одновременные изменения/i);
  // Check Tab A's own answered stat wasn't wiped out when merged
  const answeredInA = Object.values(aAfter.stats).filter(s => (s.c + s.w) > 0).length;
  assert.equal(answeredInA, 1);
  // And after Tab A receives Tab B's storage event, Tab A's in-memory progress has BOTH lesson-01 AND the answered question
  nav(tabA, 'progress');
  const merged = tabA.get();
  assert.equal(merged.lessonsDone['lesson-01'], true);
  assert.equal(Object.values(merged.stats).filter(s => (s.c + s.w) > 0).length, 1);
});

test('v6.6.1 Defect #3: Full backup (data + session + exam64History), rollback on quota failure, honest blocked reset, and in-memory exam64 export/import round-trip', () => {
  // 3a. Quota failure on beforeReset aborts reset and preserves ALL data
  const tQuota = run({}, { loadExam64: true });
  nav(tQuota, 'practice');
  act(tQuota, 'pick', 0);
  const statsBefore = JSON.stringify(tQuota.get().stats);
  tQuota.setFailOnKey(k => k.endsWith('.beforeReset'));
  act(tQuota, 'reset-all');
  assert.equal(tQuota.map.has('m1trainer.v3.beforeReset'), false);
  assert.equal(JSON.stringify(tQuota.get().stats), statsBefore, 'Stats must NOT be wiped when beforeReset fails');
  assert(tQuota.alerts.some(m => /Сброс отменён/i.test(m)));

  // 3b. Successful reset backs up data + session + exam64History!
  const tFullBak = run({ [E.HIST]: '[{"correct":55}]', [E.KEY]: '{"dummy":1}' }, { loadExam64: true });
  act(tFullBak, 'reset-all');
  const bak = JSON.parse(tFullBak.map.get('m1trainer.v3.beforeReset'));
  assert(bak.data && 'session' in bak && 'exam64History' in bak);
  assert.equal(bak.exam64History, '[{"correct":55}]');
  assert.equal(tFullBak.map.get(E.HIST), '[]');

  // 3c. Disabled localStorage reset NEVER claims beforeReset was saved!
  const tBlkReset = run({}, { blockedStorage: true, loadExam64: true });
  act(tBlkReset, 'reset-all');
  assert(!/сохранена в локальном ключе beforeReset/i.test(tBlkReset.els.get('#banner').innerHTML));
  assert.match(tBlkReset.els.get('#banner').innerHTML, /не создавалась/i);

  // 3d. Quota failure during import rolls back localStorage & in-memory state
  const tImpFail = run({ [E.HIST]: '[{"orig":1}]' }, { loadExam64: true });
  nav(tImpFail, 'lessons');
  act(tImpFail, 'ldone', null, 'lesson-03');
  const validImport = JSON.stringify({ format: 'm1-progress', version: 3, data: Object.assign(tImpFail.get(), { lessonsDone: { 'lesson-09': true } }), exam64: null, exam64History: [{ imported: 1 }] });
  tImpFail.setFailOnKey(k => k === E.HIST); // fail mid-import!
  assert.throws(() => tImpFail.w.M1Progress.importFromJsonText(validImport), /прежние данные восстановлены/i);
  assert.equal(tImpFail.get().lessonsDone['lesson-03'], true, 'Rollback must restore lesson-03');
  assert.equal(tImpFail.get().lessonsDone['lesson-09'], undefined, 'Rollback must undo lesson-09');
  assert.equal(tImpFail.map.get(E.HIST), '[{"orig":1}]', 'Rollback must restore exam64History');

  // 3e. Disabled localStorage: in-memory exam64 attempt & history export AND import round-trip with exact question, permutation & answer!
  const tMem = run({}, { blockedStorage: true, loadExam64: true });
  const e64Tap = (e64, v) => tMem.fire('click', { target: { closest: s => (s === '[data-e64]' ? { dataset: { e64, v } } : null) } });
  nav(tMem, 'exam64');
  e64Tap('new');
  e64Tap('pick', 2);
  e64Tap('next');
  const liveBefore = tMem.w.M1Exam64.getActiveSession();
  assert(liveBefore && liveBefore.cursor === 1 && liveBefore.answers[liveBefore.order[0]] === 2);
  act(tMem, 'export');
  const exported = JSON.parse(tMem.ctx._lastBlobText);
  assert(exported.exam64 !== null, 'Export MUST contain live in-memory exam64 session');
  assert.equal(exported.exam64.cursor, 1);
  assert.deepEqual(exported.exam64.order, liveBefore.order);
  assert.deepEqual(exported.exam64.perms, liveBefore.perms);
  assert.equal(exported.exam64.answers[liveBefore.order[0]], 2);

  // Import that exact exported JSON into a brand-new blocked-storage session and verify exact round-trip!
  const tMem2 = run({}, { blockedStorage: true, loadExam64: true });
  assert.equal(tMem2.w.M1Progress.importFromJsonText(JSON.stringify(exported)), true);
  const restored = tMem2.w.M1Exam64.getActiveSession();
  assert(restored !== null);
  assert.equal(restored.cursor, 1);
  assert.deepEqual(restored.order, liveBefore.order);
  assert.deepEqual(restored.perms, liveBefore.perms);
  assert.equal(restored.answers[liveBefore.order[0]], 2);
});

test('v6.6.1 Defect #4: Feedback alert when ONLY the current question is unanswered in BOTH ordinary exam and exam64', () => {
  // Ordinary short exam (10): answer first 9, stay on unanswered 10th -> click exam-skip
  const t = run();
  nav(t, 'exam');
  act(t, 'exam-start', 'short');
  for (let j = 0; j < 9; j++) { act(t, 'exam-pick', 1); act(t, 'exam-next'); }
  assert.equal(t.get().exam.i, 9);
  act(t, 'exam-skip');
  assert(t.alerts.some(m => /Остался только текущий вопрос без ответа/i.test(m)));

  // Exam64: answer first 63, stay on unanswered 64th -> click skip
  const t64 = run({}, { loadExam64: true });
  const e64Tap = (e64, v) => t64.fire('click', { target: { closest: s => (s === '[data-e64]' ? { dataset: { e64, v } } : null) } });
  nav(t64, 'exam64');
  e64Tap('new');
  const s = t64.w.M1Exam64.getActiveSession();
  for (let i = 0; i < 63; i++) s.answers[s.order[i]] = 0;
  s.cursor = 63;
  t64.w.M1Exam64.setActiveSession(s);
  e64Tap('skip');
  assert(t64.alerts.some(m => /Остался только текущий вопрос без ответа/i.test(m)));
});

test('exam64 records correct, wrong, and skipped SEPARATELY, idempotent on reload, and logs abandoned attempts', () => {
  const t = run();
  const q = t.w.M1_QUESTIONS;
  const ex = E.generateExam(q, 42);
  ex.startedAt = 12345;
  ex.submitted = true;
  ex.answers = {};
  for (const id of ex.order.slice(0, 50)) ex.answers[id] = ex.perms[id].indexOf(q.find(x => x.id === id).correct);
  for (const id of ex.order.slice(50, 58)) {
    const rIdx = ex.perms[id].indexOf(q.find(x => x.id === id).correct);
    ex.answers[id] = (rIdx + 1) % 4;
  }
  const sc = E.score(ex, q);
  assert(t.w.M1Progress.recordExam64(ex, sc));
  assert(!t.w.M1Progress.recordExam64(ex, sc));
  const s = t.get();
  assert.equal(s.examHistory.length, 1);
  assert.equal(Object.values(s.stats).reduce((n, x) => n + x.c, 0), 50);
  assert.equal(Object.values(s.stats).reduce((n, x) => n + x.w, 0), 8);
  assert.equal(Object.values(s.stats).reduce((n, x) => n + (x.skipped || 0), 0), 6);
  t.w.M1Progress.recordExam64Abandoned({ date: '2026-12-27T12:00:00Z', answered: 19, size: 64 });
  assert.equal(t.get().examHistory.length, 2);
});

/* Ontario M1 Trainer v6.7.1 — симуляция «M1 — 64 вопроса» (тренировочная модель, не официальный экзамен).
 * Движок — чистые функции (браузер и Node): пул, генератор, проверка плана и сессии, отпечаток банка,
 * подсчёт (0.1%, раздельный учёт ошибок и пропусков, строгая цель по разделам), надёжное хранение,
 * экспорт/импорт активной сессии из памяти при недоступном localStorage и обратная связь по пропускам.
 */
(function (root) {
  'use strict';
  var SECTIONS = ['signs', 'rules', 'motorcycle'];
  var QUOTAS = { signs: 20, rules: 20, motorcycle: 24 };
  var STRICT_TARGETS = { signs: 16, rules: 16, motorcycle: 20 };
  var TOTAL = 64, PASS = 52, SCHEMA = 1;
  var PEN = 0.75;
  var SIGN_FAMILY_CAP = 2;
  var EXAM_STATUSES = ['VERIFIED', 'CORRECTED_AND_VERIFIED', 'VERIFIED_WITH_LIMITATIONS'];
  var SEC_RU = { signs: 'Дорожные знаки', rules: 'Правила движения', motorcycle: 'Управление мотоциклом' };
  var KEY = 'm1trainer.v63.exam64.session', HIST = 'm1trainer.v63.exam64.history';
  var BROKEN = 'm1trainer.v63.exam64.broken.', STALE = 'm1trainer.v63.exam64.stale.';
  var FP_FIELDS = ['id', 'q', 'options', 'correct', 'explanation', 'source', 'examSection', 'conceptId', 'signId',
    'signFamily', 'topicL2', 'examEligible', 'needsReview', 'verificationStatus', 'status', 'v'];

  function mulberry32(a) {
    a = a >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(arr, rng) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(rng() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }
  function fmtPct(num, den) {
    if (!den) return '0.0%';
    return (Math.round(num * 1000 / den) / 10).toFixed(1) + '%';
  }
  function pctNum(num, den) {
    if (!den) return 0;
    return Math.round(num * 1000 / den) / 10;
  }

  function isEligible(q) {
    return !!q && q.examEligible === true && q.needsReview !== true
      && EXAM_STATUSES.indexOf(q.verificationStatus || q.status) >= 0
      && Array.isArray(q.options) && q.options.length === 4
      && Number.isInteger(q.correct) && q.correct >= 0 && q.correct <= 3
      && SECTIONS.indexOf(q.examSection) >= 0
      && typeof q.conceptId === 'string' && q.conceptId.length > 0
      && (q.examSection !== 'signs' || (typeof q.signId === 'string' && q.signId.length > 0
        && typeof q.signFamily === 'string' && q.signFamily.length > 0));
  }
  function buildPool(questions) { return (questions || []).filter(isEligible); }

  function cyrb53(str) {
    var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0; i < str.length; i++) {
      var ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  }
  function bankFingerprint(questions) {
    var list = (questions || []).slice().sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });
    var text = list.map(function (q) {
      return JSON.stringify(FP_FIELDS.map(function (f) { return q[f] === undefined ? null : q[f]; }));
    }).join('\n');
    return 'b' + list.length + '-' + cyrb53(text);
  }

  function analyse(pool) {
    var bySec = { signs: new Map(), rules: new Map(), motorcycle: new Map() };
    pool.forEach(function (q) {
      if (!bySec[q.examSection]) return;
      var m = bySec[q.examSection];
      if (!m.has(q.conceptId)) m.set(q.conceptId, []);
      m.get(q.conceptId).push(q);
    });
    var sectionsOf = new Map();
    SECTIONS.forEach(function (s) {
      bySec[s].forEach(function (_, c) {
        if (!sectionsOf.has(c)) sectionsOf.set(c, []);
        sectionsOf.get(c).push(s);
      });
    });
    var shared = [];
    sectionsOf.forEach(function (secs, c) { if (secs.length > 1) shared.push({ concept: c, sections: secs.slice().sort() }); });
    shared.sort(function (a, b) { return a.concept < b.concept ? -1 : a.concept > b.concept ? 1 : 0; });
    return { bySec: bySec, sectionsOf: sectionsOf, shared: shared };
  }
  function availableConcepts(an, owner, sec) {
    var res = [];
    an.bySec[sec].forEach(function (_, c) { if (an.sectionsOf.get(c).length === 1 || owner[c] === sec) res.push(c); });
    return res.sort();
  }
  function capacityOf(an, owner, sec) {
    var avail = availableConcepts(an, owner, sec);
    if (sec !== 'signs') return avail.length;
    var fam = new Map();
    avail.forEach(function (c) { var f = an.bySec[sec].get(c)[0].signFamily; fam.set(f, (fam.get(f) || 0) + 1); });
    var total = 0;
    fam.forEach(function (n) { total += Math.min(SIGN_FAMILY_CAP, n); });
    return total;
  }
  function feasibleOwners(an) {
    if (an.shared.length > 16) throw new Error('слишком много общих концепций: ' + an.shared.length);
    var total = an.shared.reduce(function (p, s) { return p * s.sections.length; }, 1), out = [];
    for (var n = 0; n < total; n++) {
      var owner = {}, t = n;
      an.shared.forEach(function (s) { owner[s.concept] = s.sections[t % s.sections.length]; t = Math.floor(t / s.sections.length); });
      var ok = SECTIONS.every(function (sec) { return capacityOf(an, owner, sec) >= QUOTAS[sec]; });
      if (ok) out.push(owner);
    }
    return out;
  }
  function ownerAll(an, sec) {
    var o = {};
    an.shared.forEach(function (s) { o[s.concept] = s.sections.indexOf(sec) >= 0 ? sec : s.sections[0]; });
    return o;
  }
  function maxCap(an, sec) {
    return sec === 'signs' ? capacityOf(an, ownerAll(an, sec), sec) : availableConcepts(an, ownerAll(an, sec), sec).length;
  }
  function shortfall(an) {
    var rep = SECTIONS.map(function (sec) { return { section: sec, quota: QUOTAS[sec], maxAvailable: maxCap(an, sec) }; });
    var short = rep.filter(function (r) { return r.maxAvailable < r.quota; });
    var reason = short.length
      ? 'недостаточно различных концепций: ' + short.map(function (r) {
          return SEC_RU[r.section] + ' (можно собрать ' + r.maxAvailable + ' из ' + r.quota
            + (r.section === 'signs' ? ', не более ' + SIGN_FAMILY_CAP + ' знаков одного семейства' : '') + ')';
        }).join('; ')
      : 'разделы конфликтуют по общим концепциям: допустимого распределения нет';
    return { sections: rep, reason: reason };
  }

  function generateExam(questions, seed, opts) {
    var pool = buildPool(questions), an = analyse(pool), owners = feasibleOwners(an);
    var fp = bankFingerprint(questions);
    if (!owners.length) return { ok: false, error: 'INSUFFICIENT_POOL', shortfall: shortfall(an), bankFingerprint: fp };
    var rng = mulberry32(seed >>> 0);
    var owner = owners[Math.floor(rng() * owners.length)];
    var chosen = { signs: [], rules: [], motorcycle: [] };
    for (var si = 0; si < SECTIONS.length; si++) {
      var sec = SECTIONS[si], need = QUOTAS[sec];
      var remain = shuffle(availableConcepts(an, owner, sec), rng);
      var pick = [], groupCount = new Map(), usedSign = new Set();
      while (pick.length < need && remain.length) {
        var best = -1, bestKey = Infinity;
        for (var k = 0; k < remain.length; k++) {
          var rq = an.bySec[sec].get(remain[k])[0];
          var g = sec === 'signs' ? rq.signFamily : rq.topicL2;
          var n = groupCount.get(g) || 0;
          if (sec === 'signs' && (n >= SIGN_FAMILY_CAP || usedSign.has(rq.signId))) continue;
          var key = -Math.log(rng() + 1e-12) / Math.pow(PEN, n);
          if (key < bestKey) { bestKey = key; best = k; }
        }
        if (best < 0) break;
        var cpick = remain.splice(best, 1)[0], pq = an.bySec[sec].get(cpick)[0];
        var pg = sec === 'signs' ? pq.signFamily : pq.topicL2;
        groupCount.set(pg, (groupCount.get(pg) || 0) + 1);
        if (sec === 'signs') usedSign.add(pq.signId);
        pick.push(cpick);
      }
      if (pick.length < need) return { ok: false, error: 'INSUFFICIENT_POOL', shortfall: shortfall(an), bankFingerprint: fp };
      for (var pi = 0; pi < pick.length; pi++) {
        var list = an.bySec[sec].get(pick[pi]);
        chosen[sec].push(list[Math.floor(rng() * list.length)]);
      }
    }
    var orderedBySection = !!(opts && opts.orderedBySection);
    var all = [].concat(chosen.signs, chosen.rules, chosen.motorcycle);
    var order = orderedBySection
      ? [].concat(
          shuffle(chosen.signs.map(function (q) { return q.id; }), rng),
          shuffle(chosen.rules.map(function (q) { return q.id; }), rng),
          shuffle(chosen.motorcycle.map(function (q) { return q.id; }), rng)
        )
      : shuffle(all.map(function (q) { return q.id; }), rng);
    var sectionOf = {}, perms = {};
    SECTIONS.forEach(function (s) { chosen[s].forEach(function (q) { sectionOf[q.id] = s; }); });
    all.forEach(function (q) { perms[q.id] = shuffle([0, 1, 2, 3], rng); });
    var check = validatePlan({ order: order, sectionOf: sectionOf, perms: perms }, questions);
    if (!check.ok) return { ok: false, error: 'INTERNAL', reason: check.reason, bankFingerprint: fp };
    return { ok: true, seed: seed >>> 0, order: order, sectionOf: sectionOf, perms: perms, bankFingerprint: fp, orderedBySection: orderedBySection };
  }

  function validatePlan(ex, questions) {
    var fail = function (r) { return { ok: false, reason: r }; };
    if (!ex || typeof ex !== 'object') return fail('данные не являются симуляцией');
    if (!Array.isArray(ex.order) || ex.order.length !== TOTAL) return fail('в симуляции не 64 вопроса');
    if (!ex.sectionOf || typeof ex.sectionOf !== 'object') return fail('нет сведений о разделах');
    if (!ex.perms || typeof ex.perms !== 'object') return fail('нет перестановок вариантов');
    var byId = new Map((questions || []).map(function (q) { return [q.id, q]; }));
    var seenId = new Set(), concepts = new Set(), signIds = new Set(), famCount = new Map();
    var counts = { signs: 0, rules: 0, motorcycle: 0 };
    for (var i = 0; i < ex.order.length; i++) {
      var id = ex.order[i];
      if (typeof id !== 'string') return fail('идентификатор вопроса не является строкой');
      if (seenId.has(id)) return fail('повторяется вопрос «' + id + '»');
      seenId.add(id);
      var q = byId.get(id);
      if (!q) return fail('вопрос «' + id + '» отсутствует в банке');
      if (!isEligible(q)) return fail('вопрос «' + id + '» больше не допускается в экзамен (изменились статус или метки)');
      var sec = ex.sectionOf[id];
      if (ex.orderedBySection && sec!==SECTIONS[i<20?0:(i<40?1:2)]) return fail('нарушен порядок разделов');
      if (sec !== q.examSection) return fail('раздел вопроса «' + id + '» не совпадает с банком');
      if (concepts.has(q.conceptId)) return fail('повторяется тема «' + q.conceptId + '»');
      concepts.add(q.conceptId);
      if (sec === 'signs') {
        if (signIds.has(q.signId)) return fail('повторяется знак «' + q.signId + '»');
        signIds.add(q.signId);
        var f = q.signFamily;
        famCount.set(f, (famCount.get(f) || 0) + 1);
        if (famCount.get(f) > SIGN_FAMILY_CAP) return fail('знаков одного семейства («' + f + '») больше ' + SIGN_FAMILY_CAP);
      }
      counts[sec]++;
      var p = ex.perms[id];
      if (!Array.isArray(p) || p.length !== 4 || ![0,1,2,3].every(function(n){return p.includes(n);})) return fail('перестановка вариантов вопроса «' + id + '» неверна');
    }
    for (var s = 0; s < SECTIONS.length; s++) {
      var name = SECTIONS[s];
      if (counts[name] !== QUOTAS[name]) return fail('раздел «' + SEC_RU[name] + '»: ' + counts[name] + ' вместо ' + QUOTAS[name]);
    }
    return { ok: true };
  }

  function validateSession(ex, questions) {
    if (!ex || typeof ex !== 'object') return { ok: false, reason: 'данные повреждены' };
    if (ex.schema !== SCHEMA) return { ok: false, reason: 'устаревший формат (схема ' + ex.schema + ')' };
    var plan = validatePlan(ex, questions);
    if (!plan.ok) return plan;
    if (typeof ex.startedAt !== 'number') return { ok: false, reason: 'нет времени начала' };
    if (!Number.isInteger(ex.seed) || ex.seed < 0) return { ok: false, reason: 'неверный seed' };
    if (typeof ex.submitted !== 'boolean') return { ok: false, reason: 'нет признака отправки' };
    if (!Number.isInteger(ex.cursor) || ex.cursor < 0 || ex.cursor >= TOTAL) return { ok: false, reason: 'неверная позиция в симуляции' };
    if (!ex.answers || typeof ex.answers !== 'object' || Array.isArray(ex.answers)) return { ok: false, reason: 'нет корректных ответов' };
    var idset = new Set(ex.order);
    var keys = Object.keys(ex.answers);
    for (var k = 0; k < keys.length; k++) {
      var a = ex.answers[keys[k]];
      if (!idset.has(keys[k]) || !(Number.isInteger(a) && a >= 0 && a <= 3)) return { ok: false, reason: 'сохранённый ответ не соответствует вопросу' };
    }
    return { ok: true };
  }

  function score(ex, questions) {
    var byId = new Map((questions || []).map(function (q) { return [q.id, q]; }));
    var correct = 0, wrong = 0, skipped = 0, answered = 0;
    var bySec = { signs: 0, rules: 0, motorcycle: 0 };
    var secDet = {
      signs: { correct: 0, wrong: 0, skipped: 0, total: QUOTAS.signs, target: STRICT_TARGETS.signs },
      rules: { correct: 0, wrong: 0, skipped: 0, total: QUOTAS.rules, target: STRICT_TARGETS.rules },
      motorcycle: { correct: 0, wrong: 0, skipped: 0, total: QUOTAS.motorcycle, target: STRICT_TARGETS.motorcycle }
    };
    var topicMap = {};
    var rows = [];
    ex.order.forEach(function (id, idx) {
      var q = byId.get(id), sec = ex.sectionOf[id];
      var a = ex.answers ? ex.answers[id] : undefined;
      var isAns = a !== undefined && a !== null;
      var ok = false;
      var t = q ? (q.topic || SEC_RU[sec]) : SEC_RU[sec];
      if (!topicMap[t]) topicMap[t] = { topic: t, correct: 0, wrong: 0, skipped: 0, total: 0 };
      topicMap[t].total++;
      if (isAns) {
        answered++;
        ok = ex.perms[id][a] === q.correct;
        if (ok) {
          correct++; bySec[sec]++; secDet[sec].correct++; topicMap[t].correct++;
        } else {
          wrong++; secDet[sec].wrong++; topicMap[t].wrong++;
        }
      } else {
        skipped++; secDet[sec].skipped++; topicMap[t].skipped++;
      }
      rows.push({ n: idx + 1, id: id, section: sec, topic: t, answered: isAns, skipped: !isAns, ok: ok });
    });
    SECTIONS.forEach(function (s) {
      secDet[s].percent = pctNum(secDet[s].correct, secDet[s].total);
      secDet[s].percentText = fmtPct(secDet[s].correct, secDet[s].total);
      secDet[s].strictOk = secDet[s].correct >= secDet[s].target;
    });
    var strictPassed = SECTIONS.every(function (s) { return secDet[s].strictOk; });
    var weakTopics = Object.keys(topicMap).map(function (k) {
      var item = topicMap[k];
      item.missed = item.wrong + item.skipped;
      item.percent = pctNum(item.correct, item.total);
      item.percentText = fmtPct(item.correct, item.total);
      return item;
    }).filter(function (x) { return x.missed > 0; }).sort(function (a, b) {
      return (b.missed - a.missed) || (a.percent - b.percent);
    });
    return {
      correct: correct, wrong: wrong, skipped: skipped, answered: answered, total: TOTAL,
      percent: pctNum(correct, TOTAL), percentText: fmtPct(correct, TOTAL),
      passed: correct >= PASS, strictPassed: strictPassed,
      bySection: bySec, sectionDetails: secDet, weakTopics: weakTopics, rows: rows
    };
  }

  function discard(storage, raw, status, reason, wasSubmitted) {
    var key = (status === 'bank-changed' ? STALE : BROKEN) + Date.now();
    var backedUp = false;
    try { storage.setItem(key, raw); backedUp = true; } catch (e) {}
    if (backedUp) { try { storage.removeItem(KEY); } catch (e) {} }
    return { status: status, reason: reason, backupKey: backedUp ? key : null, backedUp: backedUp, wasSubmitted: !!wasSubmitted };
  }

  function staleEntry(ex) {
    return {archiveKey:'stale64:'+ex.startedAt+':'+ex.seed,mode:'exam64',abandoned:true,reason:'bank-updated',
      date:new Date().toISOString(),size:64,answered:Object.keys(ex.answers||{}).length};
  }
  function upgradeSession(ex,questions) {
    if (ex.bankFingerprint!=='b448-ade6f32c339e6702' || !Array.isArray(ex.order)) return;
    if (!validateSession(ex,questions).ok) return;
    const changed=questions.filter(q=>q.changed671).map(q=>q.id);
    if(ex.order.some(id=>changed.includes(id))) return;
    ex.previousBank=ex.bankFingerprint; ex.bankFingerprint=bankFingerprint(questions);
  }
  function readSession(storage, questions) {
    var raw = null;
    try { raw = storage.getItem(KEY); } catch (e) { return { status: 'unavailable', reason: 'хранилище недоступно', backedUp: false }; }
    if (!raw) return { status: 'none' };
    var ex = null;
    try { ex = JSON.parse(raw); } catch (e) { return discard(storage, raw, 'invalid', 'данные повреждены (JSON не читается)', false); }
    try {
      if (ex && typeof ex === 'object' && ex.schema === SCHEMA) {
        if (typeof ex.bankFingerprint !== 'string') return discard(storage, raw, 'invalid', 'нет отпечатка банка вопросов', false);
        upgradeSession(ex,questions);
        var fp = bankFingerprint(questions);
        if (ex.bankFingerprint !== fp) {
          if(!ex.submitted && Array.isArray(ex.order)){
            const entry=staleEntry(ex);
            if(!readHistory(storage).some(h=>h?.archiveKey===entry.archiveKey)) addHistory(storage,entry);
            if(typeof window!=='undefined') window.M1Progress?.archive64(entry);
          }
          return discard(storage, raw, 'bank-changed', 'банк вопросов обновлён до v6.7.1', ex.submitted === true);
        }
      }
      var v = validateSession(ex, questions);
      if (!v.ok) return discard(storage, raw, 'invalid', v.reason, false);
      return { status: 'ok', session: ex };
    } catch (e) {
      return discard(storage, raw, 'invalid', 'структура данных неверна', false);
    }
  }
  function writeSession(storage, ex) {
    try { storage.setItem(KEY, JSON.stringify(Object.assign({ schema: SCHEMA }, ex))); return true; } catch (e) { return false; }
  }
  function clearSession(storage) {
    try { storage.removeItem(KEY); return true; } catch (e) { return false; }
  }
  function readHistory(storage) {
    try {
      var h = JSON.parse(storage.getItem(HIST) || '[]');
      return Array.isArray(h) ? h.filter(x=>x && typeof x==="object") : [];
    } catch (e) { return []; }
  }
  function writeHistory(storage, arr) {
    try { storage.setItem(HIST, JSON.stringify((arr || []))); return true; } catch (e) { return false; }
  }
  function addHistory(storage, entry) {
    try {
      var h = readHistory(storage);
      h.unshift(entry);
      return writeHistory(storage, h);
    } catch (e) { return false; }
  }

  function messageFor(st) {
    if (!st) return '';
    if (st.status === 'unavailable') return 'Хранилище браузера недоступно: симуляция работает во временной памяти вкладки и не сохранится после закрытия.';
    var back = st.backedUp ? 'Прежняя копия сохранена в резервном ключе. ' : '';
    if (st.status === 'invalid') return 'Сохранённая симуляция не прошла проверку: ' + st.reason + '. ' + back + 'Можно начать новую симуляцию.';
    if (st.status === 'bank-changed') {
      if (st.wasSubmitted) return 'Банк вопросов обновлён после завершённой симуляции. Результат остался в общей истории прогресса; разбор по старой версии банка недоступен. ' + back;
      return 'Банк вопросов обновлён после начала незавершённой симуляции, поэтому её нельзя продолжить. ' + back + 'Можно начать новую симуляцию.';
    }
    return '';
  }

  function statusLabelRu(q) {
    var s = q.verificationStatus || q.status;
    if (s === 'VERIFIED') return 'учебная карточка';
    if (s === 'CORRECTED_AND_VERIFIED') return 'обновлённая учебная карточка';
    if (s === 'VERIFIED_WITH_LIMITATIONS') return 'проверено с ограничениями; уточнения приведены в объяснении';
    return 'статус проверки не определён';
  }

  var api = {
    SECTIONS: SECTIONS, QUOTAS: QUOTAS, STRICT_TARGETS: STRICT_TARGETS, TOTAL: TOTAL, PASS: PASS,
    EXAM_STATUSES: EXAM_STATUSES, SEC_RU: SEC_RU, KEY: KEY, HIST: HIST, PEN: PEN, SIGN_FAMILY_CAP: SIGN_FAMILY_CAP,
    fmtPct: fmtPct, pctNum: pctNum, mulberry32: mulberry32, isEligible: isEligible, buildPool: buildPool,
    bankFingerprint: bankFingerprint, analyse: analyse, feasibleOwners: feasibleOwners, capacityOf: capacityOf,
    generateExam: generateExam, validatePlan: validatePlan, checkExam: validatePlan, validateSession: validateSession,
    score: score, readSession: readSession, staleEntry: staleEntry, upgradeSession: upgradeSession, writeSession: writeSession, clearSession: clearSession,
    readHistory: readHistory, writeHistory: writeHistory, addHistory: addHistory,
    shortfall: shortfall, messageFor: messageFor, statusLabelRu: statusLabelRu
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root && root.document) { root.M1Exam64 = api; }
})(typeof window !== 'undefined' ? window : globalThis);

/* ---------- Интерфейс (только браузер) ---------- */
(function () {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !window.M1Exam64) return;
  var E = window.M1Exam64, Q = window.M1_QUESTIONS || [], byId = {};
  Q.forEach(function (q) { byId[q.id] = q; });

  var storageOk = true;
  var memStore = (function () {
    var m = {};
    return {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(m, k) ? m[k] : null; },
      setItem: function (k, v) { m[k] = String(v); },
      removeItem: function (k) { delete m[k]; }
    };
  })();
  var store = memStore;
  try {
    var ls = window.localStorage;
    ls.setItem('__m1_e64_probe__', '1');
    ls.removeItem('__m1_e64_probe__');
    store = ls;
  } catch (e) {
    storageOk = false;
    store = memStore;
    try {
      for (const k of [E.KEY,E.HIST]) {
        const raw=window.localStorage.getItem(k);
        if(raw!==null) memStore.setItem(k,raw);
      }
    } catch (_) {}
  }
  E.useMemory=function(){
    if(storageOk){
      E.writeHistory(memStore,E.readHistory(store));
      const copy=E.readSession(store,Q);
      if(copy.session) E.writeSession(memStore,copy.session);
      storageOk=false; store=memStore;
    }
  };
  function appendHistory(entry){
    if(!E.addHistory(store,entry)){ E.useMemory(); E.addHistory(store,entry); }
  }
  E.getActiveSession = function () {
    var st = E.readSession(store, Q);
    return st.status === 'ok' ? st.session : null;
  };
  E.getActiveHistory = function () {
    return E.readHistory(store);
  };
  E.setActiveSession = function (ex) {
    if (!ex) return E.clearSession(store);
    return E.writeSession(store, ex);
  };
  E.setActiveHistory = function (arr) {
    return E.writeHistory(store, Array.isArray(arr) ? arr : []);
  };
  E.clearActiveSession = function () {
    return E.clearSession(store);
  };
  E.getActiveRawBackup = function () {
    var rawSess = null, rawHist = null;
    try { rawSess = store.getItem(E.KEY); } catch (e) {}
    try { rawHist = store.getItem(E.HIST); } catch (e) {}
    return { session: rawSess, history: rawHist };
  };
  E.isStoragePersistent = function () { return storageOk; };

  var active = false, view = 'home', lastStatus = null, reviewFilter = 'all';
  var strictTarget = true;
  var bySectionMode = true;
  try {
    var stRaw = store.getItem('m1trainer.v66.exam64.strict');
    if (stRaw !== null) strictTarget = stRaw === '1';
    var bsRaw = store.getItem('m1trainer.v67.exam64.bySection');
    if (bsRaw !== null) bySectionMode = bsRaw === '1';
  } catch (e) {}

  var sigMap = {};
  (window.M1_SIGNS || []).forEach(function (s) { sigMap[s.id] = s; });
  function signImgSrc(signId) {
    return (sigMap[signId] && sigMap[signId].img) ? sigMap[signId].img : ('assets/signs/' + signId + '.jpg');
  }

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function stage() { return document.getElementById('stage'); }

  function sessionOk() {
    var st = E.readSession(store, Q);
    if (st.status === 'ok') { lastStatus = null; return st.session; }
    if (st.status !== 'none') lastStatus = st;
    return null;
  }

  function storageBannerHtml() {
    return storageOk ? '' : '<div class="banner warn">Хранилище браузера (localStorage) отключено или переполнено. Симуляция работает во временной памяти этой вкладки и не сохранится после закрытия — вы можете сохранить попытку через «Экспорт JSON» в разделе «Прогресс».</div>';
  }

  function renderHome(msg) {
    active = true; view = 'home';
    var st = E.readSession(store, Q), sess = st.status === 'ok' ? st.session : null;
    var pool = E.buildPool(Q), an = E.analyse(pool), owners = E.feasibleOwners(an);
    var counts = {}; E.SECTIONS.forEach(function (s) { counts[s] = pool.filter(function (q) { return q.examSection === s; }).length; });
    var html = '<div class="card" data-e64="root"><h2>Симуляция M1 — 64 вопроса</h2>'
      + storageBannerHtml()
      + '<div class="banner info"><strong>Независимая тренировочная модель.</strong> Здесь 20 вопросов по знакам, 20 по правилам и 24 по мотоциклу. Общая цель — 52 из 64 (81,3%). DriveTest указывает минимум 80%. Компьютерный тест M1 доступен на русском языке. Точный состав билета и порядок экранов могут отличаться.</div>'
      + '<div class="table-wrap"><table><tr><th>Раздел</th><th>Вопросов</th><th>Строгая цель (≥ 80%)</th></tr>'
      + E.SECTIONS.map(function (s) {
          return '<tr><td>' + esc(E.SEC_RU[s]) + '</td><td>' + E.QUOTAS[s] + '</td><td>' + E.STRICT_TARGETS[s] + ' из ' + E.QUOTAS[s] + '</td></tr>';
        }).join('')
      + '<tr><th>Всего</th><th>64</th><th>52 из 64 (81.3%)</th></tr></table></div>'
      + '<label class="toggle-row"><input type="checkbox" data-e64="bysec" ' + (bySectionMode ? 'checked' : '') + '>'
      + '<span><strong>По разделам · учебный порядок</strong><br><span class="note" style="margin:0">Вопросы идут последовательно блоками: 1–20 Дорожные знаки → 21–40 Правила движения → 41–64 Управление мотоциклом. Снимите галочку для перемешанного режима.</span></span></label>'
      + '<label class="toggle-row"><input type="checkbox" data-e64="strict" ' + (strictTarget ? 'checked' : '') + '>'
      + '<span><strong>Строгая тренировочная цель по разделам</strong><br><span class="note" style="margin:0">Отдельно проверить достижение целей в каждом разделе (16/20, 16/20, 20/24).</span></span></label>'
      + '<p class="note">Для симуляции доступны вопросы по темам. Знаки — ' + counts.signs + ', правила ' + counts.rules + ', мотоцикл ' + counts.motorcycle + ' (всего ' + pool.length + ' вопросов). В одном тесте задания с одним и тем же кодом понятия не повторяются. Знаков одного семейства не больше двух.</p>';
    if (msg) html += '<div class="banner warn">' + esc(msg) + '</div>';
    var notice = (st.status === 'none' || st.status === 'ok') ? lastStatus : st;
    lastStatus = null;
    var noticeText = E.messageFor(notice);
    if (noticeText) html += '<div class="banner warn">' + esc(noticeText) + '</div>';
    if (owners.length === 0) {
      var sf = E.shortfall(an);
      html += '<div class="banner warn"><strong>Недостаточно вопросов для сборки экзамена.</strong> ' + esc(sf.reason) + '</div>';
    } else {
      html += '<div class="toolbar" style="margin-top:14px">';
      if (sess && !sess.submitted) {
        var ansCount = Object.keys(sess.answers || {}).length;
        html += '<button class="btn primary" data-e64="resume">Продолжить (вопрос ' + (sess.cursor + 1) + ' из 64 · отвечено ' + ansCount + ')</button>';
      }
      if (sess && sess.submitted) html += '<button class="btn primary" data-e64="review">Показать результат последней симуляции</button>';
      html += '<button class="btn ' + (sess && !sess.submitted ? '' : 'primary') + '" data-e64="new">' + (sess && !sess.submitted ? 'Начать новую симуляцию' : 'Начать симуляцию 64') + '</button>';
      html += '</div>';
    }
    html += '</div>';
    stage().innerHTML = html;
  }

  function centerStrip() {
    var strip = document.querySelector('#stage .exam-strip');
    var cur = strip && strip.querySelector('.cur');
    if (strip && cur) {
      strip.scrollLeft = Math.max(0, cur.offsetLeft - (strip.clientWidth - cur.offsetWidth) / 2);
    }
  }

  function renderExam() {
    var ex = sessionOk();
    if (!ex || ex.submitted) { renderHome(); return; }
    active = true; view = 'exam';
    var n = E.TOTAL, idx = Math.min(Math.max(0, ex.cursor), n - 1), id = ex.order[idx], q = byId[id], sec = ex.sectionOf[id];
    var answered = Object.keys(ex.answers).length, sel = ex.answers[id];
    var stripBtns = ex.order.map(function (x, i) {
      var isAns = ex.answers[x] !== undefined;
      var cls = (isAns ? 'answered ' : '') + (i === idx ? 'cur' : '');
      return '<button type="button" class="' + cls.trim() + '" data-e64="goto" data-v="' + i + '" aria-current="' + (i === idx ? 'step' : 'false') + '" aria-label="Вопрос ' + (i + 1) + (isAns ? ', есть ответ' : ', без ответа') + '">' + (i + 1) + '</button>';
    }).join('');
    var img = (q.signId && !q.hideSignImage) ? '<div class="signbox"><img src="' + esc(signImgSrc(q.signId)) + '" alt="Дорожный знак из вопроса"></div>' : '';
    var opts = ex.perms[id].map(function (orig, d) {
      return '<button type="button" class="opt ' + (sel === d ? 'selected' : '') + '" aria-pressed="' + (sel === d) + '" data-e64="pick" data-v="' + d + '"><span class="letter">' + 'ABCD'.charAt(d) + '</span><span>' + esc(q.options[orig]) + '</span></button>';
    }).join('');
    var secLabel = E.SEC_RU[sec];
    if (ex.orderedBySection) {
      var secIdx = idx < 20 ? 1 : (idx < 40 ? 2 : 3);
      var inSecNum = idx < 20 ? (idx + 1) : (idx < 40 ? (idx - 19) : (idx - 39));
      var inSecTot = idx < 40 ? 20 : 24;
      secLabel = 'Раздел ' + secIdx + ' из 3: ' + E.SEC_RU[sec] + ' (' + inSecNum + '/' + inSecTot + ')';
    }
    stage().innerHTML = '<div class="card" data-e64="root">'
      + storageBannerHtml()
      + '<div class="meta"><span><strong>Вопрос ' + (idx + 1) + ' из 64</strong></span><span class="badge">' + esc(secLabel) + '</span><span>Отвечено: ' + answered + ' из 64</span><span>Без ответа: ' + (n - answered) + '</span></div>'
      + '<div class="progress"><div style="width:' + Math.round(100 * answered / n) + '%"></div></div>'
      + '<div class="q">' + esc(q.q) + '</div>' + img + opts
      + '<div class="exam-nav">'
      + '<button type="button" class="btn" data-e64="prev" ' + (idx === 0 ? 'disabled' : '') + '>← Назад</button>'
      + (idx < n - 1
          ? '<button type="button" class="btn primary" data-e64="next">Далее →</button>'
          : '<button type="button" class="btn primary" data-e64="skip">Проверить пропущенные</button>')
      + '</div>'
      + '<div class="exam-strip-wrap"><div class="exam-strip" role="group" aria-label="Быстрый переход по номерам вопросов">' + stripBtns + '</div></div>'
      + '<div class="exam-tools">'
      + '  <div class="exam-tools-left">'
      + '    <form class="jump-form" id="e64Jump"><input class="jump-input" id="e64Num" type="number" inputmode="numeric" min="1" max="64" placeholder="№" aria-label="Номер вопроса" required><button type="submit" class="btn">Перейти</button></form>'
      + '    <button type="button" class="btn" data-e64="skip">К пропущенному</button>'
      + '  </div>'
      + '  <div class="exam-tools-right">'
      + '    <button type="button" class="btn subtle" data-e64="home">На главную</button>'
      + '    <button type="button" class="btn subtle" data-e64="new">Начать заново</button>'
      + '    <button type="button" class="btn danger" data-e64="submit">Отправить тест</button>'
      + '  </div>'
      + '</div>'
      + '<details class="jump"><summary>Все 64 номера сеткой · без ответа: ' + (n - answered) + '</summary><div class="grid">' + stripBtns + '</div></details>'
      + '<p class="note">Ответы можно менять до отправки. Правильные ответы и разбор откроются после отправки. Клавиши: 1–4 — выбор ответа, ← / → — переход.</p>'
      + '</div>';
    centerStrip();
  }

  function renderReview() {
    var ex = sessionOk();
    if (!ex || !ex.submitted) { renderHome('Нет завершённой симуляции.'); return; }
    active = true; view = 'review';
    var sc = E.score(ex, Q);


    var secRows = E.SECTIONS.map(function (s) {
      var d = sc.sectionDetails[s];
      var badge = d.strictOk ? '<span class="badge ok">≥ 80%</span>' : '<span class="badge err">&lt; 80%</span>';
      return '<tr><td>' + esc(E.SEC_RU[s]) + '</td><td><strong>' + d.correct + '</strong> / ' + d.total + '</td><td>' + d.wrong + '</td><td>' + d.skipped + '</td><td>' + d.percentText + '</td><td>' + badge + '</td></tr>';
    }).join('');

    var weakHtml = sc.weakTopics.length
      ? '<h3>Слабые темы и рекомендуемое повторение</h3><div class="table-wrap"><table><tr><th>Тема</th><th>Верно</th><th>Ошибок</th><th>Пропущено</th><th>Точность</th></tr>'
        + sc.weakTopics.slice(0, 8).map(function (w) {
            return '<tr><td>' + esc(w.topic) + '</td><td>' + w.correct + ' / ' + w.total + '</td><td>' + w.wrong + '</td><td>' + w.skipped + '</td><td>' + w.percentText + '</td></tr>';
          }).join('')
        + '</table></div>'
      : '<div class="banner info">Все темы в этой симуляции пройдены без ошибок и пропусков!</div>';

    var missedIds = sc.rows.filter(function (r) { return !r.ok; }).map(function (r) { return r.id; });
    var filteredRows = sc.rows.filter(function (r) {
      if (reviewFilter === 'wrong') return !r.ok && !r.skipped;
      if (reviewFilter === 'skipped') return r.skipped;
      if (reviewFilter === 'ok') return r.ok;
      return true;
    });

    var items = filteredRows.map(function (r) {
      var id = r.id, q = byId[id], a = ex.answers[id];
      var userTxt = r.skipped ? 'пропущено (ответ не выбран)' : q.options[ex.perms[id][a]];
      var statusBadge = r.ok ? '<span class="badge ok">Верно</span>' : (r.skipped ? '<span class="badge skip">Пропущено</span>' : '<span class="badge err">Неверно</span>');
      var isDiff = !!(window.M1Progress && window.M1Progress.isDifficult && window.M1Progress.isDifficult(id));
      var dBtn = '<button type="button" class="btn ' + (isDiff ? 'diff-active' : '') + '" data-e64="diff" data-v="' + esc(id) + '" aria-pressed="' + isDiff + '">' + (isDiff ? '✓ Трудный вопрос' : '⚑ Трудный вопрос') + '</button>';
      return '<div class="card" style="margin-top:10px"><div class="meta"><span>' + r.n + '. ' + esc(E.SEC_RU[r.section]) + ' · ' + esc(r.topic) + '</span>' + statusBadge + '</div>'
        + (q.signId ? '<div class="signbox"><img src="' + esc(signImgSrc(q.signId)) + '" alt="Дорожный знак"></div>' : '')
        + '<div class="q">' + esc(q.q) + '</div>'
        + '<p>Ваш ответ: <strong>' + esc(userTxt) + '</strong></p>'
        + '<div class="opt correct"><span class="letter">✓</span><span>Правильный ответ: ' + esc(q.options[q.correct]) + '</span></div>'
        + '<div class="expl">' + esc(q.explanation) + (q.misconception ? '<br><strong>Частое заблуждение:</strong> ' + esc(q.misconception) : '') + '</div>'
        + '<div class="row" style="margin-top:10px"><div><div class="src" style="margin:0">Источник: ' + esc(q.source) + ' · ID: ' + esc(id) + '</div>'
        + '</div>' + dBtn + '</div></div>';
    }).join('');

    var modelVerdict = sc.passed
      ? '<span class="badge ok">Порог модели 52/64 (81.3%) выполнен</span>'
      : '<span class="badge err">Порог модели 52/64 (81.3%) не выполнен</span>';
    var strictVerdict = strictTarget
      ? (sc.strictPassed
          ? ' <span class="badge ok">Строгая цель по разделам выполнена</span>'
          : ' <span class="badge err">Строгая цель по разделам НЕ выполнена</span>')
      : '';

    stage().innerHTML = '<div class="card" data-e64="root"><h2>Результат: симуляция M1 — 64 вопроса</h2>'
      + storageBannerHtml()
      + '<div class="banner info">Тренировочная модель (не официальный экзамен DriveTest). DriveTest указывает минимум 80%. Здесь результат по разделам рассчитывается по учебной модели.</div>'
      + '<div class="grid3">'
      + '  <div class="stat"><span>Общий результат</span><strong>' + sc.correct + ' / 64</strong><small>' + sc.percentText + '</small></div>'
      + '  <div class="stat"><span>Неверных ответов</span><strong>' + sc.wrong + '</strong><small>добавлены в «Ошибки»</small></div>'
      + '  <div class="stat"><span>Пропущено</span><strong>' + sc.skipped + '</strong><small>учтены отдельно от ошибок</small></div>'
      + '</div>'
      + '<p>' + modelVerdict + strictVerdict + '</p>'
      + '<h3>Результаты по разделам</h3>'
      + '<div class="table-wrap"><table><tr><th>Раздел</th><th>Верно</th><th>Ошибок</th><th>Пропущено</th><th>Точность</th><th>Цель ≥ 80%</th></tr>' + secRows + '</table></div>'
      + weakHtml
      + '<div class="toolbar" style="margin-top:14px">'
      + (missedIds.length ? '<button type="button" class="btn primary" data-e64="drill-missed">Отработать ошибки и пропуски (' + missedIds.length + ')</button>' : '')
      + (window.M1Progress && window.M1Progress.difficultCount && window.M1Progress.difficultCount() > 0 ? '<button type="button" class="btn diff-active" data-e64="open-diff">⚑ Трудные вопросы (' + window.M1Progress.difficultCount() + ')</button>' : '')
      + '<button type="button" class="btn ' + (missedIds.length ? '' : 'primary') + '" data-e64="new">Новая симуляция 64</button>'
      + '<button type="button" class="btn" data-e64="home">На главную</button>'
      + '</div>'
      + '<h3>Разбор вопросов</h3>'
      + '<div class="filter-pills">'
      + '  <button type="button" class="btn ' + (reviewFilter === 'all' ? 'primary' : '') + '" data-e64="filter" data-v="all">Все (64)</button>'
      + '  <button type="button" class="btn ' + (reviewFilter === 'wrong' ? 'primary' : '') + '" data-e64="filter" data-v="wrong">Ошибки (' + sc.wrong + ')</button>'
      + '  <button type="button" class="btn ' + (reviewFilter === 'skipped' ? 'primary' : '') + '" data-e64="filter" data-v="skipped">Пропущено (' + sc.skipped + ')</button>'
      + '  <button type="button" class="btn ' + (reviewFilter === 'ok' ? 'primary' : '') + '" data-e64="filter" data-v="ok">Верно (' + sc.correct + ')</button>'
      + '</div>'
      + (items || '<p class="note">В выбранном фильтре вопросов нет.</p>')
      + '</div>';
  }

  function startNew() {
    var prev = sessionOk();
    if (prev && !prev.submitted && !window.confirm('Начать новую симуляцию 64? Текущая незавершённая попытка (' + Object.keys(prev.answers).length + ' из 64 отвечено) будет сохранена в истории как прерванная.')) return;
    if (prev && !prev.submitted) {
      var abEntry = { mode: 'exam64', date: new Date().toISOString(), abandoned: true, answered: Object.keys(prev.answers).length, size: E.TOTAL, seed: prev.seed };
      appendHistory(abEntry);
      if (window.M1Progress && window.M1Progress.recordExam64Abandoned) window.M1Progress.recordExam64Abandoned(abEntry);
    }
    var seed = Math.floor(Math.random() * 4294967296) >>> 0;
    var gen = E.generateExam(Q, seed, { orderedBySection: bySectionMode });
    if (!gen.ok) { renderHome(gen.error === 'INSUFFICIENT_POOL' ? 'Недостаточно вопросов: ' + gen.shortfall.reason : 'Внутренняя ошибка сборки: ' + (gen.reason || gen.error)); return; }
    reviewFilter = 'all';
    if (!save({ startedAt: Date.now(), seed: gen.seed, order: gen.order, sectionOf: gen.sectionOf, perms: gen.perms, bankFingerprint: gen.bankFingerprint, orderedBySection: !!gen.orderedBySection, answers: {}, cursor: 0, submitted: false })) return;
    renderExam();
  }

  function save(ex) {
    if (E.writeSession(store, ex)) return true;
    E.useMemory();
    E.writeSession(store, ex);
    return true;
  }

  window.leave64=function(){active=false;};
  window.refresh64Marks=function(){if(active && view==='review') renderReview();};
  window.resume64 = renderExam;
  window.renderExam64Home = renderHome;

  function submit() {
    var ex = sessionOk(); if (!ex || ex.submitted) return;
    var n = Object.keys(ex.answers).length, un = E.TOTAL - n;
    var msg = un > 0
      ? 'Отправить тест? Отвечено ' + n + ' из 64 (осталось без ответа: ' + un + '). Пропущенные вопросы не засчитываются как верные, а изменить ответы после отправки нельзя.'
      : 'Отправить тест? Вы ответили на все 64 вопроса. После отправки изменить ответы будет нельзя.';
    if (!window.confirm(msg)) return;
    ex.submitted = true;
    save(ex);
    var sc = E.score(ex, Q);
    if (window.M1Progress) window.M1Progress.recordExam64(ex,sc);
    appendHistory({ seed:ex.seed, startedAt:ex.startedAt, size:64, answered:sc.answered, date: new Date().toISOString(), abandoned: false, correct: sc.correct, wrong: sc.wrong, skipped: sc.skipped, percent: sc.percent, passed: sc.passed, strictPassed: sc.strictPassed, bySection: sc.bySection, bankFingerprint: ex.bankFingerprint });
    reviewFilter = 'all';
    renderReview();
  }

  function handle(action, v) {
    if (action === 'root') return;
    if (action === 'new') return startNew();
    if (action === 'resume') return renderExam();
    if (action === 'review') return renderReview();
    if (action === 'home') return renderHome();
    if (action === 'strict') {
      strictTarget = !strictTarget;
      try { store.setItem('m1trainer.v66.exam64.strict', strictTarget ? '1' : '0'); } catch (e) {}
      return;
    }
    if (action === 'filter') {
      reviewFilter = String(v || 'all');
      return renderReview();
    }
    if (action === 'diff') {
      var yD = window.scrollY || window.pageYOffset || 0;
      if (window.M1Progress && window.M1Progress.toggleDifficult) window.M1Progress.toggleDifficult(String(v || ''));
      renderReview();
      window.scrollTo(0, yD);
      return;
    }
    if (action === 'open-diff') {
      if (window.M1Progress && window.M1Progress.openDifficultPractice) {
        active = false;
        window.M1Progress.openDifficultPractice();
      }
      return;
    }
    if (action === 'drill-missed') {
      var exR = sessionOk();
      if (exR && exR.submitted && window.M1Progress && window.M1Progress.startCustomDrill) {
        var scR = E.score(exR, Q);
        var ids = scR.rows.filter(function (r) { return !r.ok; }).map(function (r) { return r.id; });
        if (ids.length) { active = false; window.M1Progress.startCustomDrill(ids); return; }
      }
      return;
    }
    var ex = sessionOk(); if (!ex || ex.submitted) return renderHome();
    if (action === 'pick') {
      var y = window.scrollY || window.pageYOffset || 0;
      ex.answers[ex.order[ex.cursor]] = +v;
      if (!ex.answerTimes || typeof ex.answerTimes !== 'object' || Array.isArray(ex.answerTimes)) ex.answerTimes={};
      ex.answerTimes[ex.order[ex.cursor]]=Date.now();
      save(ex);
      renderExam();
      window.scrollTo(0, y);
      return;
    }
    if (action === 'skip') {
      for (var step = 1; step < E.TOTAL; step++) {
        var i = (ex.cursor + step) % E.TOTAL;
        if (ex.answers[ex.order[i]] === undefined) return handle('goto', i);
      }
      if (ex.answers[ex.order[ex.cursor]] === undefined) {
        return window.alert('Остался только текущий вопрос без ответа.');
      }
      return window.alert('Все 64 вопроса имеют ответы. Можно нажать «Отправить тест».');
    }
    if (['next','prev','goto','home','new','resume','review','submit'].includes(action)) window.scrollTo(0,0);
    if (action === 'next') { ex.cursor = Math.min(E.TOTAL - 1, ex.cursor + 1); save(ex); return renderExam(); }
    if (action === 'prev') { ex.cursor = Math.max(0, ex.cursor - 1); save(ex); return renderExam(); }
    if (action === 'goto') {
      var idx = +v;
      if (Number.isInteger(idx) && idx >= 0 && idx < E.TOTAL) { ex.cursor = idx; save(ex); return renderExam(); }
      return;
    }
    if (action === 'submit') return submit();
  }

  document.addEventListener('click', function (e) {
    var nav = e.target.closest && e.target.closest('nav button[data-mode]');
    if (nav) { if (nav.dataset.mode === 'exam64') renderHome(); else active = false; return; }
    var b = e.target.closest && e.target.closest('[data-e64]');
    if (!b || b.disabled) return;
    if (b.tagName === 'INPUT' && b.type === 'checkbox') return;
    handle(b.dataset.e64, b.dataset.v);
  });
  document.addEventListener('change', function (e) {
    if (e.target && e.target.dataset && e.target.dataset.e64 === 'strict') {
      strictTarget = !!e.target.checked;
      try { store.setItem('m1trainer.v66.exam64.strict', strictTarget ? '1' : '0'); } catch (err) {}
    } else if (e.target && e.target.dataset && e.target.dataset.e64 === 'bysec') {
      bySectionMode = !!e.target.checked;
      try { store.setItem('m1trainer.v67.exam64.bySection', bySectionMode ? '1' : '0'); } catch (err) {}
    }
  });
  document.addEventListener('submit', function (e) {
    if (e.target && e.target.id === 'e64Jump') {
      e.preventDefault();
      var inp = document.getElementById('e64Num');
      if (inp) handle('goto', Number(inp.value) - 1);
    }
  });
  document.addEventListener('keydown', function (e) {
    if (!active || view !== 'exam' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
    if (/^[1-4]$/.test(e.key)) handle('pick', +e.key - 1);
    else if (e.key === 'ArrowRight') handle('next');
    else if (e.key === 'ArrowLeft') handle('prev');
  });

  window.addEventListener('storage', function (e) {
    if (!active) return;
    if (e.key === E.KEY && storageOk) {
      if (view === 'exam') renderExam();
      else if (view === 'review') renderReview();
      else renderHome('Состояние симуляции 64 обновлено из другой вкладки.');
    }
  });

  try {
    const initial=E.readSession(store,Q);
    if(initial.status!=='ok' && initial.status!=='none') lastStatus=initial;
    if (window.M1Progress?.mode()==='exam64') renderHome();
  } catch (e) {}
})();

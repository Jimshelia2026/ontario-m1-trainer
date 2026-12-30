/* Ontario M1 Trainer v6.7.1 — ядро обучения, интервального повторения, трудных вопросов, прогресса и симуляции M1 */
(function () {
  "use strict";

  // ---------- Данные ----------
  const ALL = window.M1_QUESTIONS || [];
  const LEGACY_MAP = window.M1_LEGACY_ID_MAP || {};
  const STUDY_STATUSES = new Set(["VERIFIED", "CORRECTED_AND_VERIFIED", "VERIFIED_WITH_LIMITATIONS"]);
  const Q = ALL.filter(q => q.studyEligible === true && q.needsReview !== true && STUDY_STATUSES.has(q.verificationStatus || q.status) && q.status !== "QUARANTINED");
  const QUAR = ALL.length - Q.length;
  const byId = Object.fromEntries(Q.map(q => [q.id, q]));
  const QV = Object.fromEntries(ALL.map(q => [q.id, q.v || 1]));
  const SIGNS = window.M1_SIGNS || [];
  const sigById = Object.fromEntries(SIGNS.map(s => [s.id, s]));
  const CATS = window.M1_CATEGORIES || {};
  const LESSONS = window.M1_LESSONS || [];
  const TOPICS = [...new Set(Q.map(q => q.topic))];
  const SECTIONS = ["signs", "rules", "motorcycle"];
  const SEC_RU = { signs: "Дорожные знаки", rules: "Правила движения", motorcycle: "Управление мотоциклом" };
  const L = ["A", "B", "C", "D"];
  const DIFF = { easy: "Лёгкий", medium: "Средний", hard: "Сложный" };
  const INTERVALS = [0, 1, 3, 7, 14, 30];
  const KEY = "m1trainer.v3", OLD = "m1trainer.v2", FORMAT = "m1-progress", BANK_VER = 671;
  const VALID_MODES = ["learn", "practice", "exam", "exam64", "mistakes", "signs", "progress", "lessons"];

  // Детерминированный отпечаток банка (идентичен exam64.js; работает и при автономной загрузке app.js)
  const FP_FIELDS = ["id", "q", "options", "correct", "explanation", "source", "examSection", "conceptId", "signId",
    "signFamily", "topicL2", "examEligible", "needsReview", "verificationStatus", "status", "v"];
  function cyrb53(str) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
      const ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
  }
  function computeBankFingerprint(questions) {
    const list = (questions || []).slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const text = list.map(q => JSON.stringify(FP_FIELDS.map(f => (q[f] === undefined ? null : q[f])))).join("\n");
    return "b" + list.length + "-" + cyrb53(text);
  }
  const BANK_FP = computeBankFingerprint(ALL);

  // ---------- Утилиты ----------
  const dayNow = () => Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / 864e5);
  const dayStr = d => new Date(d * 864e5).toLocaleDateString("ru-RU", { timeZone: "UTC" });
  const tsStr = ts => ts ? new Date(ts).toLocaleDateString("ru-RU") : "—";
  const fmtPct = (num, den) => den ? (Math.round(num * 1000 / den) / 10).toFixed(1) + "%" : "0.0%";
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const shuffle = a => { const r = a.slice(); for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };
  const $ = s => document.querySelector(s);

  // ---------- Хранилище: защита от сбоев, безопасная миграция попыток, без пинг-понга между вкладками ----------
  let storageOk = true, storageMsg = "", tabNotice = "";
  let suppressSave = false;
  let lastSavedRev = 0;
  let S;
  let examMenu = false, pendingSize = null, examReviewFilter = "all";

  function probeStorage() {
    try {
      if (typeof localStorage === "undefined") return false;
      localStorage.setItem("__m1_v661_probe__", "1");
      if (typeof localStorage.removeItem === "function") localStorage.removeItem("__m1_v661_probe__");
      return true;
    } catch (e) {
      return false;
    }
  }

  function blank() {
    return {
      v: 3, bankVersion: BANK_VER, _rev: 0, _updatedAt: Date.now(),
      log: [], roundDone: [], customDrill: [], lastMode: "learn", exam64Recorded: {},
      ui: { mode: "learn", scope: "all", sscope: "all", idx: 0, learnIdx: {}, learnId: {}, sidx: 0, lesson: 0, signSub: "learn", pracMode: "seq" },
      studyLog: [], drills: {}, stats: {}, sbm: {}, sstats: {}, lessonsDone: {}, signsSeen: {}, lorder: {},
      pr: null, exam: null, examHistory: [], sq: null, sqOk: 0, sqN: 0,
      session: { n: 0, ok: 0 }, fs: 18, dark: false, lastMistakeReview: null, notice: ""
    };
  }

  const validOrder = p => Array.isArray(p) && p.length === 4 && [0,1,2,3].every(n => p.includes(n));
  const objectMap = o => o && typeof o === "object" && !Array.isArray(o);
  const currentId = id => Object.hasOwn(LEGACY_MAP, id) ? LEGACY_MAP[id] : id;
  const cleanIds = ids => [...new Set((Array.isArray(ids) ? ids : []).map(currentId).filter(id => typeof id === "string" && Object.hasOwn(byId,id)))];
  const markedReview = s => !!s.review || s.mark === "review";
  const tick = t => Math.max(Date.now(), (Number(t)||0)+1);

  // Выполняется после загрузки и импорта. Исторические баллы и перестановки экзаменов не меняем.
  function normalizeState() {
    const d = blank();
    for (const key of Object.keys(d)) {
      if (objectMap(d[key]) && !objectMap(S[key])) S[key] = d[key];
      if (Array.isArray(d[key]) && !Array.isArray(S[key])) S[key] = [];
    }
    for (const k of ["scope","sscope"]) if (typeof S.ui[k] !== "string" || ["constructor","__proto__","prototype"].includes(S.ui[k])) S.ui[k] = "all";
    for (const k of ["idx","lesson","sidx"]) if (!Number.isSafeInteger(S.ui[k]) || S.ui[k]<0) S.ui[k] = 0;
    for (const k of ["learnIdx","learnId"]) if (!objectMap(S.ui[k])) S.ui[k] = {};
    S.fs = Number.isFinite(S.fs) ? Math.max(14,Math.min(S.fs,26)) : 18;
    S.ui.lesson=Math.min(S.ui.lesson, Math.max(0,LESSONS.length-1));
    for(const [k,v] of Object.entries(S.ui.learnId)) S.ui.learnId[k]=currentId(v);
    for(const [k,v] of Object.entries(S.sstats)) if(!objectMap(v)) delete S.sstats[k];
    if (!VALID_MODES.includes(S.lastMode)) S.lastMode="learn";
    if (!Number.isSafeInteger(S._rev) || S._rev < 0) S._rev=0;
    for (const k of ["n","ok"]) if (!Number.isSafeInteger(S.session[k])) S.session[k]=0;
    for (const k of ["customDrill","roundDone"]) S[k]=cleanIds(S[k]);
    if (S.bankVersion!==BANK_VER) {
      // В старой карточке проверялась другая ситуация. Не приписываем прежний ответ новой задаче.
      for (const row of S.log) if (row?.id==="m1-v67-035") row.legacyTitle="Торможение в повороте (старая редакция)";
    }
    S.examHistory = S.examHistory.filter(objectMap).sort((a,b)=>String(a.date||"").localeCompare(String(b.date||"")));
    for(const k of ["log","studyLog"]) S[k] = S[k].filter(objectMap).map(x=>({...x,id:currentId(x.id)})).sort((a,b)=>(a.time||0)-(b.time||0));
    for(const [id,x] of Object.entries(S.stats)){
      if(!objectMap(x) || !id.startsWith("m1-")) { delete S.stats[id]; continue; }
      for(const k of ["c","w","streak","skipped","lvl"]) if(!Number.isSafeInteger(x[k]) || x[k]<0) x[k]=0;
      x.lvl=Math.min(x.lvl,INTERVALS.length-1);
      x.rightDays=[...new Set(Array.isArray(x.rightDays)?x.rightDays.filter(Number.isInteger):[])].sort((a,b)=>a-b);
      if (x.mark==="review") { x.review=true; x.mark=null; }
      if (x.lastWrong===undefined) x.lastWrong=x.w?0:null;
    }
    for(const [key,p] of Object.entries(S.drills)){
      if (!objectMap(p)) { delete S.drills[key]; continue; }
      p.done=cleanIds(p.done);
      if (!validPractice(p.pr)) p.pr=null;
    }
    if (S.sq && (!objectMap(S.sq) || !Object.hasOwn(sigById,S.sq.id) || !Array.isArray(S.sq.opts) || S.sq.opts.length!==4 || S.sq.opts.some(v=>!objectMap(v)||typeof v.ru!=="string") || S.sq.opts.filter(v=>v.isCorrect).length!==1 || !S.sq.opts.some(v=>v.isCorrect && v.ru===sigById[S.sq.id].ru))) S.sq=null;
  }
  function validPractice(p) {
    return p && typeof p.id==="string" && Object.hasOwn(byId,p.id) && validOrder(p.order) && (p.qv!==undefined ? p.qv===QV[p.id] : !(S.bankVersion!==BANK_VER && byId[p.id].changed671)) &&
      (!p.done || (Number.isInteger(p.last) && p.last>=0 && p.last<4 && p.ok===(p.order[p.last]===byId[p.id].correct)));
  }
  function stashDrill(){
    S.drills[S.ui.scope]={pr:S.pr, done:S.roundDone};
  }
  function switchScope(scope, restart=false) {
    stashDrill();
    const saved=restart?null:S.drills[scope];
    S.ui.scope=scope; S.pr=saved?.pr||null; S.roundDone=saved?.done||[];
  }
  function save() {
    if (suppressSave) return true;
    if (storageOk && lastSavedRev) {
      try {
        const other=JSON.parse(localStorage.getItem(KEY)||"null");
        if (other && other.bankVersion===BANK_VER && other._rev>lastSavedRev) mergeIncomingState(other);
      } catch (_) {}
    }
    stashDrill();
    S._rev = (S._rev || 0) + 1;
    S._updatedAt = Date.now();
    lastSavedRev = S._rev;
    if (!storageOk) return false;
    try {
      localStorage.setItem(KEY, JSON.stringify(S));
      return true;
    } catch (e) {
      storageOk = false;
      storageMsg = "Не удаётся сохранить прогресс в браузере (недостаточно места или приватный режим). Прогресс этой сессии не сохранится после закрытия вкладки — сделайте JSON-экспорт.";
      return false;
    }
  }

  function mergeStatRecords(dst, src) {
    if (!src) return dst;
    dst.seen = !!(dst.seen || src.seen);
    dst.c = (dst.c || 0) + (src.c || 0);
    dst.w = (dst.w || 0) + (src.w || 0);
    dst.skipped = (dst.skipped || 0) + (src.skipped || 0);
    dst.bm = !!(dst.bm || src.bm);
    if (src.mark==="difficult" || (!dst.mark && src.mark)) dst.mark = src.mark;
    dst.review=markedReview(dst)||markedReview(src);
    dst.lastWrongAt=Math.max(dst.lastWrongAt||0,src.lastWrongAt||0)||null;
    if (src.difficultAt) dst.difficultAt = Math.max(dst.difficultAt || 0, src.difficultAt);
    if (src.lastWrong !== null && src.lastWrong !== undefined) {
      dst.lastWrong = dst.lastWrong === null || dst.lastWrong === undefined ? src.lastWrong : Math.max(dst.lastWrong, src.lastWrong);
    }
    if (src.lastAttempt) {
      dst.lastAttempt = Math.max(dst.lastAttempt || 0, src.lastAttempt);
    }
    const days = new Set([...(dst.rightDays || []), ...(src.rightDays || [])]);
    dst.rightDays = [...days].sort((a, b) => a - b);
    if (dst.lastWrong!=null) dst.rightDays=dst.rightDays.filter(d=>d>=dst.lastWrong);
    dst.streak = dst.rightDays.length ? Math.max(dst.streak || 0, src.streak || 0) : 0;
    dst.lvl = Math.min(dst.rightDays.length,Math.max(dst.lvl || 0, src.lvl || 0));
    if (dst.due === null || dst.due === undefined) dst.due = src.due ?? null;
    else if (src.due !== null && src.due !== undefined) dst.due = Math.min(dst.due, src.due);
    return dst;
  }

  function migrateLegacyIds() {
    normalizeState();
    if (!S.stats || typeof S.stats !== "object") S.stats = {};
    Object.keys(LEGACY_MAP).forEach(oldId => {
      if (!S.stats[oldId]) return;
      const targetId = LEGACY_MAP[oldId];
      if (!S.stats[targetId]) {
        S.stats[targetId] = S.stats[oldId];
      } else {
        mergeStatRecords(S.stats[targetId], S.stats[oldId]);
      }
      delete S.stats[oldId];
    });
    Object.keys(S.stats).forEach(id => {
      const s = S.stats[id];
      if (!s || typeof s !== "object") return;
      if (typeof s.skipped !== "number") s.skipped = 0;
      if ((s.c || 0) === 0 && (s.w || 0) === 0 && s.skipped === 0 && s.due === 0) {
        s.due = null;
      }
    });
  }

  // Строгая валидация обычной «Симуляции M1» (ids, order, ans, cursor, версии вопросов, отпечаток банка)
  function validateOrdinaryExam(ex, sourceBankVer) {
    const fail = reason => ({ ok: false, reason });
    if (!ex || typeof ex !== "object") return fail("структура симуляции повреждена");
    if (ex.legacySubmitted) { ex.submitted=true; ex.recorded=true; return { ok: true, legacySubmitted: true }; }
    if (typeof ex.submitted!=="boolean" || (ex.recorded && !ex.submitted)) return fail("статус попытки не согласован");
    if (!Array.isArray(ex.ids) || !ex.ids.length) return fail("список вопросов отсутствует");
    if (!ex.order || typeof ex.order !== "object" || Array.isArray(ex.order)) return fail("отсутствует порядок вариантов");
    if (!ex.ans || typeof ex.ans !== "object" || Array.isArray(ex.ans)) return fail("отсутствует карта ответов");
    if (!Number.isInteger(ex.i) || ex.i < 0 || ex.i >= ex.ids.length) return fail("позиция курсора вне границ теста");
    if(ex.bankFingerprint==="b448-ade6f32c339e6702" && ex.ids.every(id=>ex.qvs?.[id]===QV[id])) {
      ex.bankFingerprint=BANK_FP; ex.bankVersion=BANK_VER;
    }
    if (ex.bankFingerprint && ex.bankFingerprint !== BANK_FP) return fail("банк вопросов изменился");

    const seen = new Set();
    const isOlderBank = (ex.bankVersion !== undefined ? ex.bankVersion : sourceBankVer) !== BANK_VER;
    for (const id of ex.ids) {
      if (typeof id !== "string" || seen.has(id)) return fail("дубликат или неверный ID вопроса");
      seen.add(id);
      if (!Object.hasOwn(byId,id)) return fail("вопрос «" + id + "» отсутствует или объединён в новом банке");
      const perm = ex.order[id];
      if (!validOrder(perm)) {
        return fail("нарушена перестановка вариантов для «" + id + "»");
      }
      if (ex.qvs && ex.qvs[id] !== undefined && ex.qvs[id] !== (QV[id] || 1)) {
        return fail("изменилась версия вопроса «" + id + "»");
      }
      // Если попытка из более ранней версии банка без qvs/bankFingerprint, а вопрос обновлялся (v > 1), пересчёт/продолжение небезопасны
      if (isOlderBank && ex.qvs?.[id] === undefined && (QV[id] || 1) > 1) {
        return fail("формулировка или варианты вопроса «" + id + "» обновились в новой версии");
      }
    }
    for (const k of Object.keys(ex.ans)) {
      const a = ex.ans[k];
      if (!seen.has(k) || !Number.isInteger(a) || a < 0 || a > 3) {
        return fail("сохранённый ответ не соответствует списку вопросов");
      }
    }
    return { ok: true };
  }

  function findHistoricalSummary(rawEx) {
    if (!rawEx || !Array.isArray(S.examHistory)) return null;
    const sz = Array.isArray(rawEx.ids) ? rawEx.ids.length : (rawEx.size || 0);
    const options=S.examHistory.filter(h=>h && !h.abandoned && h.mode!=="exam64" && h.size===sz);
    const match=rawEx.startedAt && options.find(h=>h.startedAt===rawEx.startedAt);
    if (!match && (options.length!==1 || (rawEx.startedAt && options[0].startedAt))) return null;
    for (let k = S.examHistory.length - 1; k >= 0; k--) {
      const h = S.examHistory[k];
      if (h === (match||options[0])) {
        return {
          correct: h.correct, wrong: h.wrong, skipped: h.skipped,
          answered: h.answered, total: h.size || sz, percent: h.percent,
          bySection: h.bySection || null, date: h.date || null
        };
      }
    }
    return null;
  }

  function reconcileOrdinaryExam(oldBankVersion) {
    if (!S.exam) return;
    const rawEx = S.exam;
    const v = validateOrdinaryExam(rawEx, oldBankVersion);
    if (v.ok) {
      // Дополняем метаданные совместимой активной попытки (если ещё не было)
      if (!rawEx.legacySubmitted) {
        if (!rawEx.bankFingerprint) rawEx.bankFingerprint = BANK_FP;
        if (!rawEx.bankVersion) rawEx.bankVersion = BANK_VER;
        if (!rawEx.qvs) rawEx.qvs = Object.fromEntries(rawEx.ids.map(id => [id, QV[id] || 1]));
      }
      return;
    }

    // Сохраняем сырую прежнюю попытку в резервный ключ без потерь (если хранилище доступно)
    let rawBackedUp = false;
    if (storageOk) {
      try {
        localStorage.setItem(KEY + ".staleExam." + Date.now(), JSON.stringify(rawEx));
        rawBackedUp = true;
      } catch (e) {}
    }

    const totalLen = Array.isArray(rawEx.ids) ? rawEx.ids.length : (Number(rawEx.size) || 0);
    const ansCount = rawEx.ans && typeof rawEx.ans === "object" ? Object.keys(rawEx.ans).length : (Number(rawEx.answered) || 0);

    if (rawEx.submitted) {
      // Завершённую старую попытку НИКОГДА не пересчитываем и не записываем повторно в examHistory!
      S.exam = {
        legacySubmitted: true, submitted: true, recorded: true,
        reason: v.reason, size: totalLen, answered: ansCount,
        summary: rawEx.summary || findHistoricalSummary(rawEx),
        startedAt: rawEx.startedAt || null, rawBackedUp
      };
      S.notice = "Завершённая симуляция M1 относилась к прежней версии банка вопросов. Её исходный итог сохранён без пересчёта; поштучный разбор старой версии недоступен.";
      return;
    }

    // Незавершённую несовместимую попытку архивируем ровно один раз (идемпотентно)
    const archKey = "stale-exam:" + (rawEx.startedAt || rawEx.started || 0) + ":" + totalLen + ":" + ansCount + ":" + (Array.isArray(rawEx.ids) ? rawEx.ids.slice(0, 3).join(",") : "");
    const alreadyArchived = S.examHistory.some(h => h && h.archiveKey === archKey);
    if (!alreadyArchived) {
      S.examHistory.push({
        mode: "exam", abandoned: true, reason: "bank-updated", archiveKey: archKey,
        date: new Date().toISOString(), size: totalLen, answered: ansCount
      });
    }
    S.exam = null;
    S.notice = "Незавершённая симуляция M1 относилась к прежней версии банка (" + v.reason + ") и перенесена в историю как прерванная"
      + (rawBackedUp ? " (исходная копия сохранена в резервном ключе)." : ".")
      + " Статистика и история сохранены — можно начать новую симуляцию.";
  }

  function reconcilePractice() {
    if (!S.pr) return;
    if (!validPractice(S.pr)) {
      S.pr = null;
    }
  }

  function migrateBank(oldVersion) {
    if (oldVersion === BANK_VER) {
      reconcileOrdinaryExam(oldVersion);
      reconcilePractice();
      return;
    }
    if (oldVersion === 64 || oldVersion === 65 || oldVersion === 66 || oldVersion === 661 || oldVersion === 670 || oldVersion === 652) {
      reconcilePractice();
      reconcileOrdinaryExam(oldVersion);
      S.bankVersion = BANK_VER;
      return;
    }
    // Совсем старые версии (< 64)
    reconcileOrdinaryExam(oldVersion);
    if (S.pr || S.sq) {
      if (!S.notice) S.notice = "Банк вопросов обновлён: прежние незавершённые задания заменены. История ответов сохранена.";
    }
    S.pr = null; S.sq = null; S.bankVersion = BANK_VER;
  }

  function migrateQuestionVersions() {
    Object.keys(S.stats).forEach(id => {
      const s = S.stats[id];
      if (!s) return;
      if (s.qv === undefined) s.qv = 1;
      const cur = QV[id];
      if (cur !== undefined && s.qv < cur) {
        s.streak = 0; s.rightDays = []; s.lvl = 0;
        if ((s.c || 0) + (s.w || 0) > 0) s.due = dayNow();
        s.qv = cur;
      }
    });
  }

  function load() {
    S = blank();
    if (!probeStorage()) {
      storageOk = false;
      storageMsg = "Не удалось записать данные. Попробуем прочитать прежний прогресс. Новые ответы сохраните через экспорт JSON до закрытия страницы.";
    }
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { storageOk = false; storageMsg = "Хранилище браузера недоступно: прогресс не сохраняется."; return; }
    if (raw) {
      try {
        const d = JSON.parse(raw);
        if (!objectMap(d)) throw new Error("not-object");
        S = Object.assign(blank(), d);
        S.ui = Object.assign(blank().ui, d.ui || {});
        if (!VALID_MODES.includes(S.ui.mode)) S.ui.mode = "learn";
        if (!S.ui.learnIdx || typeof S.ui.learnIdx !== "object") S.ui.learnIdx = {};
        if (!Array.isArray(S.examHistory)) S.examHistory = [];
        if (!Array.isArray(S.log)) S.log = [];
        if (!Array.isArray(S.roundDone)) S.roundDone = [];
        if (!Array.isArray(S.customDrill)) S.customDrill = [];
        migrateLegacyIds();
        migrateBank(d.bankVersion);
      } catch (e) {
        try { localStorage.setItem(KEY + ".broken." + Date.now(), raw); } catch (_) {storageOk=false;}
        S = blank();
        storageMsg = !storageOk ? "Не удалось прочитать данные. Оригинал оставлен в хранилище. Новые ответы доступны до закрытия страницы." : "Сохранённые данные повреждены. Резервная копия сохранена, начат чистый файл прогресса.";
      }
    } else {
      try {
        const old = localStorage.getItem(OLD);
        if (old) {
          const o = JSON.parse(old);
          S.stats = o.stats || {}; S.sbm = o.sbm || {}; S.sstats = o.sstats || {};
          S.fs = typeof o.fs === "number" ? o.fs : 18; S.dark = !!o.dark;
          S.lastMistakeReview = o.lastMistakeReview || null;
          S.notice = "Прогресс перенесён из предыдущей версии. Старые данные не удалены.";
          migrateLegacyIds();
        }
      } catch (e) { storageMsg = "Старые данные не удалось прочитать; начат новый прогресс."; }
    }
    migrateQuestionVersions();
    save();
  }
  load();

  // ---------- Статистика и прозрачное интервальное повторение ----------
  function rd(id) {
    return S.stats[id] || { seen: false, c: 0, w: 0, skipped: 0, streak: 0, lvl: 0, due: null, rightDays: [], lastWrong: null, lastAttempt: null, bm: false, mark: null };
  }
  function wr(id) {
    return S.stats[id] || (S.stats[id] = { qv: QV[id] || 1, seen: false, c: 0, w: 0, skipped: 0, streak: 0, lvl: 0, due: null, rightDays: [], lastWrong: null, lastAttempt: null, bm: false, mark: null });
  }
  function answeredOnce(id) { const s = S.stats[id]; return !!s && (s.c + s.w) > 0; }
  function mastered(id) { const s = S.stats[id]; return !!s && s.streak >= 3 && new Set(s.rightDays || []).size >= 2; }
  function isMistake(id) { const s = S.stats[id]; return !!s && s.w > 0 && s.lastWrong !== null && !mastered(id); }
  function isSkipped(id) { const s = S.stats[id]; return !!s && (s.skipped || 0) > 0 && !mastered(id); }
  function isDue(id) {
    const s = S.stats[id];
    if (!s) return false;
    if (markedReview(s)) return true;
    const hasAttempt = (s.c + s.w) > 0 || (s.skipped || 0) > 0;
    return hasAttempt && typeof s.due === "number" && s.due <= dayNow();
  }
  function statusOf(id) {
    const s = S.stats[id];
    if (!s || (!s.seen && (s.c + s.w + (s.skipped || 0)) === 0)) return "new";
    if (mastered(id)) return "mastered";
    if (isMistake(id) || isDue(id)) return "review";
    return "learning";
  }
  const STATUS_LABEL = { new: "Новый", learning: "Изучается", review: "Нужно повторить", mastered: "Освоен" };
  function statusReason(id) {
    const st = statusOf(id), s = rd(id);
    if (st === "new") return "Вопрос ещё не открывался.";
    if (st === "mastered") return "Освоен: 3 верных ответа подряд минимум в 2 разных дня. История ошибок сохранена.";
    if (isMistake(id)) return "Ранее была ошибка (ошибок всего: " + s.w + ", попыток: " + (s.c + s.w) + "). Снимется после трёх верных ответов подряд как минимум в два разных дня.";
    if (isDue(id)) return "Пора повторить по интервальному расписанию (шаги: 1 → 3 → 7 → 14 → 30 дней).";
    return "Просмотрен или есть верные ответы, освоение продолжается.";
  }

  function logAnswer(id, ok, mode, skipped = false, answeredAt) {
    S.log.push({ qv:QV[id] || 1, uid: Date.now().toString(36)+"-"+Math.random().toString(36).slice(2), time: Date.now(), answeredAt: skipped ? null : Number.isSafeInteger(answeredAt) && answeredAt>0 && answeredAt<=Date.now() ? answeredAt : null, id, ok: !!ok, skipped: !!skipped, mode });

  }

  function recordAnswer(id, ok, persist = true, modeOverride = null, skipped = false, answeredAt = null) {
    const s = wr(id), t = dayNow();
    logAnswer(id, ok, modeOverride || (persist ? S.ui.mode : "exam64"), skipped, answeredAt);
    s.seen = true;
    s.lastAttempt = S.log[S.log.length-1].time;
    if (skipped) {
      s.skipped = (s.skipped || 0) + 1;
      if (!mastered(id)) s.due = t;
    } else if (ok) {
      s.c++; s.streak++;
      if (!Array.isArray(s.rightDays)) s.rightDays = [];
      if (!s.rightDays.includes(t)) s.lvl = Math.min((s.lvl || 0) + 1, INTERVALS.length - 1);
      s.due = t + INTERVALS[s.lvl];
      if (!s.rightDays.includes(t)) s.rightDays.push(t);
    } else {
      s.w++; s.rightDays = []; s.streak = 0; s.lvl = 0; s.due = t; s.lastWrong = t; s.lastWrongAt = s.lastAttempt;
    }
    if (persist) save();
  }

  window.M1Progress = {
    mode(){return S.ui.mode;},
    archive64(entry){
      if (S.examHistory.some(h=>h.archiveKey===entry.archiveKey)) return;
      S.examHistory.push(entry); save();
    },
    recordExam64(ex, sc) {
      if (!ex || !ex.submitted || !sc || !Array.isArray(sc.rows) || sc.rows.length !== 64 || sc.rows.some(row => !byId[row.id])) return false;
      const key = [ex.previousBank || ex.bankFingerprint, ex.seed, ex.startedAt].join(":");
      if (S.exam64Recorded[key] || S.examHistory.some(h=>h.key===key)) return false;
      for (const row of sc.rows) {
        recordAnswer(row.id, row.ok, false, "exam64", !!row.skipped, ex.answerTimes?.[row.id]);
      }
      S.exam64Recorded[key] = true;
      S.examHistory.push({
        mode: "exam64", key, date: new Date().toISOString(), submitted: true, abandoned: false,
        correct: sc.correct, wrong: sc.wrong, skipped: sc.skipped, answered: sc.answered, size: 64,
        percent: sc.percent, bySection: sc.bySection, passed: sc.passed, strictPassed: sc.strictPassed
      });
      save();
      return true;
    },
    recordExam64Abandoned(entry) {
      if (!entry) return false;
      S.examHistory.push({
        mode: "exam64", date: entry.date || new Date().toISOString(),
        abandoned: true, answered: Number(entry.answered || 0), size: Number(entry.size || 64)
      });
      save();
      return true;
    },
    startCustomDrill(ids) {
      const valid = (ids || []).filter(id => byId[id]);
      if (!valid.length) return;
      switchScope("custom",true); S.customDrill = valid;
      S.roundDone = [];
      S.ui.mode = "practice";
      S.ui.scope = "custom";
      S.ui.pracMode = "seq";
      S.pr = null;
      pushModeHistory("practice"); save();
      render(); scrollToStageIfNeeded();
    },
    importFromJsonText(jsonText) {
      return applyImportJson(jsonText);
    },
    isDifficult(id) {
      return rd(id).mark === "difficult";
    },
    difficultCount() {
      return difficultIds().length;
    },
    toggleDifficult(id) {
      if (!Object.hasOwn(byId,id)) return false;
      const s = wr(id);
      s.mark = s.mark === "difficult" ? null : "difficult";
      s.markChangedAt = tick(s.markChangedAt);
      s.difficultAt = s.mark === "difficult" ? s.markChangedAt : null;
      if (!s.difficultAt) {
        const drill=S.drills.difficult;
        if (drill) {
          drill.done=drill.done.filter(x=>x!==id);
          if(drill.pr?.id===id) drill.pr=null;
        }
        if (S.ui.scope==="difficult") {
          S.roundDone=S.roundDone.filter(x=>x!==id);
          if(S.pr?.id===id) S.pr=null;
        }
      }
      save();
      return s.mark === "difficult";
    },
    openDifficultPractice() {
      switchScope("difficult"); S.ui.pracMode="seq"; S.ui.mode="practice";
      pushModeHistory("practice"); save(); render(); scrollToStageIfNeeded();
    },
    openDifficultLearn() {
      switchScope("difficult"); S.ui.mode="learn";
      pushModeHistory("learn"); save(); render(); scrollToStageIfNeeded();
    }
  };

  function weight(id) {
    const s = rd(id), t = dayNow();
    let w = !answeredOnce(id) ? 0.65 : (isDue(id) ? 1.2 : 0.15);
    if (s.w > 0 && !mastered(id)) w *= (1.4 + Math.min(s.w, 5) * 0.45);
    if (s.lastWrong !== null && t - s.lastWrong <= 1) w *= 2.0;
    if ((s.skipped || 0) > 0 && !mastered(id)) w *= 1.4;
    if (mastered(id)) w *= 0.25;
    if (s.mark === "difficult") w *= 1.8;
    if (s.mark === "easy") w *= 0.5;
    return Math.max(w, 0.02);
  }
  function pickWeighted(list, exclude) {
    const cand = list.length > 1 ? list.filter(i => i !== exclude) : list;
    const total = cand.reduce((a, id) => a + weight(id), 0);
    let r = Math.random() * total;
    for (const id of cand) { r -= weight(id); if (r <= 0) return id; }
    return cand[cand.length - 1];
  }

  // ---------- Выборки ----------
  const frequent = id => isMistake(id) && rd(id).w >= 2;
  const hardest = (a, b) => (rd(b).w - rd(a).w) || ((rd(b).skipped || 0) - (rd(a).skipped || 0)) || (rd(a).c - rd(b).c);
  const signMistake = id => S.sstats[id]?.w > 0 && !(S.sstats[id].streak >= 3);
  const reviewing = () => ["mistake", "frequent", "due", "skipped", "review", "difficult", "bookmark", "custom"].includes(S.ui.scope);

  function scopeIds() {
    let l = Q.map(q => q.id);
    const sc = S.ui.scope;
    if (sc === "custom") return (S.customDrill || []).filter(id => byId[id]);
    if (sc.startsWith("topic:")) { const t = sc.slice(6); l = l.filter(id => byId[id].topic === t); }
    else if (sc.startsWith("sec:")) { const sec = sc.slice(4); l = l.filter(id => byId[id].examSection === sec); }
    else if (sc === "unseen") l = l.filter(id => !answeredOnce(id));
    else if (sc === "due") l = l.filter(isDue).sort(hardest);
    else if (sc === "skipped") l = l.filter(isSkipped).sort(hardest);
    else if (sc === "bookmark") l = l.filter(id => rd(id).bm);
    else if (sc === "difficult") l = difficultIds();
    else if (sc === "review") l = l.filter(id => markedReview(rd(id)));
    else if (sc === "mistake") l = l.filter(isMistake).sort(hardest);
    else if (sc === "frequent") l = l.filter(frequent).sort(hardest);
    return l;
  }
  function signIds() {
    let l = SIGNS.map(s => s.id);
    if (S.ui.sscope.startsWith("cat:")) { const c = S.ui.sscope.slice(4); l = l.filter(id => sigById[id].category === c); }
    else if (S.ui.sscope === "wrong") l = l.filter(signMistake);
    else if (S.ui.sscope === "bookmark") l = l.filter(id => S.sbm[id]);
    return l;
  }

  const difficultIds = () => Q.map(q => q.id).filter(id => rd(id).mark === "difficult")
    .sort((a, b) => ((rd(b).difficultAt || 0) - (rd(a).difficultAt || 0)) || hardest(a, b));
  const signImgSrc = signId => (sigById[signId] && sigById[signId].img) ? sigById[signId].img : ("assets/signs/" + signId + ".jpg");
  function diffBtn(id) {
    const isDiff = rd(id).mark === "difficult";
    return `<button type="button" class="btn ${isDiff ? "diff-active" : ""}" data-act="mark" data-v="difficult" data-id="${esc(id)}" aria-pressed="${isDiff}">${isDiff ? "✓ Трудный вопрос" : "⚑ Трудный вопрос"}</button>`;
  }

  // ---------- Общие фрагменты ----------
  function imgFor(q, reveal = false) {
    if (!q.signId) return "";
    if (q.hideSignImage && !reveal) return "";
    return `<div class="signbox"><img src="${esc(signImgSrc(q.signId))}" alt="Дорожный знак, изображённый в вопросе"></div>`;
  }
  function meta(q, extra) {
    const s = rd(q.id), att = s.c + s.w;
    const attStr = att ? `<span>Попыток: ${att} (✓${s.c} / ✗${s.w}${s.skipped ? ` / ⏭${s.skipped}` : ""})</span>` : "";
    return `<div class="meta"><span class="badge">${esc(q.topic)}</span><span class="badge">${DIFF[q.difficulty] || ""}</span><span class="badge">${STATUS_LABEL[statusOf(q.id)]}</span>${extra ? `<span>${extra}</span>` : ""}${attStr}</div>`;
  }
  function emptyCard(text) {
    const msg=S.ui.scope==="difficult" ? "Пока нет трудных вопросов. Нажмите «⚑ Трудный вопрос» на карточке, чтобы добавить её сюда." : "В выбранном фильтре пока нет вопросов.";
    return `<div class="card"><p>${esc(text || msg)}</p><button type="button" class="btn" data-act="scope-all">Ко всем вопросам</button></div>`;
  }
  function activeNote() {
    return `<p class="note">Активный банк v6.7.1: ${Q.length} учебных вопросов · ${SIGNS.length} знаков и жестов${QUAR ? ` (отключено: ${QUAR})` : ""}.</p>`;
  }

  function preserveScroll(fn) {
    const y = typeof window !== "undefined" ? (window.scrollY || window.pageYOffset || 0) : 0;
    fn();
    if (typeof window !== "undefined" && typeof window.scrollTo === "function") {
      window.scrollTo(0, y);
    }
  }

  function scrollToStageIfNeeded() {
    const stage = $("#stage"), header = $("header");
    if (stage && stage.getBoundingClientRect && typeof window !== "undefined" && typeof window.scrollTo === "function") {
      const topY = Math.max(0, stage.getBoundingClientRect().top + (window.scrollY || 0) - (header?.offsetHeight || 0) - 8);
      if ((window.scrollY || 0) > topY) window.scrollTo(0, topY);
    }
  }

  function centerExamStrip() {
    const strip = $("#stage .exam-strip"), current = $("#stage .exam-strip .cur");
    if (strip && current) {
      strip.scrollLeft = Math.max(0, current.offsetLeft - (strip.clientWidth - current.offsetWidth) / 2);
    }
  }

  // ---------- Обучение ----------
  function getLearnIdx(l) {
    const sc = S.ui.scope;
    const pos=l.indexOf(S.ui.learnId?.[sc]);
    if (pos>=0) return pos;
    const raw = Number.isInteger(S.ui.learnIdx?.[sc]) ? S.ui.learnIdx[sc] : (sc==="all"?S.ui.idx:0);
    return Math.min(Math.max(0, raw || 0), Math.max(0, l.length - 1));
  }
  function setLearnIdx(val) {
    S.ui.idx = val;
    if (!S.ui.learnIdx || typeof S.ui.learnIdx !== "object") S.ui.learnIdx = {};
    S.ui.learnIdx[S.ui.scope] = val;
    S.ui.learnId[S.ui.scope]=scopeIds()[val]||null;
  }

  function renderLearn() {
    const l = scopeIds(), el = $("#stage");
    if (!l.length) { el.innerHTML = emptyCard(S.ui.scope === "due" ? "На сегодня повторов по расписанию нет." : undefined); return; }
    const idx = getLearnIdx(l);
    setLearnIdx(idx);
    const id = l[idx], q = byId[id], s = rd(id);
    if (!suppressSave && (!s.seen || S.studyLog.at(-1)?.id!==id)) {
      const time=Date.now(); wr(id).seen=true; wr(id).lastViewedAt=time;
      S.studyLog.push({id,time}); save();
    }
    const ord = learnOrder(id);
    const diffCnt = difficultIds().length;
    el.innerHTML = `<div class="card">
      <div class="study-head">${meta(q, `<strong>Вопрос ${idx + 1} из ${l.length}</strong>`)}${diffBtn(id)}</div>
      <div class="progress"><div style="width:${Math.round(100 * (idx + 1) / l.length)}%"></div></div>
      <div class="q">${esc(q.q)}</div>${imgFor(q, true)}
      ${ord.map((oi, i) => `<div class="opt ${oi === q.correct ? "correct" : ""}"><span class="letter">${L[i]}</span><span>${esc(q.options[oi])}</span>${oi === q.correct ? '<span class="mark">✓ Правильный ответ</span>' : ""}</div>`).join("")}
      <div class="expl"><strong>Почему:</strong> ${esc(q.explanation)}${q.misconception ? `<br><strong>Частое заблуждение:</strong> ${esc(q.misconception)}` : ""}</div>
      <div class="src">Источник: ${esc(q.source)} · ID: ${esc(q.id)}</div>
      <div class="row">
        <button type="button" class="btn" data-act="prev" ${idx === 0 ? "disabled" : ""}>← Назад</button>
        <div class="toolbar">
          <button type="button" class="btn ${s.bm ? "primary" : ""}" data-act="bm" data-id="${id}">⭐ Закладка</button>
          <button type="button" class="btn ${markedReview(s) ? "primary" : ""}" data-act="mark" data-v="review" data-id="${id}">Повторить</button>
          ${diffCnt && S.ui.scope !== "difficult" ? `<button type="button" class="btn subtle" data-act="difficult-practice">К трудным (${diffCnt})</button>` : ""}
        </div>
        <button type="button" class="btn primary" data-act="next" ${idx >= l.length - 1 ? "disabled" : ""}>Далее →</button>
      </div>
      <div class="exam-tools">
        <form class="jump-form" id="learnJump"><label>Перейти к № <input class="jump-input" id="learnNum" type="number" inputmode="numeric" min="1" max="${l.length}" value="${idx + 1}" required></label><button type="submit" class="btn">Открыть</button></form>
        ${activeNote()}
      </div></div>`;
  }

  function learnOrder(id) {
    if (!S.lorder) S.lorder = {};
    if (!validOrder(S.lorder[id])) {
      S.lorder[id] = shuffle([...Array(byId[id].options.length).keys()]);
      if (!suppressSave) save();
    }
    return S.lorder[id];
  }

  // ---------- Практика ----------
  function seqNext(l) { return l.find(id => reviewing() ? !S.roundDone.includes(id) : !answeredOnce(id)) || null; }
  function ensurePr(l) {
    const p = S.pr;
    if (p && l.includes(p.id)) return;
    const id = S.ui.pracMode === "seq" ? seqNext(l) : pickWeighted(l, p ? p.id : null);
    S.pr = id ? { id, qv:QV[id], order: shuffle([...Array(byId[id].options.length).keys()]), done: false, last: null, ok: null } : null;
    if (!suppressSave) save();
  }
  function pick(v) {
    const p = S.pr;
    if (!p || p.done) return;
    const q = byId[p.id], ok = p.order[v] === q.correct;
    p.done = true; p.last = v; p.ok = ok;
    S.session.n++; if (ok) S.session.ok++;
    recordAnswer(q.id, ok, true, "practice", false, Date.now());
    preserveScroll(render);
  }
  function nextPractice() {
    if (reviewing() && S.pr?.done && !S.roundDone.includes(S.pr.id)) S.roundDone.push(S.pr.id);
    S.pr = null; save(); render(); scrollToStageIfNeeded();
  }
  function renderPractice() {
    const l = scopeIds(), el = $("#stage");
    if (S.ui.scope!=="difficult" && S.pr?.done && byId[S.pr.id] && !l.includes(S.pr.id)) l.unshift(S.pr.id);
    if (reviewing() && !S.pr && S.ui.pracMode === "seq" && l.length && l.every(id => S.roundDone.includes(id))) {
      el.innerHTML = `<div class="card"><h2>Круг повторения завершён</h2>
        <p>Вы прошли все вопросы выбранной группы. Для полного освоения (статус «Освоен») нужны 3 верных ответа подряд минимум в 2 разных дня.</p>
        <div class="toolbar"><button type="button" class="btn primary" data-act="again">Повторить круг</button>
        <button type="button" class="btn" data-act="scope-all">Ко всем вопросам</button></div></div>`;
      return;
    }
    if (!l.length) { el.innerHTML = emptyCard(S.ui.scope === "due" ? "На сегодня повторов по расписанию нет." : undefined); return; }
    ensurePr(l);
    const doneInScope = l.filter(id => reviewing() ? S.roundDone.includes(id) : answeredOnce(id)).length;
    const modeBtn = `<div class="row" style="margin-top:0;margin-bottom:8px"><span class="note" style="margin:0">Режим: ${S.ui.pracMode === "seq" ? `по порядку (${doneInScope} из ${l.length} пройдено)` : "умный повтор (ошибки и расписание)"}</span>
      <button type="button" class="btn" data-act="pracmode">${S.ui.pracMode === "seq" ? "Включить умный повтор" : "Вернуться к порядку"}</button></div>`;
    if (!S.pr) {
      el.innerHTML = `<div class="card"><h2>Все вопросы этой группы уже отвечались</h2><p class="note">Переключитесь на умный повтор, чтобы закреплять трудные темы и интервальные повторы.</p>${modeBtn}</div>`;
      return;
    }
    const p = S.pr, q = byId[p.id], s = rd(q.id), diffCnt = difficultIds().length;
    el.innerHTML = `<div class="card">
      <div class="meta"><span>Сессия: верно ${S.session.ok} из ${S.session.n}</span>${S.ui.scope === "difficult" ? '<span class="badge">Режим: Трудные вопросы</span>' : ""}</div>${modeBtn}
      <div class="study-head">${meta(q, "")}${diffBtn(q.id)}</div><div class="q">${esc(q.q)}</div>${imgFor(q, p.done)}
      ${p.order.map((oi, i) => {
        let cls = "", mk = "";
        if (p.done) {
          if (oi === q.correct) { cls = "correct"; mk = '<span class="mark">✓ Верно</span>'; }
          else if (i === p.last) { cls = "wrong"; mk = '<span class="mark">✗ Ваш ответ</span>'; }
        }
        return `<button type="button" class="opt ${cls}" data-act="pick" data-v="${i}" ${p.done ? "disabled" : ""}><span class="letter">${L[i]}</span><span>${esc(q.options[oi])}</span>${mk}</button>`;
      }).join("")}
      ${p.done ? `<div class="expl"><strong>${p.ok ? "Верно." : "Неверно."}</strong> ${esc(q.explanation)}${q.misconception ? `<br><strong>Частое заблуждение:</strong> ${esc(q.misconception)}` : ""}</div>
        <div class="src">Источник: ${esc(q.source)} · ID: ${esc(q.id)}</div>
        <div class="row">
          <div class="toolbar">
            <button type="button" class="btn ${s.bm ? "primary" : ""}" data-act="bm" data-id="${q.id}">⭐ Закладка</button>
            ${diffCnt && S.ui.scope !== "difficult" ? `<button type="button" class="btn subtle" data-act="difficult-practice">К трудным (${diffCnt})</button>` : ""}
          </div>
          <button type="button" class="btn primary" data-act="pnext">Далее →</button>
        </div>`
        : `<div class="row">
          <div class="toolbar">
            ${diffCnt && S.ui.scope !== "difficult" ? `<button type="button" class="btn subtle" data-act="difficult-practice">К трудным (${diffCnt})</button>` : ""}
          </div>
          <span class="note" style="margin:0">Клавиши 1–4 — выбор ответа, Enter — далее.</span>
        </div>`}
      ${activeNote()}</div>`;
  }

  // ---------- Практическая симуляция M1 (10 / 20 / полный банк) ----------
  function examSize(size) { return size === "short" ? Math.min(10, Q.length) : size === "medium" ? Math.min(20, Q.length) : Q.length; }
  function startExam(size, confirmed = false) {
    if (!["short", "medium", "full"].includes(size)) return;
    if (S.exam && !S.exam.submitted && !S.exam.legacySubmitted) {
      if (!confirmed) { pendingSize = size; render(); scrollToStageIfNeeded(); return; }
      S.examHistory.push({
        mode: "exam", abandoned: true, date: new Date().toISOString(),
        size: S.exam.ids.length, answered: Object.keys(S.exam.ans).length
      });
    }
    pendingSize = null;
    examMenu = false;
    examReviewFilter = "all";
    const ids = shuffle(Q.map(q => q.id)).slice(0, examSize(size));
    const order = {};
    ids.forEach(id => { order[id] = shuffle([...Array(byId[id].options.length).keys()]); });
    S.exam = {
      size, ids, order, ans: {}, i: 0, submitted: false, recorded: false,
      started: dayNow(), startedAt: Date.now(),
      bankVersion: BANK_VER, bankFingerprint: BANK_FP,
      qvs: Object.fromEntries(ids.map(id => [id, QV[id] || 1])),
      summary: null
    };
    save(); render(); scrollToStageIfNeeded();
  }

  function renderExam() {
    const el = $("#stage");
    // Дополнительная защита перед рендером (если состояние изменилось извне)
    if (S.exam && !S.exam.legacySubmitted && !validateOrdinaryExam(S.exam, S.bankVersion).ok) {
      reconcileOrdinaryExam(S.bankVersion);
      if (!suppressSave) save();
    }
    if (pendingSize && S.exam && !S.exam.legacySubmitted) {
      el.innerHTML = `<div class="card" role="region" aria-label="Перезапуск симуляции">
        <h2>Начать заново? Вопросов в новом тесте — ${examSize(pendingSize)}</h2>
        <p>Сейчас отвечено на ${Object.keys(S.exam.ans).length} из ${S.exam.ids.length}. Прерванная попытка будет записана в историю прогресса, но вернуться к её ответам будет нельзя.</p>
        <div class="toolbar"><button type="button" class="btn" data-act="exam-cancel">Отмена</button>
        <button type="button" class="btn danger" data-act="exam-confirm">Да, начать заново</button></div></div>`;
      return;
    }
    if (!S.exam || examMenu) {
      el.innerHTML = `<div class="card"><h2>Практическая симуляция M1</h2>
        ${S.exam && !S.exam.submitted && !S.exam.legacySubmitted ? `<p><button type="button" class="btn primary" data-act="exam-resume">Продолжить с вопроса ${S.exam.i + 1} из ${S.exam.ids.length} (отвечено ${Object.keys(S.exam.ans).length})</button></p>` : ""}
        <p>Выберите длину тренировочного теста. Ответы и разбор по разделам и темам появятся после отправки.</p>
        <div class="toolbar" style="margin:14px 0">
          <button type="button" class="btn primary" data-act="exam-start" data-v="short">Короткая (10)</button>
          <button type="button" class="btn primary" data-act="exam-start" data-v="medium">Средняя (20)</button>
          <button type="button" class="btn" data-act="exam-start" data-v="full">Весь банк (${Q.length})</button></div>
        <p class="note">Для структурированной 64-вопросной модели (20 знаков / 20 правил / 24 мотоцикл) откройте вкладку «Симуляция 64».</p>
        ${activeNote()}</div>`;
      return;
    }
    if (S.exam.submitted) { renderExamResults(); return; }
    const e = S.exam, n = e.ids.length, id = e.ids[e.i], q = byId[id];
    const answered = Object.keys(e.ans).length, sel = e.ans[id];
    const stripBtns = e.ids.map((x, i) => {
      const hasAns = e.ans[x] !== undefined;
      return `<button type="button" class="${hasAns ? "answered" : ""} ${i === e.i ? "cur" : ""}" aria-current="${i === e.i ? "step" : "false"}" aria-label="Вопрос ${i + 1}${hasAns ? ", есть ответ" : ", без ответа"}" data-act="exam-goto" data-v="${i}">${i + 1}</button>`;
    }).join("");
    el.innerHTML = `<div class="card">
      <div class="meta"><span><strong>Вопрос ${e.i + 1} из ${n}</strong></span><span class="badge">${esc(SEC_RU[q.examSection] || q.topic)}</span><span>Отвечено: ${answered} из ${n}</span><span>Без ответа: ${n - answered}</span></div>
      <div class="progress"><div style="width:${Math.round(100 * answered / n)}%"></div></div>
      <div class="q">${esc(q.q)}</div>${imgFor(q, false)}
      ${e.order[id].map((oi, k) => `<button type="button" class="opt ${sel === k ? "selected" : ""}" aria-pressed="${sel === k}" data-act="exam-pick" data-v="${k}"><span class="letter">${L[k]}</span><span>${esc(q.options[oi])}</span></button>`).join("")}
      <div class="exam-nav">
        <button type="button" class="btn" data-act="exam-prev">${e.i ? "← Назад" : "← К выбору теста"}</button>
        ${e.i < n - 1
          ? '<button type="button" class="btn primary" data-act="exam-next">Далее →</button>'
          : '<button type="button" class="btn primary" data-act="exam-skip">Проверить пропущенные</button>'}
      </div>
      <div class="exam-strip-wrap"><div class="exam-strip" role="group" aria-label="Номера вопросов">${stripBtns}</div></div>
      <div class="exam-tools">
        <div class="exam-tools-left">
          <form id="examJump"><input id="examNumber" aria-label="Номер вопроса" placeholder="№" type="number" inputmode="numeric" min="1" max="${n}" required>
          <button type="submit" class="btn">Перейти</button></form>
          <button type="button" class="btn" data-act="exam-skip">К пропущенному</button>
        </div>
        <div class="exam-tools-right">
          <button type="button" class="btn subtle" data-act="exam-restart">Начать заново</button>
          <button type="button" class="btn danger" data-act="exam-submit">Отправить тест</button>
        </div>
      </div>
      <details class="jump"><summary>Показать все ${n} номеров сеткой · без ответа: ${n - answered}</summary><div class="grid">${stripBtns}</div></details>
      <p class="note">Прогресс сохраняется автоматически. Клавиши: 1–4 — ответ, ← / → — навигация.</p></div>`;
    centerExamStrip();
  }

  function submitExam() {
    const e = S.exam;
    if (!e || e.submitted || e.legacySubmitted) return;
    const n = e.ids.length, answered = Object.keys(e.ans).length, un = n - answered;
    const msg = un > 0
      ? `Отправить тест? Отвечено ${answered} из ${n} (без ответа: ${un}). После отправки изменить ответы будет нельзя.`
      : `Отправить тест? Отвечено на все ${n} вопросов. После отправки изменить ответы будет нельзя.`;
    if (!window.confirm(msg)) return;
    e.submitted = true;
    let ok = 0, wrong = 0, skipped = 0;
    const bySec = { signs: 0, rules: 0, motorcycle: 0 };
    if (!e.recorded) {
      e.ids.forEach(id => {
        const q = byId[id];
        if (e.ans[id] === undefined) {
          skipped++;
          recordAnswer(id, false, false, "exam", true);
        } else {
          const isOk = e.order[id][e.ans[id]] === q.correct;
          if (isOk) { ok++; if (bySec[q.examSection] !== undefined) bySec[q.examSection]++; } else wrong++;
          recordAnswer(id, isOk, false, "exam", false, e.answerTimes?.[id]);
        }
      });
      e.recorded = true;
    }
    const pct = Math.round(ok * 1000 / n) / 10;
    e.summary = { correct: ok, wrong, skipped, answered, total: n, percent: pct, bySection: bySec };
    S.examHistory.push({
      mode: "exam", startedAt:e.startedAt, date: new Date().toISOString(), size: n,
      correct: ok, wrong, skipped, answered, percent: pct,
      bySection: bySec, abandoned: false
    });
    examReviewFilter = "all";
    save(); render(); scrollToStageIfNeeded();
  }

  function renderExamResults() {
    const e = S.exam;
    if (e.legacySubmitted) {
      const sum = e.summary;
      const sumHtml = sum && sum.correct !== undefined
        ? `<div class="grid3">
            <div class="stat"><span>Сохранённый итог</span><strong>${esc(sum.correct)} / ${esc(sum.total || e.size)}</strong><small>${sum.percent !== undefined ? esc(Number(sum.percent).toFixed(1) + "%") : fmtPct(sum.correct, sum.total || e.size)}</small></div>
            <div class="stat"><span>Отвечено</span><strong>${esc(sum.answered ?? e.answered)}</strong><small>из ${esc(sum.total || e.size)}</small></div>
           </div>`
        : `<p>Размер прежнего теста: <strong>${esc(e.size)}</strong> вопросов (отвечено: ${esc(e.answered)}). Подробный результат хранится в разделе «Прогресс → История симуляций».</p>`;
      $("#stage").innerHTML = `<div class="card"><h2>Результаты прежней симуляции M1</h2>
        <div class="banner info">Эта симуляция была завершена на предыдущей версии банка вопросов (${esc(e.reason || "банк обновлён")}). Прежний итог сохранён без повторного пересчёта; поштучный разбор карточек старой версии недоступен.</div>
        ${sumHtml}
        <div class="toolbar" style="margin-top:14px">
          <button type="button" class="btn primary" data-act="exam-reset">Начать новую симуляцию</button>
        </div></div>`;
      return;
    }

    const ids = e.ids;
    let ok = 0, wrong = 0, skipped = 0;
    const perTopic = {};
    const perSec = {
      signs: { ok: 0, wrong: 0, skipped: 0, n: 0 },
      rules: { ok: 0, wrong: 0, skipped: 0, n: 0 },
      motorcycle: { ok: 0, wrong: 0, skipped: 0, n: 0 }
    };
    const rowData = ids.map((id, idx) => {
      const q = byId[id], a = e.ans[id], isSkip = a === undefined;
      perTopic[q.topic] = perTopic[q.topic] || { n: 0, ok: 0, wrong: 0, skipped: 0 };
      perTopic[q.topic].n++;
      const secObj = perSec[q.examSection] || null;
      if (secObj) secObj.n++;
      let isOk = false;
      if (isSkip) {
        skipped++; perTopic[q.topic].skipped++; if (secObj) secObj.skipped++;
      } else {
        isOk = e.order[id][a] === q.correct;
        if (isOk) { ok++; perTopic[q.topic].ok++; if (secObj) secObj.ok++; }
        else { wrong++; perTopic[q.topic].wrong++; if (secObj) secObj.wrong++; }
      }
      return { n: idx + 1, id, q, a, isSkip, isOk };
    });

    const secRows = SECTIONS.filter(s => perSec[s].n > 0).map(s => {
      const v = perSec[s];
      return `<tr><td>${esc(SEC_RU[s])}</td><td><strong>${v.ok}</strong> / ${v.n}</td><td>${v.wrong}</td><td>${v.skipped}</td><td>${fmtPct(v.ok, v.n)}</td></tr>`;
    }).join("");

    const weakTopics = Object.entries(perTopic)
      .map(([t, v]) => ({ t, ...v, missed: v.wrong + v.skipped }))
      .filter(x => x.missed > 0)
      .sort((a, b) => (b.missed - a.missed) || (a.ok / a.n - b.ok / b.n));

    const topicRows = weakTopics.map(v => `<tr><td>${esc(v.t)}</td><td>${v.ok} / ${v.n}</td><td>${v.wrong}</td><td>${v.skipped}</td><td>${fmtPct(v.ok, v.n)}</td></tr>`).join("");
    const missedIds = rowData.filter(r => !r.isOk).map(r => r.id);
    const filtered = rowData.filter(r => {
      if (examReviewFilter === "wrong") return !r.isOk && !r.isSkip;
      if (examReviewFilter === "skipped") return r.isSkip;
      if (examReviewFilter === "ok") return r.isOk;
      return true;
    });

    const review = filtered.map(r => {
      const badge = r.isOk ? '<span class="badge ok">Верно</span>' : (r.isSkip ? '<span class="badge skip">Пропущено</span>' : '<span class="badge err">Неверно</span>');
      return `<div class="card" style="margin-top:10px"><div class="meta"><span>${r.n}. ${esc(r.q.topic)}</span>${badge}</div>
        <div class="q">${esc(r.q.q)}</div>${imgFor(r.q, true)}
        <p>Ваш ответ: <strong>${r.isSkip ? "пропущено (не выбран)" : esc(r.q.options[e.order[r.id][r.a]])}</strong></p>
        <div class="opt correct"><span class="letter">✓</span><span>Правильно: ${esc(r.q.options[r.q.correct])}</span></div>
        <div class="expl">${esc(r.q.explanation)}${r.q.misconception ? `<br><strong>Частое заблуждение:</strong> ${esc(r.q.misconception)}` : ""}</div>
        <div class="row" style="margin-top:10px"><div class="src" style="margin:0">Источник: ${esc(r.q.source)} · ID: ${esc(r.id)}</div>${diffBtn(r.id)}</div></div>`;
    }).join("");

    $("#stage").innerHTML = `<div class="card"><h2>Результаты: практическая симуляция M1</h2>
      <div class="grid3">
        <div class="stat"><span>Общий результат</span><strong>${ok} / ${ids.length}</strong><small>${fmtPct(ok, ids.length)}</small></div>
        <div class="stat"><span>Неверных ответов</span><strong>${wrong}</strong><small>добавлены в «Ошибки»</small></div>
        <div class="stat"><span>Пропущено</span><strong>${skipped}</strong><small>учтены отдельно</small></div>
      </div>
      <p class="note">Тренировочная симуляция. Официальный проходной порог DriveTest — 80%.</p>
      <h3>По разделам</h3>
      <div class="table-wrap"><table><tr><th>Раздел</th><th>Верно</th><th>Ошибок</th><th>Пропущено</th><th>Точность</th></tr>${secRows}</table></div>
      ${weakTopics.length ? `<h3>Слабые темы</h3><div class="table-wrap"><table><tr><th>Тема</th><th>Верно</th><th>Ошибок</th><th>Пропущено</th><th>Точность</th></tr>${topicRows}</table></div>` : `<div class="banner info">Ошибок и пропусков нет!</div>`}
      <div class="toolbar" style="margin-top:14px">
        ${missedIds.length ? `<button type="button" class="btn primary" data-act="exam-drill-missed">Отработать ошибки и пропуски (${missedIds.length})</button>` : ""}
        <button type="button" class="btn ${missedIds.length ? "" : "primary"}" data-act="exam-reset">Новая симуляция</button>
      </div>
      <h3>Разбор вопросов</h3>
      <div class="filter-pills">
        <button type="button" class="btn ${examReviewFilter === "all" ? "primary" : ""}" data-act="exam-filter" data-v="all">Все (${ids.length})</button>
        <button type="button" class="btn ${examReviewFilter === "wrong" ? "primary" : ""}" data-act="exam-filter" data-v="wrong">Ошибки (${wrong})</button>
        <button type="button" class="btn ${examReviewFilter === "skipped" ? "primary" : ""}" data-act="exam-filter" data-v="skipped">Пропущено (${skipped})</button>
        <button type="button" class="btn ${examReviewFilter === "ok" ? "primary" : ""}" data-act="exam-filter" data-v="ok">Верно (${ok})</button>
      </div>
      ${review || "<p class=\"note\">В этом фильтре вопросов нет.</p>"}</div>`;
  }

  // ---------- Ошибки и трудные вопросы ----------
  function renderMistakes() {
    const l = Q.map(q => q.id).filter(isMistake).sort(hardest), el = $("#stage");
    const diffList = difficultIds();
    const nFreq = l.filter(frequent).length;
    const nSkip = Q.map(q => q.id).filter(isSkipped).length;
    const nDiff = diffList.length;
    const z = SIGNS.filter(x => signMistake(x.id)).length;
    const drills = `<div class="card"><h2>Ошибки и трудные вопросы</h2>
      <p class="note" style="margin-top:0">Здесь собраны все ваши ошибки (от частых к одиночным) и вопросы, отмеченные кнопкой «⚑ Трудный вопрос». Любой блок можно пройти заново с полными объяснениями.</p>
      <div class="toolbar" style="margin-top:12px">
        ${nDiff ? `<button type="button" class="btn diff-active" data-act="difficult-practice">⚑ Пройти трудные вопросы (практика) · ${nDiff}</button>` : ""}
        ${nDiff ? `<button type="button" class="btn" data-act="difficult-learn">⚑ Изучить трудные с объяснениями · ${nDiff}</button>` : ""}
        ${nFreq ? `<button type="button" class="btn primary" data-act="frequent">Частые ошибки (2+) · ${nFreq}</button>` : ""}
        ${l.length ? `<button type="button" class="btn ${nFreq ? "" : "primary"}" data-act="mistake-practice">Все ошибки · ${l.length}</button>` : ""}
        ${nSkip ? `<button type="button" class="btn" data-act="skipped-practice">Пропущенные · ${nSkip}</button>` : ""}
        ${z ? `<button type="button" class="btn" data-act="signwrong">Ошибки знаков · ${z}</button>` : ""}
      </div></div>`;

    const diffSection = nDiff
      ? `<div class="card"><h3>Отмеченные как «Трудный вопрос» (${nDiff})</h3>
          <p class="note" style="margin-top:0">Вы можете вернуться к этим вопросам в любой момент, пройти их заново в «Практике» или «Обучении», а после закрепления снять отметку.</p></div>`
        + diffList.map(id => {
            const q = byId[id], s = rd(id);
            return `<div class="card">
              <div class="meta"><span class="badge">${esc(q.topic)}</span><span class="badge" style="background:var(--amberbg);color:var(--amber)">⚑ Трудный вопрос</span><span>Верно: ${s.c} / Ошибок: ${s.w}</span><span>Отмечен: ${esc(tsStr(s.difficultAt || s.lastAttempt))}</span></div>
              <div class="q">${esc(q.q)}</div>${imgFor(q, true)}<div class="opt correct"><span class="letter">✓</span><span>${esc(q.options[q.correct])}</span></div>
              <div class="expl"><strong>Почему:</strong> ${esc(q.explanation)}${q.misconception ? `<br><strong>Частое заблуждение:</strong> ${esc(q.misconception)}` : ""}</div>
              <div class="row" style="margin-top:10px"><div class="src" style="margin:0">Источник: ${esc(q.source)} · ID: ${esc(q.id)}</div>${diffBtn(id)}</div></div>`;
          }).join("")
      : "";

    const mistSection = l.length
      ? `<div class="card"><div class="row" style="margin-top:0"><span class="note" style="margin:0">Активных ошибок: ${l.length} (частых: ${nFreq}). Последний просмотр: ${esc(S.lastMistakeReview || "—")}</span>
          <button type="button" class="btn" data-act="mistake-reviewed">Отметить просмотр</button></div></div>`
        + l.map(id => {
            const q = byId[id], s = rd(id);
            return `<div class="card"><p class="note" style="margin-top:0">${esc(statusReason(id))}</p>
              <div class="meta"><span class="badge">${esc(q.topic)}</span><span class="badge err">Ошибок: ${s.w}</span><span>Верно: ${s.c}</span><span>Последняя попытка: ${esc(tsStr(s.lastAttempt))}</span></div>
              <div class="q">${esc(q.q)}</div>${imgFor(q, true)}<div class="opt correct"><span class="letter">✓</span><span>${esc(q.options[q.correct])}</span></div>
              <div class="expl"><strong>Почему:</strong> ${esc(q.explanation)}${q.misconception ? `<br><strong>Частое заблуждение:</strong> ${esc(q.misconception)}` : ""}</div>
              <div class="row" style="margin-top:10px"><div class="src" style="margin:0">Источник: ${esc(q.source)} · ID: ${esc(q.id)}</div>${diffBtn(id)}</div></div>`;
          }).join("")
      : `<div class="card"><p>Активных ошибок для закрепления нет.</p><p class="note">Неверные ответы из «Практики» и обеих симуляций автоматически появляются здесь, а любой сложный вопрос вы можете вручную отметить кнопкой «⚑ Трудный вопрос» во время тренировки.</p></div>`;

    el.innerHTML = drills + diffSection + mistSection;
  }

  // ---------- Уроки ----------
  function renderLessons() {
    const el = $("#stage");
    if (!LESSONS.length) { el.innerHTML = emptyCard("Уроки не загружены."); return; }
    S.ui.lesson = Math.min(Math.max(0, S.ui.lesson), LESSONS.length - 1);
    const l = LESSONS[S.ui.lesson], done = !!S.lessonsDone[l.id];
    const doneCount = Object.keys(S.lessonsDone).filter(k => S.lessonsDone[k]).length;
    const stripBtns = LESSONS.map((item, i) => `<button type="button" class="${S.lessonsDone[item.id] ? "answered" : ""} ${i === S.ui.lesson ? "cur" : ""}" data-act="lgoto" data-v="${i}" aria-label="Урок ${i + 1}: ${esc(item.title)}">${i + 1}</button>`).join("");
    el.innerHTML = `<div class="card">
      <div class="meta"><span><strong>Урок ${S.ui.lesson + 1} из ${LESSONS.length}</strong></span><span>Пройдено: ${doneCount} из ${LESSONS.length}</span></div>
      <div class="exam-strip-wrap"><div class="exam-strip" role="group" aria-label="Выбор урока">${stripBtns}</div></div>
      <h2>${esc(l.title)}</h2>
      <p><strong>Правило:</strong> ${esc(l.rule)}</p>
      ${l.diagram ? `<div class="signbox diagram-box"><img src="${esc(l.diagram)}" alt="Схема к уроку: ${esc(l.title)}"></div>` : ""}
      <p>${esc(l.body)}</p>
      ${l.example ? `<div class="expl"><strong>Пример на дороге:</strong> ${esc(l.example)}</div>` : ""}
      ${l.mistake ? `<div class="expl plain"><strong>Частая ошибка:</strong> ${esc(l.mistake)}</div>` : ""}
      <div class="src">Источник: ${esc(l.source)}</div>
      <div class="row">
        <button type="button" class="btn" data-act="lprev" ${S.ui.lesson === 0 ? "disabled" : ""}>← Назад</button>
        <button type="button" class="btn ${done ? "primary" : ""}" data-act="ldone" data-id="${l.id}">${done ? "✓ Пройден" : "Отметить как пройденный"}</button>
        <button type="button" class="btn primary" data-act="lnext" ${S.ui.lesson >= LESSONS.length - 1 ? "disabled" : ""}>Далее →</button></div>
      <p class="note">Уроки дают визуальную основу; для проверки знаний переходите в «Практику» и «Симуляцию 64».</p></div>`;
    centerExamStrip();
  }

  // ---------- Знаки ----------
  function renderSignLearn() {
    const l = signIds(), el = $("#stage");
    if (!l.length) { el.innerHTML = emptyCard("В этой категории нет знаков или закладок."); return; }
    S.ui.sidx = Math.min(Math.max(0, S.ui.sidx), l.length - 1);
    const s = sigById[l[S.ui.sidx]];
    if (!S.signsSeen[s.id] && !suppressSave) { S.signsSeen[s.id] = true; save(); }
    el.innerHTML = `<div class="card">
      <div class="meta"><span class="badge">${esc(CATS[s.category])}</span><span><strong>Знак ${S.ui.sidx + 1} из ${l.length}</strong></span></div>
      <div class="signbox"><img src="${esc(signImgSrc(s.id))}" alt="${esc(s.en)}"></div>
      <div class="sign-ru">✓ ${esc(s.ru)}</div><div class="sign-en">${esc(s.en)}</div>
      <div class="expl"><strong>Реакция водителя:</strong> ${esc(s.response)}</div>
      ${s.note ? `<div class="expl plain"><strong>Пояснение:</strong> ${esc(s.note)}</div>` : ""}
      <div class="src">Источник: ${esc(s.source)}</div>
      <div class="row">
        <button type="button" class="btn" data-act="sprev" ${S.ui.sidx === 0 ? "disabled" : ""}>← Назад</button>
        <button type="button" class="btn ${S.sbm[s.id] ? "primary" : ""}" data-act="sbm" data-id="${s.id}">⭐ Закладка</button>
        <button type="button" class="btn primary" data-act="snext" ${S.ui.sidx >= l.length - 1 ? "disabled" : ""}>Далее →</button></div></div>`;
  }
  function makeSignQuiz(pool) {
    const s = pool[Math.floor(Math.random() * pool.length)];
    const same = shuffle(SIGNS.filter(x => x.id !== s.id && x.category === s.category && x.ru !== s.ru));
    const other = shuffle(SIGNS.filter(x => x.id !== s.id && x.category !== s.category && x.ru !== s.ru));
    const seen = new Set([s.ru]), picks = [];
    for (const d of same.concat(other)) { if (picks.length === 3) break; if (seen.has(d.ru)) continue; seen.add(d.ru); picks.push(d.ru); }
    return { id: s.id, opts: shuffle([s.ru, ...picks]).map(ru => ({ ru, isCorrect: ru === s.ru })), done: false, pick: null };
  }
  function renderSignQuiz() {
    const l = signIds(), el = $("#stage");
    if (S.sq?.done && !l.includes(S.sq.id)) l.unshift(S.sq.id);
    if (!l.length) { el.innerHTML = emptyCard("В этой группе нет знаков для повторения."); return; }
    const pool = l.map(id => sigById[id]);
    if (!S.sq || !pool.some(s => s.id === S.sq.id)) { S.sq = makeSignQuiz(pool); if (!suppressSave) save(); }
    const sq = S.sq, s = sigById[sq.id];
    el.innerHTML = `<div class="card">
      <div class="meta"><span>Викторина: верно ${S.sqOk} из ${S.sqN}</span><span class="badge">${esc(CATS[s.category])}</span></div>
      <div class="signbox"><img src="${esc(signImgSrc(s.id))}" alt="Дорожный знак для викторины"></div>
      <div class="q">Что означает этот знак?</div>
      ${sq.opts.map((o, i) => {
        let cls = "", mk = "";
        if (sq.done) { if (o.isCorrect) { cls = "correct"; mk = '<span class="mark">✓ Верно</span>'; } else if (i === sq.pick) { cls = "wrong"; mk = '<span class="mark">✗ Ваш ответ</span>'; } }
        return `<button type="button" class="opt ${cls}" data-act="squiz-pick" data-v="${i}" ${sq.done ? "disabled" : ""}><span class="letter">${L[i]}</span><span>${esc(o.ru)}</span>${mk}</button>`;
      }).join("")}
      ${sq.done ? `<div class="expl"><strong>Реакция водителя:</strong> ${esc(s.response)}</div><div class="src">Источник: ${esc(s.source)}</div>
        <div class="row"><span></span><button type="button" class="btn primary" data-act="squiz-next">Далее →</button></div>`
        : `<p class="note">Выберите значение знака (клавиши 1–4).</p>`}</div>`;
  }
  function signPick(v) {
    const sq = S.sq;
    if (!sq || sq.done) return;
    const ok = sq.opts[v].isCorrect;
    sq.done = true; sq.pick = v; S.sqN++; if (ok) S.sqOk++;
    const st = S.sstats[sq.id] || (S.sstats[sq.id] = { c: 0, w: 0 });
    if (ok) st.c++; else st.w++; st.streak = ok ? (st.streak || 0) + 1 : 0;
    logAnswer(sq.id, ok, "signs", false);
    save();
    preserveScroll(render);
  }

  // ---------- Прогресс, экспорт/импорт и безопасный сброс с откатом ----------
  function summary() {
    const seen = Q.filter(q => rd(q.id).seen).length;
    const answered = Q.filter(q => answeredOnce(q.id)).length;
    const unseen = Q.length - answered;
    const mast = Q.filter(q => mastered(q.id)).length;
    const due = Q.filter(q=>isDue(q.id)).length;
    const mist = Q.filter(q=>isMistake(q.id)).length;
    const freq = Q.filter(q=>frequent(q.id)).length;
    const skipQ = Q.filter(q=>isSkipped(q.id)).length;
    const diffQ = difficultIds().length;
    const hist = Object.values(S.stats).reduce((a, x) => a + (x.w || 0), 0);
    const lessonsDone = Object.keys(S.lessonsDone).filter(k => S.lessonsDone[k]).length;
    const examsDone = S.examHistory.filter(e => !e.abandoned).length;
    const examsAb = S.examHistory.filter(e => e.abandoned).length;
    return { seen, answered, unseen, mast, due, mist, freq, skipQ, diffQ, hist, lessonsDone, examsDone, examsAb };
  }

  let logLimit=100;
  function renderProgress() {
    const s = summary();
    const secRows = SECTIONS.map(sec => {
      const ids = Q.filter(q => q.examSection === sec).map(q => q.id);
      let c = 0, w = 0;
      ids.forEach(id => { const x = rd(id); c += x.c; w += x.w; });
      return `<tr><td>${esc(SEC_RU[sec])}</td><td>${ids.length}</td><td>${ids.filter(answeredOnce).length}</td><td>${ids.filter(mastered).length}</td><td>${ids.filter(isMistake).length}</td><td>${c + w ? fmtPct(c, c + w) : "—"}</td></tr>`;
    }).join("");

    const topicRows = TOPICS.map(t => {
      const ids = Q.filter(q => q.topic === t).map(q => q.id);
      let c = 0, w = 0, lastTs = 0;
      ids.forEach(id => { const x = rd(id); c += x.c; w += x.w; if (x.lastAttempt && x.lastAttempt > lastTs) lastTs = x.lastAttempt; });
      return `<tr><td>${esc(t)}</td><td>${ids.length}</td><td>${ids.filter(answeredOnce).length}</td><td>${ids.filter(mastered).length}</td><td>${c + w ? fmtPct(c, c + w) : "—"}</td><td>${esc(tsStr(lastTs))}</td></tr>`;
    }).join("");

    const names = { learn: "Обучение", practice: "Практика", signs: "Знаки", lessons: "Уроки", exam: "Симуляция M1", exam64: "Симуляция 64" };
    const cont = names[S.lastMode] || names.learn;
    const history = S.examHistory.slice().reverse().map(x => {
      const date = x.date ? new Date(x.date).toLocaleString("ru-RU") : x.started ? dayStr(x.started) : "Ранее";
      const label = x.mode === "exam64" ? "Симуляция 64" : "Симуляция M1";
      if (x.abandoned) return `<li>${esc(date)} · ${label} · <strong>прервана</strong> · ответов ${Number(x.answered ?? Object.keys(x.ans || {}).length)} из ${esc(x.ids?.length ?? x.size)}</li>`;
      const total = x.ids?.length ?? x.size ?? 0;
      const score = x.correct ?? x.summary?.correct;
      const pct = total && Number.isFinite(score) ? ` (${fmtPct(score, total)})` : "";
      const skipTxt = typeof x.skipped === "number" && x.skipped > 0 ? `, пропущено ${x.skipped}` : "";
      return `<li>${esc(date)} · ${label} · <strong>${esc(score ?? "—")}/${esc(total)}</strong>${pct}${skipTxt}${x.bySection ? ` · знаки ${Number(x.bySection.signs)}, правила ${Number(x.bySection.rules)}, мотоцикл ${Number(x.bySection.motorcycle)}` : ""}</li>`;
    }).join("");

    const at = x => Number.isSafeInteger(x.answeredAt) && x.answeredAt>0 ? x.answeredAt : x.time;
    const recent = S.log.slice().sort((a,b)=>at(a)-at(b)).slice(-logLimit).reverse().map(x => {
      const outcome = x.skipped ? "Пропущено" : (x.ok ? "Верно" : "Ошибка");
      return `<li>${new Date(at(x)).toLocaleString("ru-RU")} · ${esc(names[x.mode] || x.mode)} · ${outcome} · ${esc(x.legacyTitle || byId[x.id]?.q || sigById[x.id]?.ru || x.id)}</li>`;
    }).join("");

    $("#stage").innerHTML = `<div class="card"><h2>Прогресс и резервное копирование</h2>
      <div class="grid3">
        <div class="stat"><span>Активных вопросов</span><strong>${Q.length}</strong><small>непройденных: ${s.unseen}</small></div>
        <div class="stat"><span>Отвечено хотя бы раз</span><strong>${s.answered}</strong><small>просмотрено всего: ${s.seen}</small></div>
        <div class="stat"><span>Освоено</span><strong>${s.mast}</strong><small>3 верных подряд в ≥ 2 дня</small></div>
        <div class="stat"><span>Повторить сегодня</span><strong>${s.due}</strong><small>интервальное расписание</small></div>
        <div class="stat"><span>Активных ошибок</span><strong>${s.mist}</strong><small>частых (2+): ${s.freq}</small></div>
        <div class="stat"><span>Пропущено вопросов</span><strong>${s.skipQ}</strong><small>учтены отдельно от ошибок</small></div>
        <div class="stat"><span>Уроков пройдено</span><strong>${s.lessonsDone} / ${LESSONS.length}</strong><small>знаков: ${Object.keys(S.signsSeen).length} / ${SIGNS.length}</small></div>
        <div class="stat"><span>Симуляций завершено</span><strong>${s.examsDone}</strong><small>прервано: ${s.examsAb}</small></div>
        <div class="stat"><span>Трудных вопросов</span><strong>${s.diffQ}</strong><small>отмечено вручную («⚑ Трудный»)</small></div>
        <div class="stat"><span>Всего ошибок (история)</span><strong>${s.hist}</strong><small>сохраняется после освоения</small></div>
      </div>
      <div class="toolbar">
        <button type="button" class="btn primary" data-act="continue">Продолжить: ${esc(cont)}</button>
        ${s.diffQ ? `<button type="button" class="btn diff-active" data-act="difficult-practice">⚑ Трудные вопросы (${s.diffQ})</button>` : ""}
        <button type="button" class="btn" data-act="start-due">Повтор на сегодня (${s.due})</button>
        <button type="button" class="btn" data-act="export">Экспорт JSON</button>
        <label class="btn" style="cursor:pointer;display:inline-flex;align-items:center">Импорт JSON<input type="file" id="importFile" accept="application/json,.json" style="display:none"></label>
        <button type="button" class="btn danger" data-act="reset-all">Сбросить прогресс</button>
      </div>
      <p class="note"><strong>Перенос между iPhone и MacBook:</strong> автоматической облачной синхронизации нет. Нажмите «Экспорт JSON», перешлите файл себе (например, через AirDrop / iCloud Drive / почту) и откройте через «Импорт JSON» на другом устройстве. Экспорт включает весь прогресс, историю симуляций и текущую активную сессию «Симуляция 64» (даже при работе во временной памяти).</p>
      <h3>По разделам экзамена</h3>
      <div class="table-wrap"><table><tr><th>Раздел</th><th>Всего</th><th>Отвечено</th><th>Освоено</th><th>Ошибки</th><th>Точность</th></tr>${secRows}</table></div>
      <details><summary>История симуляций (завершённые и прерванные) · ${S.examHistory.length}</summary><ol>${history || "<li>Пока нет попыток</li>"}</ol></details>
      ${Math.max(S.studyLog.length,S.log.length)>100 ? '<button class="btn" data-act="logs">'+(logLimit===100?'Показать все записи журналов':'Оставить последние 100 записей')+'</button>' : ''}
      <details><summary>Ответы · ${Math.min(logLimit,S.log.length)} из ${S.log.length}</summary><ol>${recent || "<li>Ответов пока нет</li>"}</ol></details>
      <details><summary>Обучение · ${Math.min(logLimit,S.studyLog.length)} просмотров из ${S.studyLog.length}</summary><ol>${S.studyLog.slice(-logLimit).reverse().map(x=>`<li>${new Date(x.time).toLocaleString("ru-RU")} · ${esc(byId[x.id]?.q || x.id)}</li>`).join("")}</ol></details>
      <p class="note">Полные журналы ответов и просмотров входят в экспорт JSON. В симуляциях ответы попадают в статистику при отправке теста.</p>
      <h3>По темам</h3>
      <div class="table-wrap"><table><tr><th>Тема</th><th>Всего</th><th>Отвечено</th><th>Освоено</th><th>Точность</th><th>Посл. попытка</th></tr>${topicRows}</table></div></div>`;
  }

  function buildExportPayload() {
    const E = window.M1Exam64;
    let exam64 = null, exam64History = [];
    if (E) {
      try {
        if (typeof E.getActiveSession === "function") exam64 = E.getActiveSession();
        else if (storageOk) exam64 = E.readSession(localStorage, ALL).session || null;
      } catch (e) {}
      try {
        if (typeof E.getActiveHistory === "function") exam64History = E.getActiveHistory();
        else if (storageOk) exam64History = E.readHistory(localStorage);
      } catch (e) {}
    }
    return { format: FORMAT, version: 3, appVersion: "6.7.1", savedAt: new Date().toISOString(), data: S, exam64, exam64History };
  }

  function exportProgress() {
    const payload = buildExportPayload();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "ontario-m1-progress-v671-" + new Date().toISOString().slice(0, 10) + ".json";
    document.body.appendChild(a); a.click(); a.remove();
    if(typeof setTimeout==="function") setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  }

  function captureFullSnapshot() {
    const E = window.M1Exam64;
    let rawMain = null, rawE64 = null, rawE64Hist = null;
    if (storageOk) {
      try { rawMain = localStorage.getItem(KEY); } catch (e) {}
      if (E) {
        try { rawE64 = localStorage.getItem(E.KEY); } catch (e) {}
        try { rawE64Hist = localStorage.getItem(E.HIST); } catch (e) {}
      }
    }
    return {
      memS: JSON.parse(JSON.stringify(S)),
      memE64: E && typeof E.getActiveSession === "function" ? E.getActiveSession() : null,
      memE64Hist: E && typeof E.getActiveHistory === "function" ? E.getActiveHistory() : [],
      rawMain, rawE64, rawE64Hist
    };
  }

  function rollbackSnapshot(snap) {
    const E = window.M1Exam64;
    S = snap.memS;
    lastSavedRev=S._rev;
    if (E && (!storageOk || !E.isStoragePersistent?.())) {
      if (typeof E.setActiveSession === "function") E.setActiveSession(snap.memE64);
      if (typeof E.setActiveHistory === "function") E.setActiveHistory(snap.memE64Hist);
    }
    if (!storageOk) return true;
    const entries=[[KEY,snap.rawMain]];
    if (E) entries.push([E.KEY,snap.rawE64],[E.HIST,snap.rawE64Hist]);
    // Освободить место до восстановления более длинных значений.
    const delta=([k,v])=>(v||"").length-(localStorage.getItem(k)||"").length;
    let ok=true;
    for(const [key,value] of entries.sort((a,b)=>delta(a)-delta(b))) {
      try {
        if(localStorage.getItem(key)===value) continue;
        if(value===null) localStorage.removeItem(key); else localStorage.setItem(key,value);
      } catch (_) { ok=false; }
    }
    return ok;
  }
  function replaceProgress(snap,session,hist){
    const E=window.M1Exam64;
    S._rev=Math.max(S._rev||0,snap.memS._rev||0)+1;
    S._updatedAt=Date.now();
    S.epoch=String(S._updatedAt)+"-"+Math.random().toString(36).slice(2);
    if(E && storageOk){
      if(!E.writeHistory(localStorage,hist)) throw new Error("Ошибка записи истории.");
      if(!(session ? E.writeSession(localStorage,session) : E.clearSession(localStorage))) throw new Error("Ошибка записи симуляции.");
    }
    if(storageOk) localStorage.setItem(KEY,JSON.stringify(S));
    if(E && (!storageOk || !E.isStoragePersistent?.())) {
      E.useMemory?.();
      E.setActiveSession(session); E.setActiveHistory(hist);
    }
    lastSavedRev=S._rev;
    try { if (typeof history!=="undefined" && history.replaceState) history.replaceState({mode:"progress"},"","#progress"); } catch(_){}
  }

  function applyImportJson(jsonText) {
    const E = window.M1Exam64;
    let d;
    try { d = JSON.parse(jsonText); } catch (_) { throw new Error("Файл не является корректным JSON."); }
    if (!d || d.format !== FORMAT || d.version !== 3 || !d.data || typeof d.data !== "object") {
      throw new Error("Неверный формат файла: нужен JSON-экспорт тренажёра Ontario M1.");
    }
    if (!objectMap(d.data.stats) || (d.exam64History!==undefined && !Array.isArray(d.exam64History)) || !Array.isArray(d.data.examHistory) || !Array.isArray(d.data.log || []) || !Array.isArray(d.data.roundDone || [])) {
      throw new Error("Структура данных прогресса внутри файла повреждена.");
    }
    let importExam64 = null, exam64DroppedMsg = "";
    d.exam64History=(d.exam64History||[]).filter(objectMap);
    if (d.exam64 && E) {
      E.upgradeSession?.(d.exam64,ALL);
      const valid = E.validateSession(d.exam64, ALL).ok && d.exam64.bankFingerprint === E.bankFingerprint(ALL);
      if (valid) importExam64 = d.exam64;
      else {
        if (!d.exam64.submitted && Array.isArray(d.exam64.order)) {
          const entry=E.staleEntry(d.exam64);
          for(const hist of [d.data.examHistory,d.exam64History]) if(!hist.some(h=>h?.archiveKey===entry.archiveKey)) hist.push(entry);
        }
        exam64DroppedMsg=" Несовместимая попытка «Симуляции 64» не пересчитывалась. Проверьте историю.";
      }
    }
    if (!window.confirm(!storageOk ? "Заменить прогресс во временной памяти? Локальной копии не будет." : "Заменить текущий прогресс данными из файла? Текущие данные будут предварительно сохранены в резервный ключ.")) return false;

    const snap = captureFullSnapshot();

    // 1. Обязательная проверка записи полной резервной копии (data + session + exam64History) при доступном хранилище
    let backupSaved = false;
    if (storageOk) {
      try {
        const backupObj = { data: snap.memS, session: snap.rawE64, exam64History: snap.rawE64Hist, liveSession:snap.memE64, liveHistory:snap.memE64Hist };
        localStorage.setItem(KEY + ".beforeImport", JSON.stringify(backupObj));
        backupSaved = true;
      } catch (e) {
        throw new Error("Импорт отменён: не удалось создать резервную копию beforeImport (недостаточно места в хранилище). Ваши текущие данные не изменены.");
      }
    }

    // 2. Применение и атомарный откат при любой ошибке записи
    try {
      const nextS = Object.assign(blank(), d.data);
      nextS.ui = Object.assign(blank().ui, d.data.ui || {});
      if (!VALID_MODES.includes(nextS.ui.mode)) nextS.ui.mode = "progress";
      S = nextS;
      migrateLegacyIds();
      migrateBank(d.data.bankVersion);
      migrateQuestionVersions();
      const extraNotice = S.notice ? (" " + S.notice) : "";
      S.notice = (backupSaved
        ? "Прогресс успешно восстановлен из файла (копия прежнего состояния сохранена в beforeImport)."
        : "Прогресс восстановлен во временную память вкладки (хранилище браузера недоступно, локальная копия beforeImport не создавалась).")
        + exam64DroppedMsg + extraNotice;
      S.ui.mode = "progress";

      replaceProgress(snap,importExam64,d.exam64History.sort((a,b)=>String(b.date||"").localeCompare(String(a.date||""))));
      applyTheme();
      render();
      return true;
    } catch (e) {
      const rolled=rollbackSnapshot(snap);
      if(!rolled) throw new Error("Автоматический откат неполный. Прежние данные доступны в beforeImport.");
      applyTheme();
      render();
      throw new Error("Импорт не завершён из-за ошибки записи хранилища; прежние данные восстановлены. " + (e && e.message ? e.message : ""));
    }
  }

  function importProgress(file) {
    const fr = new FileReader();
    fr.onload = () => {
      try {
        applyImportJson(fr.result);
      } catch (e) {
        window.alert("Ошибка импорта: " + (e && e.message ? e.message : "файл не подходит."));
      }
    };
    fr.readAsText(file);
  }

  function resetAllProgress() {
    if (!window.confirm("Сбросить весь прогресс обучения, статистику ошибок и историю симуляций?")) return;
    if (!window.confirm(!storageOk ? "Очистить временную память без резервной копии?" : "Подтвердите повторно: вы уверены, что хотите очистить прогресс? Перед сбросом будет создана локальная резервная копия.")) return;
    const E = window.M1Exam64;
    const snap = captureFullSnapshot();

    if (storageOk) {
      // Сначала создаём ПОЛНУЮ резервную копию (data + session + exam64History). Если запись не удалась — ОТМЕНЯЕМ сброс!
      try {
        const backupObj = { data: snap.memS, session: snap.rawE64, exam64History: snap.rawE64Hist, liveSession:snap.memE64, liveHistory:snap.memE64Hist };
        localStorage.setItem(KEY + ".beforeReset", JSON.stringify(backupObj));
      } catch (e) {
        S.notice = "Сброс отменён: не удалось сохранить резервную копию beforeReset (недостаточно места в хранилище). Все ваши данные сохранены.";
        window.alert(S.notice);
        render();
        return;
      }
      try {
        const keepFs = S.fs, keepDark = S.dark;
        S = blank();
        S.fs = keepFs; S.dark = keepDark;
        S.ui.mode = "progress";
        S.notice = "Прогресс очищен. Полная резервная копия (включая Симуляцию 64 и её историю) сохранена в локальном ключе beforeReset.";
        replaceProgress(snap,null,[]);
        render();
        return;
      } catch (e) {
        const rolled=rollbackSnapshot(snap);
        S.notice = !rolled ? "Откат неполный. Прежние данные доступны в beforeReset." : "Сброс отменён из-за ошибки записи хранилища; прежний прогресс восстановлен.";
        window.alert(S.notice);
        render();
        return;
      }
    }

    // Режим без localStorage: честно сообщаем, что локальная копия beforeReset НЕ создавалась
    const keepFs = S.fs, keepDark = S.dark;
    S = blank();
    S.fs = keepFs; S.dark = keepDark;
    S.ui.mode = "progress";
    if (E) {
      E.useMemory?.();
      if (typeof E.clearActiveSession === "function") E.clearActiveSession();
      if (typeof E.setActiveHistory === "function") E.setActiveHistory([]);
    }
    try {history.replaceState({},"","#progress");} catch(_){}
    S.notice = "Прогресс этой вкладки очищен. Хранилище браузера недоступно, поэтому локальная резервная копия не создавалась.";
    render();
  }

  // ---------- Управление ----------
  function act(a, id, v) {
    const ui = S.ui;
    switch (a) {
      case "prev": setLearnIdx(Math.max(0, getLearnIdx(scopeIds()) - 1)); break;
      case "next": setLearnIdx(Math.min(scopeIds().length - 1, getLearnIdx(scopeIds()) + 1)); break;
      case "bm": { const s = wr(id); s.bm = !s.bm; s.bmAt=tick(s.bmAt); save(); preserveScroll(render); return; }
      case "mark": {
        const s = wr(id);
        if (v === "difficult") window.M1Progress.toggleDifficult(id);
        else { s.review=!markedReview(s); s.reviewAt=tick(s.reviewAt); save(); }
        preserveScroll(render); return;
      }
      case "pick": pick(+v); return;
      case "pnext": nextPractice(); return;
      case "pracmode": ui.pracMode = ui.pracMode === "seq" ? "rand" : "seq"; S.pr = null; break;
      case "scope-all": switchScope("all"); break;
      case "exam-start": startExam(v); return;
      case "exam-pick":
        if (S.exam && !S.exam.submitted && !S.exam.legacySubmitted) {
          S.exam.ans[S.exam.ids[S.exam.i]] = +v;
          if (!objectMap(S.exam.answerTimes)) S.exam.answerTimes={};
          S.exam.answerTimes[S.exam.ids[S.exam.i]]=Date.now();
          save();
          preserveScroll(render);
        }
        return;
      case "exam-resume": examMenu = false; break;
      case "exam-confirm": if (pendingSize) startExam(pendingSize, true); return;
      case "exam-cancel": pendingSize = null; break;
      case "exam-goto": if (S.exam && !S.exam.legacySubmitted && Number.isInteger(+v) && +v >= 0 && +v < S.exam.ids.length) S.exam.i = +v; break;
      case "exam-prev": if (S.exam && !S.exam.legacySubmitted && S.exam.i > 0) S.exam.i--; else examMenu = true; break;
      case "exam-next": if (S.exam && !S.exam.legacySubmitted && S.exam.i < S.exam.ids.length - 1) S.exam.i++; break;
      case "exam-skip":
        if (S.exam && !S.exam.submitted && !S.exam.legacySubmitted) {
          const n = S.exam.ids.length;
          for (let step = 1; step < n; step++) {
            const j = (S.exam.i + step) % n;
            if (S.exam.ans[S.exam.ids[j]] === undefined) { S.exam.i = j; save(); render(); scrollToStageIfNeeded(); return; }
          }
          if (S.exam.ans[S.exam.ids[S.exam.i]] === undefined) {
            window.alert("Остался только текущий вопрос без ответа.");
          } else {
            window.alert("Все вопросы имеют ответы. Можно нажать «Отправить тест».");
          }
        }
        return;
      case "exam-submit": submitExam(); return;
      case "exam-reset": S.exam = null; break;
      case "exam-restart": if (S.exam && !S.exam.submitted && !S.exam.legacySubmitted) startExam(S.exam.size); return;
      case "exam-filter": examReviewFilter = String(v || "all"); preserveScroll(render); return;
      case "exam-drill-missed":
        if (S.exam && S.exam.submitted && !S.exam.legacySubmitted) {
          const ids = S.exam.ids.filter(qid => S.exam.ans[qid] === undefined || S.exam.order[qid][S.exam.ans[qid]] !== byId[qid].correct);
          window.M1Progress.startCustomDrill(ids);
        }
        return;
      case "again": S.roundDone = []; S.pr = null; break;
      case "signwrong": ui.mode = "signs"; ui.signSub = "quiz"; ui.sscope = "wrong"; S.sq = null; break;
      case "frequent": switchScope("frequent"); ui.pracMode="seq"; ui.mode="practice"; break;
      case "mistake-practice": switchScope("mistake"); ui.pracMode="seq"; ui.mode="practice"; break;
      case "skipped-practice": switchScope("skipped"); ui.pracMode="seq"; ui.mode="practice"; break;
      case "difficult-practice": return window.M1Progress.openDifficultPractice();
      case "difficult-learn": return window.M1Progress.openDifficultLearn();
      case "mistake-reviewed": S.lastMistakeReview = dayStr(dayNow()); break;
      case "start-due": switchScope("due"); ui.pracMode="seq"; ui.mode="practice"; break;
      case "continue":
        ui.mode = S.lastMode || "learn";
        if (ui.mode === "exam64") { pushModeHistory(ui.mode); save(); render(); if (window.resume64) window.resume64(); return; }
        break;
      case "logs": logLimit=logLimit===100?Number.MAX_SAFE_INTEGER:100; preserveScroll(render); return;
      case "export": exportProgress(); return;
      case "reset-all": resetAllProgress(); return;
      case "lprev": ui.lesson = Math.max(0, ui.lesson - 1); break;
      case "lnext": ui.lesson = Math.min(LESSONS.length - 1, ui.lesson + 1); break;
      case "lgoto": if (Number.isInteger(+v) && +v >= 0 && +v < LESSONS.length) ui.lesson = +v; break;
      case "ldone": { const k = id; if (S.lessonsDone[k]) delete S.lessonsDone[k]; else S.lessonsDone[k] = true; save(); preserveScroll(render); return; }
      case "sprev": ui.sidx = Math.max(0, ui.sidx - 1); break;
      case "snext": ui.sidx = Math.min(signIds().length - 1, ui.sidx + 1); break;
      case "sbm": { if (S.sbm[id]) delete S.sbm[id]; else S.sbm[id] = true; save(); preserveScroll(render); return; }
      case "squiz-pick": signPick(+v); return;
      case "squiz-next": S.sq = null; break;
      case "fs": S.fs = Math.min(26, Math.max(14, S.fs + 2 * (+v))); applyTheme(); save(); return;
      case "dark": S.dark = !S.dark; applyTheme(); save(); return;
    }
    pushModeHistory(ui.mode); save(); render();
    if (["next","prev","again","scope-all"].includes(a)) scrollToStageIfNeeded();
    if (a.startsWith("exam-") && a !== "exam-pick") scrollToStageIfNeeded();
  }

  function applyTheme() {
    document.documentElement.style.setProperty("--fs", S.fs + "px");
    document.body.classList.toggle("dark", !!S.dark);
    const dk = document.querySelector('[data-act="dark"]');
    if (dk) dk.textContent = S.dark ? "Светлая тема" : "Тёмная тема";
  }

  function banners() {
    const parts = [];
    if (!storageOk || storageMsg) parts.push(`<div class="banner warn">${esc(storageMsg)}</div>`);
    if (tabNotice) parts.push(`<div class="banner info">${esc(tabNotice)}</div>`);
    if (S.notice) parts.push(`<div class="banner">${esc(S.notice)}</div>`);
    const b = $("#banner");
    if (b) b.innerHTML = parts.join("");
  }

  function pushModeHistory(mode) {
    try {
      if (mode!=="exam64") window.leave64?.();
      if (typeof history !== "undefined" && typeof history.pushState === "function" && typeof location !== "undefined") {
        if (location.hash !== "#" + mode) {
          history.pushState({ mode }, "", "#" + mode);
        }
      }
    } catch (e) {}
  }

  function render() {
    if (S.ui.mode !== "exam") { pendingSize = null; examMenu = false; }
    if(S.ui.mode!=="exam64") window.leave64?.();
    if (!suppressSave && !["mistakes", "progress"].includes(S.ui.mode) && S.lastMode !== S.ui.mode) {
      S.lastMode = S.ui.mode;
      save();
    }
    banners();
    document.querySelectorAll("nav button[data-mode]").forEach(b => b.classList.toggle("active", b.dataset.mode === S.ui.mode));
    if (S.ui.mode === "exam64") {
      $("#scopeBar").classList.add("hidden");
      $("#signBar").classList.add("hidden");
      return;
    }
    const mode = S.ui.mode, isQ = mode === "learn" || mode === "practice", isSigns = mode === "signs";
    $("#scopeBar").classList.toggle("hidden", !isQ);
    $("#signBar").classList.toggle("hidden", !isSigns);
    if (isQ) $("#scope").innerHTML = scopeOptions();
    if (isSigns) $("#sscope").innerHTML = signScopeOptions();
    if (isSigns) { $("#signSub").value = S.ui.signSub; if (S.ui.signSub === "quiz") renderSignQuiz(); else renderSignLearn(); return; }
    ({ learn: renderLearn, practice: renderPractice, exam: renderExam, mistakes: renderMistakes, progress: renderProgress, lessons: renderLessons })[mode]();
  }

  function scopeOptions() {
    const base = [
      ["all", `Все вопросы (${Q.length})`],
      ["unseen", `Новые / непройденные (${Q.filter(q => !answeredOnce(q.id)).length})`],
      ["frequent", `Частые ошибки 2+ (${Q.filter(q => frequent(q.id)).length})`],
      ["mistake", `Все ошибки (${Q.filter(q => isMistake(q.id)).length})`],
      ["due", `Повтор сегодня (${Q.filter(q => isDue(q.id)).length})`],
      ["skipped", `Пропущенные (${Q.filter(q => isSkipped(q.id)).length})`],
      ["difficult", `Трудные (${Q.filter(q => rd(q.id).mark === "difficult").length})`],
      ["review", `Отмечены для повтора (${Q.filter(q => markedReview(rd(q.id))).length})`],
      ["bookmark", `Закладки (${Q.filter(q => rd(q.id).bm).length})`]
    ];
    if (S.customDrill && S.customDrill.length) {
      base.splice(1, 0, ["custom", `Ошибки последней симуляции (${S.customDrill.length})`]);
    }
    const secs = SECTIONS.map(sec => ["sec:" + sec, "Раздел: " + SEC_RU[sec]]);
    const tops = TOPICS.map(t => ["topic:" + t, "Тема: " + t]);
    return [...base, ...secs, ...tops].map(([v, t]) => `<option value="${esc(v)}" ${v === S.ui.scope ? "selected" : ""}>${esc(t)}</option>`).join("");
  }

  function signScopeOptions() {
    return [["all", "Все знаки"], ["wrong", "Ошибки викторины"], ["bookmark", "Закладки"], ...Object.entries(CATS).map(([k, v]) => ["cat:" + k, v])]
      .map(([v, t]) => `<option value="${esc(v)}" ${v === S.ui.sscope ? "selected" : ""}>${esc(t)}</option>`).join("");
  }

  document.addEventListener("click", e => {
    const m = e.target.closest("nav button[data-mode]");
    if (m && !m.disabled) {
      S.ui.mode = m.dataset.mode;
      tabNotice = "";
      pushModeHistory(S.ui.mode);
      save(); render();
      return;
    }
    const b = e.target.closest("[data-act]");
    if (b && !b.disabled) act(b.dataset.act, b.dataset.id, b.dataset.v);
  });

  document.addEventListener("change", e => {
    if (e.target.id === "scope") {
      switchScope(e.target.value); save(); render();
    } else if (e.target.id === "sscope") {
      S.ui.sscope = e.target.value; S.ui.sidx = 0; S.sq = null; save(); render();
    } else if (e.target.id === "signSub") {
      S.ui.signSub = e.target.value; S.sq = null; save(); render();
    } else if (e.target.id === "importFile" && e.target.files && e.target.files[0]) {
      importProgress(e.target.files[0]); e.target.value = "";
    }
  });

  document.addEventListener("submit", e => {
    if (e.target.id === "examJump") {
      e.preventDefault();
      act("exam-goto", null, Number($("#examNumber").value) - 1);
    } else if (e.target.id === "learnJump") {
      e.preventDefault();
      const l = scopeIds();
      const n = Math.min(Math.max(0, Number($("#learnNum").value) - 1), l.length - 1);
      setLearnIdx(n); save(); render(); scrollToStageIfNeeded();
    }
  });

  document.addEventListener("keydown", e => {
    if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "SELECT")) return;
    if (examMenu || pendingSize || e.ctrlKey || e.metaKey || e.altKey) return;
    const mode = S.ui.mode;
    if (mode === "learn") {
      const l = scopeIds(), idx = getLearnIdx(l);
      if (e.key === "ArrowRight" && idx < l.length - 1) { setLearnIdx(idx + 1); save(); render(); }
      if (e.key === "ArrowLeft" && idx > 0) { setLearnIdx(idx - 1); save(); render(); }
    } else if (mode === "practice") {
      if (/^[1-4]$/.test(e.key) && S.pr && !S.pr.done) pick(+e.key - 1);
      else if (e.key === "Enter" && S.pr && S.pr.done) nextPractice();
    } else if (mode === "exam" && S.exam && !S.exam.submitted && !S.exam.legacySubmitted) {
      if (/^[1-4]$/.test(e.key)) act("exam-pick", null, +e.key - 1);
      if (e.key === "ArrowRight" && S.exam.i < S.exam.ids.length - 1) act("exam-next");
      if (e.key === "ArrowLeft" && S.exam.i > 0) act("exam-prev");
    } else if (mode === "signs") {
      if (S.ui.signSub === "quiz") {
        if (/^[1-4]$/.test(e.key) && S.sq && !S.sq.done) signPick(+e.key - 1);
        else if (e.key === "Enter" && S.sq && S.sq.done) act("squiz-next");
      } else {
        const n = signIds().length;
        if (e.key === "ArrowRight" && S.ui.sidx < n - 1) { S.ui.sidx++; save(); render(); }
        if (e.key === "ArrowLeft" && S.ui.sidx > 0) { S.ui.sidx--; save(); render(); }
      }
    }
  });

  // Безопасная синхронизация между вкладками БЕЗ обратной записи (нулевое эхо / zero ping-pong)
  function mergeIncomingState(incoming) {
    if (incoming.bankVersion!==BANK_VER || incoming._rev<S._rev) return false;
    if(incoming.epoch!==S.epoch && incoming._rev>S._rev){
      S=incoming; lastSavedRev=S._rev;
      return false;
    }
    const localUi = S.ui;
    for (const [sc,v] of Object.entries(incoming.ui?.learnIdx||{})) {
      if (sc!==localUi.scope || localUi.mode!=="learn") {
        localUi.learnIdx[sc]=v;
        localUi.learnId[sc]=incoming.ui?.learnId?.[sc]||null;
      }
    }
    const localActive=localUi.mode==="practice";
    S.drills={...S.drills,...incoming.drills};
    if(!localActive && incoming.drills?.[localUi.scope]) {
      const drill=incoming.drills[localUi.scope];
      S.pr=drill.pr; S.roundDone=drill.done;
    }
    const localLastMode = S.lastMode;
    const localPr = S.pr;
    const localExam = incoming._rev>S._rev || incoming._updatedAt>=S._updatedAt ? incoming.exam : S.exam;
    let conflictDetected = false;

    // Объединение статистики по каждому вопросу без потери локальных и внешних попыток
    const mergedStats = Object.assign({}, S.stats);
    const incStats = incoming.stats || {};
    Object.keys(incStats).forEach(id => {
      const loc = mergedStats[id], inc = incStats[id];
      if (!loc) {
        mergedStats[id] = inc;
      } else {
        const locTot = (loc.c || 0) + (loc.w || 0) + (loc.skipped || 0);
        const incTot = (inc.c || 0) + (inc.w || 0) + (inc.skipped || 0);
        if (locTot > 0 && incTot > 0 && loc.lastAttempt !== inc.lastAttempt && (locTot>=incTot || loc.c>inc.c || loc.w>inc.w)) {
          conflictDetected = true;
        }
        // Берём более свежую карточку, сохраняя максимум попыток и закладки
        const pickInc = (inc.lastAttempt || 0) >= (loc.lastAttempt || 0);
        const base = JSON.parse(JSON.stringify(pickInc ? inc : loc));
        const other = pickInc ? loc : inc;
        base.seen = !!(base.seen || other.seen);
        for(const [clock,fields] of [["bmAt",["bm"]],["markChangedAt",["mark","difficultAt"]],["reviewAt",["review"]]]) {
          const last=(inc[clock]||0)>=(loc[clock]||0)?inc:loc;
          for(const f of [clock,...fields]) base[f]=last[f];
        }
        base.lastViewedAt=Math.max(loc.lastViewedAt||0,inc.lastViewedAt||0)||null;
        base.c = Math.max(base.c || 0, other.c || 0);
        base.w = Math.max(base.w || 0, other.w || 0);
        base.skipped = Math.max(base.skipped || 0, other.skipped || 0);
        mergedStats[id] = base;
      }
    });

    // Объединение уроков, знаков, закладок и истории симуляций
    const mergedLessons = incoming.lessonsDone || S.lessonsDone;
    const mergedSignsSeen = Object.assign({}, S.signsSeen, incoming.signsSeen || {});
    const mergedSbm = incoming.sbm || S.sbm;
    const mergedSstats = Object.assign({}, S.sstats, incoming.sstats || {});
    const mergedE64Rec = Object.assign({}, S.exam64Recorded, incoming.exam64Recorded || {});

    const histSig = h => [h.mode, h.date, h.abandoned, h.correct, h.answered, h.size, h.key || h.archiveKey || ""].join("|");
    const histMap = new Map();
    (S.examHistory || []).forEach(h => histMap.set(histSig(h), h));
    (incoming.examHistory || []).forEach(h => histMap.set(histSig(h), h));
    const mergedHist = [...histMap.values()].sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));

    const logSig = x => x.uid || [x.time, x.id, x.mode, x.ok, x.skipped].join("|");
    const logMap = new Map();
    (S.log || []).forEach(x => logMap.set(logSig(x), x));
    (incoming.log || []).forEach(x => logMap.set(logSig(x), x));
    const mergedLog = [...logMap.values()].sort((a, b) => (a.time || 0) - (b.time || 0));

    S.stats = mergedStats;
    S.lessonsDone = mergedLessons;
    S.signsSeen = mergedSignsSeen;
    S.sbm = mergedSbm;
    S.sstats = mergedSstats;
    S.exam64Recorded = mergedE64Rec;
    S.examHistory = mergedHist;
    S.log = mergedLog;
    // Счётчик практики не должен откатиться при записи из вкладки с открытым уроком.
    const practised = mergedLog.filter(x=>x.mode==="practice" && !x.skipped);
    S.session.n = Math.max(S.session.n,incoming.session?.n||0,practised.length);
    S.session.ok = Math.max(S.session.ok,incoming.session?.ok||0,practised.filter(x=>x.ok).length);
    const counters=new Map();
    for(const entry of mergedLog){
      if(!mergedStats[entry.id]) continue;
      const counts=counters.get(entry.id)||{c:0,w:0,skipped:0};
      counts[entry.skipped?"skipped":entry.ok?"c":"w"]++;
      counters.set(entry.id,counts);
    }
    for(const [id,c] of counters) for(const k of ["c","w","skipped"]) mergedStats[id][k]=Math.max(mergedStats[id][k]||0,c[k]);
    S.studyLog=[...new Map([...S.studyLog,...(incoming.studyLog||[])].map(x=>[x.id+"|"+x.time,x])).values()].sort((a,b)=>a.time-b.time);
    if (typeof incoming.fs === "number") S.fs = incoming.fs;
    if (typeof incoming.dark === "boolean") S.dark = incoming.dark;
    if (incoming.lastMistakeReview) S.lastMistakeReview = incoming.lastMistakeReview;

    // UI вкладки остаётся строго локальным (не сбиваем режим, фильтр и открытую карточку соседней вкладки!)
    S.ui = localUi;
    S.lastMode = localLastMode;
    S.pr = localPr;
    S.exam = localExam;
    S._rev = Math.max(S._rev || 0, incoming._rev || 0);
    S._updatedAt = Math.max(S._updatedAt || 0, incoming._updatedAt || 0);
    lastSavedRev = S._rev;

    return conflictDetected;
  }

  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("storage", e => {
      if (e.key !== KEY || !e.newValue) return;
      try {
        const incoming = JSON.parse(e.newValue);
        if (!incoming || typeof incoming !== "object") return;
        if (incoming._rev<lastSavedRev || incoming.bankVersion!==BANK_VER) return;
        if ((incoming._rev || 0) === lastSavedRev && (incoming._updatedAt || 0) === (S._updatedAt || 0)) return;
        const replacing=incoming.epoch!==S.epoch && incoming._rev>S._rev;
        const hadConflict = mergeIncomingState(incoming);
        if(replacing && typeof history!=="undefined" && history.replaceState) history.replaceState({mode:S.ui.mode},"","#"+S.ui.mode);
        tabNotice = hadConflict
          ? "Обнаружены одновременные изменения в другой вкладке: проверьте последние ответы в журнале."
          : "Прогресс обновлён из другой открытой вкладки (режим текущей вкладки сохранён).";
        suppressSave = true;
        try {
          applyTheme();
          preserveScroll(render);
          window.refresh64Marks?.();
        } finally {
          suppressSave = false;
        }
      } catch (err) {}
    });

    window.addEventListener("popstate", () => {
      try {
        const h = (location.hash || "").replace(/^#/, "");
        if (VALID_MODES.includes(h) && S.ui.mode !== h) {
          S.ui.mode = h;
          save();
          render();
          if (h !== "exam64") window.leave64?.();
          if (h === "exam64" && window.renderExam64Home) window.renderExam64Home();
        }
      } catch (err) {}
    });
  }

  // Начальная санитария состояния
  try {
    if (typeof location !== "undefined" && location.hash) {
      const hm = location.hash.replace(/^#/, "");
      if (VALID_MODES.includes(hm)) S.ui.mode = hm;
    }
  } catch (e) {}
  applyTheme();
  render();
})();

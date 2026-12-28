/* Ontario M1 Trainer v6.6 — адаптивное меню-шторка и контроль прокрутки (на всех экранах). */
(function () {
  'use strict';
  if (typeof window === 'undefined' || !window.matchMedia) return;
  var mq = window.matchMedia('(max-width: 1080px), (max-height: 500px)');
  var btn = document.getElementById('menuBtn'), panel = document.getElementById('menuPanel'),
      back = document.getElementById('menuBackdrop'), closeBtn = document.getElementById('menuClose');
  if (!btn || !panel || !back || !closeBtn) return;

  function syncDrawerMode() {
    if (mq.matches) {
      panel.hidden = true;
      back.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      document.body.classList.remove('menu-open');
    } else {
      panel.hidden = false;
      back.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      document.body.classList.remove('menu-open');
    }
  }
  syncDrawerMode();

  function setOpen(open, returnFocus) {
    if (!mq.matches) return;
    panel.hidden = !open;
    back.hidden = !open;
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    document.body.classList.toggle('menu-open', open);
    if (open) closeBtn.focus();
    else if (returnFocus) btn.focus();
  }
  btn.addEventListener('click', function () { setOpen(panel.hidden, false); });
  closeBtn.addEventListener('click', function () { setOpen(false, true); });
  back.addEventListener('click', function () { setOpen(false, false); });
  panel.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('nav button[data-mode]')) setOpen(false, false);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && mq.matches && !panel.hidden) setOpen(false, true);
  });
  if (mq.addEventListener) mq.addEventListener('change', syncDrawerMode);
  else if (mq.addListener) mq.addListener(syncDrawerMode);

  // Прокрутка: выбор ответа, закладки, фильтры и смена темы НИКОГДА не вызывают скачок скролла (ни на ПК, ни на мобильных).
  var savedY = 0;
  var KEEP_SCROLL = '[data-act="exam-pick"],[data-act="pick"],[data-act="squiz-pick"],[data-act="bm"],[data-act="mark"],[data-act="sbm"],[data-act="ldone"],[data-act="fs"],[data-act="dark"],[data-e64="pick"],[data-e64="filter"],[data-e64="strict"]';
  var SCROLL_TOP = '[data-act="prev"],[data-act="next"],[data-act="pnext"],[data-act="lprev"],[data-act="lnext"],[data-act="sprev"],[data-act="snext"],[data-act="squiz-next"],[data-act="exam-prev"],[data-act="exam-next"],[data-act="exam-goto"],[data-e64="prev"],[data-e64="next"],[data-e64="goto"],[data-e64="skip"],[data-e64="new"],[data-e64="resume"],[data-e64="review"],[data-e64="home"],nav button[data-mode]';

  document.addEventListener('click', function () {
    savedY = window.scrollY || window.pageYOffset || 0;
  }, true);

  document.addEventListener('click', function (e) {
    if (!e.target || !e.target.closest) return;
    if (e.target.closest(KEEP_SCROLL)) {
      var targetY = savedY;
      window.scrollTo(0, targetY);
      if (window.requestAnimationFrame) {
        window.requestAnimationFrame(function () { window.scrollTo(0, targetY); });
      }
      return;
    }
    if (e.target.closest(SCROLL_TOP)) {
      var stage = document.getElementById('stage'), hdr = document.querySelector('header');
      if (stage && hdr) {
        var topY = Math.max(0, stage.getBoundingClientRect().top + (window.scrollY || window.pageYOffset || 0) - hdr.offsetHeight - 8);
        if ((window.scrollY || window.pageYOffset || 0) > topY) window.scrollTo(0, topY);
      }
    }
  });
})();

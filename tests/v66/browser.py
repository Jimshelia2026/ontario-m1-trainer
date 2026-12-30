#!/usr/bin/env python3
"""
Ontario M1 Trainer v6.7.1 — Chromium Browser, Responsive, SVG, Scroll, Difficult Questions & Persistence Test Suite.
Drives real Google Chrome via Chrome DevTools Protocol (CDP) using pure Python stdlib (zero external packages).
"""
import base64
import functools
import http.server
import json
import os
import pathlib
import shutil
import socket
import struct
import subprocess
import tempfile
import threading
import time
import urllib.request

BASE = pathlib.Path(__file__).resolve().parents[2]
CHROME_BIN = os.environ.get('CHROMIUM_PATH', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
SHOT_DIR = pathlib.Path(os.environ['SHOT_DIR']) if os.environ.get('SHOT_DIR') else None
OUT_JSON = pathlib.Path(os.environ['BROWSER_REPORT_JSON']) if os.environ.get('BROWSER_REPORT_JSON') else None

VIEWPORTS = [
    ('360x800', 360, 800, True),
    ('390x844', 390, 844, True),
    ('393x852', 393, 852, True),
    ('430x932', 430, 932, True),
    ('440x956', 440, 956, True),
    ('844x390', 844, 390, True),
    ('768x1024', 768, 1024, True),
    ('1024x768', 1024, 768, True),
    ('1280x800', 1280, 800, False),
    ('1440x900', 1440, 900, False),
    ('1920x1080', 1920, 1080, False),
]

class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

class CDPClient:
    def __init__(self, ws_url):
        rest = ws_url.replace('ws://', '')
        hostport, path = rest.split('/', 1)
        host, port = hostport.split(':')
        self.sock = socket.create_connection((host, int(port)), timeout=20)
        key = base64.b64encode(os.urandom(16)).decode()
        req = (
            f'GET /{path} HTTP/1.1\r\n'
            f'Host: {hostport}\r\n'
            f'Upgrade: websocket\r\n'
            f'Connection: Upgrade\r\n'
            f'Sec-WebSocket-Key: {key}\r\n'
            f'Sec-WebSocket-Version: 13\r\n\r\n'
        )
        self.sock.sendall(req.encode())
        buf = b''
        while b'\r\n\r\n' not in buf:
            buf += self.sock.recv(4096)
        self.buf = buf.split(b'\r\n\r\n', 1)[1]
        self.msg_id = 0
        self.events = []

    def _recv_exact(self, n):
        while len(self.buf) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise EOFError('WebSocket closed')
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def _read_frame(self):
        hdr = self._recv_exact(2)
        b1, b2 = hdr[0], hdr[1]
        opcode = b1 & 0x0F
        masked = (b2 & 0x80) != 0
        length = b2 & 0x7F
        if length == 126:
            length = struct.unpack('!H', self._recv_exact(2))[0]
        elif length == 127:
            length = struct.unpack('!Q', self._recv_exact(8))[0]
        mask = self._recv_exact(4) if masked else b''
        data = self._recv_exact(length)
        if masked:
            data = bytes(b ^ mask[i % 4] for i, b in enumerate(data))
        return opcode, data

    def _send_text(self, text):
        payload = text.encode('utf-8')
        mask = os.urandom(4)
        header = bytearray([0x81])
        n = len(payload)
        if n < 126:
            header.append(0x80 | n)
        elif n < 65536:
            header.append(0x80 | 126)
            header.extend(struct.pack('!H', n))
        else:
            header.append(0x80 | 127)
            header.extend(struct.pack('!Q', n))
        header.extend(mask)
        masked_payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        self.sock.sendall(bytes(header) + masked_payload)

    def send(self, method, params=None):
        self.msg_id += 1
        mid = self.msg_id
        self._send_text(json.dumps({'id': mid, 'method': method, 'params': params or {}}))
        while True:
            op, data = self._read_frame()
            if op == 8:
                raise RuntimeError('WS closed')
            if op == 9 or op != 1:
                continue
            msg = json.loads(data.decode('utf-8'))
            if msg.get('id') == mid:
                if 'error' in msg:
                    raise RuntimeError(f"CDP error {method}: {msg['error']}")
                return msg.get('result', {})
            self.events.append(msg)

    def eval_js(self, expr):
        res = self.send('Runtime.evaluate', {'expression': expr, 'returnByValue': True, 'awaitPromise': True})
        if 'exceptionDetails' in res:
            raise RuntimeError(f"JS exception: {res['exceptionDetails']}")
        return res.get('result', {}).get('value')

    def screenshot(self, filepath):
        res = self.send('Page.captureScreenshot', {'format': 'png'})
        pathlib.Path(filepath).write_bytes(base64.b64decode(res['data']))

    def close(self):
        try:
            self.sock.close()
        except Exception:
            pass

def find_free_port():
    s = socket.socket()
    s.bind(('127.0.0.1', 0))
    p = s.getsockname()[1]
    s.close()
    return p

def open_new_tab(debug_port, url='about:blank'):
    req = urllib.request.Request(f'http://127.0.0.1:{debug_port}/json/new?{url}', method='PUT')
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.loads(r.read().decode())

def close_tab(debug_port, target_id):
    try:
        urllib.request.urlopen(f'http://127.0.0.1:{debug_port}/json/close/{target_id}', timeout=5).read()
    except Exception:
        pass

def set_viewport(cdp, w, h, mobile=False):
    cdp.send('Emulation.setDeviceMetricsOverride', {
        'width': w, 'height': h,
        'deviceScaleFactor': 2 if mobile else 1,
        'mobile': mobile
    })

def navigate_wait(cdp, url):
    cdp.events.clear()
    cdp.send('Page.navigate', {'url': url})
    for _ in range(80):
        time.sleep(0.05)
        ok = cdp.eval_js('document.readyState === "complete" && !!document.querySelector("#stage .card")')
        if ok:
            break
    time.sleep(0.08)

def click_mode(cdp, mode):
    cdp.eval_js(f"""(() => {{
        const mb = document.getElementById('menuBtn');
        const panel = document.getElementById('menuPanel');
        if (mb && getComputedStyle(mb).display !== 'none' && panel && panel.hidden) mb.click();
        const b = document.querySelector('nav button[data-mode="{mode}"]');
        if (b) b.click();
    }})()""")
    time.sleep(0.08)

def collect_runtime_errors(cdp):
    errs = []
    for ev in cdp.events:
        if ev.get('method') == 'Runtime.exceptionThrown':
            errs.append(json.dumps(ev.get('params', {}), ensure_ascii=False)[:200])
        elif ev.get('method') == 'Log.entryAdded' and ev.get('params', {}).get('entry', {}).get('level') == 'error':
            errs.append(ev['params']['entry'].get('text', ''))
    return errs

def main():
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(QuietHandler, directory=str(BASE)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base_url = f'http://127.0.0.1:{server.server_port}/'

    if SHOT_DIR:
        SHOT_DIR.mkdir(parents=True, exist_ok=True)

    debug_port = find_free_port()
    user_data = tempfile.mkdtemp(prefix='m1_v66_chrome_')
    chrome = subprocess.Popen(
        [
            CHROME_BIN, '--headless=new', '--no-sandbox', '--disable-gpu',
            '--disable-dev-shm-usage', '--no-first-run', '--no-default-browser-check',
            f'--remote-debugging-port={debug_port}',
            f'--user-data-dir={user_data}',
            'about:blank'
        ],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
    )

    results = []
    errors = []

    def chk(scope, name, ok, detail=''):
        results.append({'scope': scope, 'check': name, 'pass': bool(ok), 'detail': str(detail)})

    try:
        # Wait for DevTools JSON endpoint
        ver_info = None
        for _ in range(80):
            try:
                with urllib.request.urlopen(f'http://127.0.0.1:{debug_port}/json/version', timeout=2) as r:
                    ver_info = json.loads(r.read().decode())
                    break
            except Exception:
                time.sleep(0.1)
        if not ver_info:
            raise RuntimeError('Chrome DevTools failed to start')
        browser_ver = ver_info.get('Browser', 'Chrome')

        # Main tab
        tab = open_new_tab(debug_port)
        cdp = CDPClient(tab['webSocketDebuggerUrl'])
        cdp.send('Page.enable')
        cdp.send('Runtime.enable')
        cdp.send('Log.enable')

        # ---- 1. Test ALL 11 required viewports ----
        for vp, w, h, is_mob in VIEWPORTS:
            set_viewport(cdp, w, h, is_mob)
            navigate_wait(cdp, base_url)
            cdp.eval_js('localStorage.clear()')
            navigate_wait(cdp, base_url)

            hdr_h = cdp.eval_js('Math.round(document.querySelector("header").getBoundingClientRect().height)')
            chk(vp, 'compact header (<76px)', hdr_h < 76, f'{hdr_h}px')

            ov_learn = cdp.eval_js('document.documentElement.scrollWidth <= window.innerWidth')
            chk(vp, 'no horizontal overflow (learn)', ov_learn)

            if SHOT_DIR and vp in ('1440x900', '390x844', '440x956', '768x1024'):
                cdp.screenshot(SHOT_DIR / f'after_{vp}_learn.png')

            click_mode(cdp, 'exam64')
            cdp.eval_js('document.querySelector(\'[data-e64="new"]\').click()')
            time.sleep(0.08)

            strip_h = cdp.eval_js('Math.round(document.querySelector("#stage .exam-strip-wrap").getBoundingClientRect().height)')
            chk(vp, 'exam64 single-line strip (<74px)', strip_h < 74, f'{strip_h}px')

            nav_pos = cdp.eval_js("""(() => {
                const opts = document.querySelectorAll('#stage .opt');
                const lastOpt = opts[opts.length - 1];
                const nav = document.querySelector('#stage .exam-nav');
                const strip = document.querySelector('#stage .exam-strip-wrap');
                if (!lastOpt || !nav || !strip) return false;
                return lastOpt.getBoundingClientRect().bottom <= nav.getBoundingClientRect().top + 4
                    && nav.getBoundingClientRect().bottom <= strip.getBoundingClientRect().top + 4;
            })()""")
            chk(vp, 'exam64 Prev/Next below options & above strip', nav_pos)

            ov_e64 = cdp.eval_js('document.documentElement.scrollWidth <= window.innerWidth')
            chk(vp, 'no horizontal overflow (exam64)', ov_e64)

            if SHOT_DIR and vp in ('1440x900', '390x844', '440x956', '768x1024', '844x390'):
                cdp.screenshot(SHOT_DIR / f'after_{vp}_exam64.png')

            vp_errs = collect_runtime_errors(cdp)
            chk(vp, 'zero runtime/console errors', len(vp_errs) == 0, '; '.join(vp_errs))
            errors.extend(vp_errs)

        # ---- 2. Deep Functional, SVG, Scroll, Persistence, Multi-tab, Back Navigation ----
        set_viewport(cdp, 390, 844, True)
        cdp.eval_js('localStorage.clear()')
        navigate_wait(cdp, base_url)

        loaded_ok = cdp.eval_js('window.M1_QUESTIONS.length===455 && window.M1_SIGNS.length===100 && window.M1_LESSONS.length===18')
        chk('functional', 'v6.7.1 bank loaded (455/100/18)', loaded_ok)

        # 2a. All 18 lessons load valid SVG diagrams
        click_mode(cdp, 'lessons')
        bad_lessons = []
        for idx in range(18):
            cdp.eval_js(f'document.querySelector(\'[data-act="lgoto"][data-v="{idx}"]\').click()')
            time.sleep(0.06)
            img_ok = cdp.eval_js("""(async () => {
                const imgs = Array.from(document.querySelectorAll('#stage img'));
                if (!imgs.length) return false;
                await Promise.all(imgs.map(i => i.complete ? Promise.resolve() : new Promise(r => { i.onload = i.onerror = r; })));
                return imgs.every(i => i.complete && i.naturalWidth > 0);
            })()""")
            if not img_ok:
                bad_lessons.append(idx + 1)
            if SHOT_DIR and idx in (2, 7, 8, 9, 13):
                cdp.screenshot(SHOT_DIR / f'after_390x844_lesson_{idx+1}.png')
        chk('svg', 'all 18 lessons render valid SVG diagrams', len(bad_lessons) == 0, f'bad={bad_lessons}')

        # 2b. Real Chrome getBBox() check for ZERO text clipping across ALL 17 diagram SVGs + 26 new sign/hand-signal SVGs (43 total)
        clipped = []
        all_svgs = sorted((BASE / 'assets/diagrams').glob('*.svg')) + sorted((BASE / 'assets/signs').glob('*.svg'))
        for sf in all_svgs:
            svg_json = json.dumps(sf.read_text(encoding='utf-8'))
            issues = cdp.eval_js(f"""(() => {{
                const host = document.createElement('div');
                host.style.cssText = 'position:fixed;left:-9999px;top:0;width:640px;';
                host.innerHTML = {svg_json};
                document.body.appendChild(host);
                const svg = host.querySelector('svg');
                const vb = svg.viewBox.baseVal;
                const bad = [];
                svg.querySelectorAll('text').forEach(t => {{
                    const bb = t.getBBox();
                    if (bb.x < -1 || bb.y < -1 || (bb.x + bb.width) > vb.width + 2 || (bb.y + bb.height) > vb.height + 2) {{
                        bad.push({{ text: t.textContent.slice(0, 36), right: Math.round(bb.x + bb.width), vbW: vb.width, bottom: Math.round(bb.y + bb.height), vbH: vb.height }});
                    }}
                }});
                host.remove();
                return bad;
            }})()""")
            if issues:
                clipped.append({'file': str(sf.relative_to(BASE)), 'issues': issues})
        chk('svg', f'zero SVG text clipping across all {len(all_svgs)} SVGs (Chrome getBBox)', len(clipped) == 0, json.dumps(clipped, ensure_ascii=False)[:300])

        # 2c. GENUINE NON-ZERO SCROLL PRESERVATION TEST (Practice + Exam64 + M1 Exam)
        # Bump font size to 26px so card strictly overflows viewport height
        cdp.eval_js('for(let i=0;i<4;i++) document.querySelector(\'[data-act="fs"][data-v="1"]\').click()')
        click_mode(cdp, 'practice')
        sc_prac = cdp.eval_js("""(() => {
            const maxY = document.documentElement.scrollHeight - window.innerHeight;
            const target = Math.min(140, Math.max(80, Math.floor(maxY * 0.6)));
            window.scrollTo(0, target);
            const yBefore = Math.round(window.scrollY);
            document.querySelector('#stage [data-act="pick"]').click();
            const yAfter = Math.round(window.scrollY);
            return { maxY, yBefore, yAfter };
        })()""")
        chk('scroll', 'Practice initial scroll genuinely > 0', sc_prac['yBefore'] >= 60, json.dumps(sc_prac))
        chk('scroll', 'Practice pick preserves non-zero scroll (|delta|<=2px)', abs(sc_prac['yAfter'] - sc_prac['yBefore']) <= 2, json.dumps(sc_prac))

        click_mode(cdp, 'exam64')
        cdp.eval_js('document.querySelector(\'[data-e64="new"]\').click()')
        time.sleep(0.06)
        sc_e64 = cdp.eval_js("""(() => {
            const maxY = document.documentElement.scrollHeight - window.innerHeight;
            const target = Math.min(140, Math.max(80, Math.floor(maxY * 0.6)));
            window.scrollTo(0, target);
            const yBefore = Math.round(window.scrollY);
            document.querySelector('#stage [data-e64="pick"]').click();
            const yAfter = Math.round(window.scrollY);
            return { maxY, yBefore, yAfter };
        })()""")
        chk('scroll', 'Exam64 initial scroll genuinely > 0', sc_e64['yBefore'] >= 60, json.dumps(sc_e64))
        chk('scroll', 'Exam64 pick preserves non-zero scroll (|delta|<=2px)', abs(sc_e64['yAfter'] - sc_e64['yBefore']) <= 2, json.dumps(sc_e64))

        # Dark mode + 26px large font zero overflow check & screenshot
        cdp.eval_js('document.querySelector(\'[data-act="dark"]\').click()')
        time.sleep(0.05)
        dark_ok = cdp.eval_js('document.body.classList.contains("dark") && document.documentElement.scrollWidth <= window.innerWidth')
        chk('ux', 'Dark mode + 26px large font has zero horizontal overflow', dark_ok)
        if SHOT_DIR:
            cdp.screenshot(SHOT_DIR / 'after_390x844_dark_fs26_exam64.png')
        # Reset font size & light mode
        cdp.eval_js('for(let i=0;i<4;i++) document.querySelector(\'[data-act="fs"][data-v="-1"]\').click(); document.querySelector(\'[data-act="dark"]\').click()')

        # 2d. Complete 64-question exam with EXACT 51 right, 8 wrong, 5 skipped -> verify 79.7%, section table, reload idempotency
        cdp.eval_js("""(() => {
            window.confirm = () => true;
            const s = JSON.parse(localStorage.getItem('m1trainer.v63.exam64.session'));
            const byId = Object.fromEntries(window.M1_QUESTIONS.map(q => [q.id, q]));
            s.answers = {};
            for (let i = 0; i < 51; i++) {
                const id = s.order[i];
                s.answers[id] = s.perms[id].indexOf(byId[id].correct);
            }
            for (let i = 51; i < 59; i++) {
                const id = s.order[i];
                s.answers[id] = (s.perms[id].indexOf(byId[id].correct) + 1) % 4;
            }
            localStorage.setItem('m1trainer.v63.exam64.session', JSON.stringify(s));
        })()""")
        cdp.eval_js('document.querySelector(\'[data-e64="submit"]\').click()')
        time.sleep(0.08)
        res_txt = cdp.eval_js('document.getElementById("stage").innerText')
        chk('exam64', '51/64 displays exact 79.7% (not 80%)', '51 / 64' in res_txt and '79.7%' in res_txt, res_txt[:160])
        chk('exam64', 'Separate wrong (8) & skipped (5) displayed', 'Неверных ответов' in res_txt and 'Пропущено' in res_txt)
        chk('exam64', 'Section breakdown table displayed', 'Результаты по разделам' in res_txt and 'Дорожные знаки' in res_txt and 'Управление мотоциклом' in res_txt)
        if SHOT_DIR:
            cdp.screenshot(SHOT_DIR / 'after_390x844_exam64_results.png')

        # Reload idempotency check
        navigate_wait(cdp, base_url)
        click_mode(cdp, 'exam64')
        cdp.eval_js('document.querySelector(\'[data-e64="review"]\').click()')
        time.sleep(0.06)
        hist_cnt = cdp.eval_js("JSON.parse(localStorage.getItem('m1trainer.v3')).examHistory.filter(e=>e.mode==='exam64'&&!e.abandoned).length")
        chk('exam64', 'Reload review is idempotent (recorded once)', hist_cnt == 1, f'cnt={hist_cnt}')

        # 2e. Full-bank M1 simulation (455 questions) compact strip + jump to 455
        click_mode(cdp, 'exam')
        cdp.eval_js('document.querySelector(\'[data-act="exam-start"][data-v="full"]\').click()')
        time.sleep(0.1)
        full_h = cdp.eval_js('Math.round(document.querySelector("#stage .exam-strip-wrap").getBoundingClientRect().height)')
        chk('exam-full', 'Full-bank (455) strip stays compact (<74px)', full_h < 74, f'{full_h}px')
        cdp.eval_js('document.getElementById("examNumber").value = "455"; document.getElementById("examJump").dispatchEvent(new Event("submit", {cancelable:true, bubbles:true}))')
        time.sleep(0.06)
        txt455 = cdp.eval_js('document.getElementById("stage").innerText')
        chk('exam-full', 'Jump to question 455 works', 'Вопрос 455 из 455' in txt455)

        # 2e2. v6.7 Difficult Question («⚑ Трудный вопрос») end-to-end flow + reload persistence
        click_mode(cdp, 'practice')
        diff_btn_ok = cdp.eval_js('!!document.querySelector(\'[data-act="mark"][data-v="difficult"]\')')
        cdp.eval_js('document.querySelector(\'[data-act="mark"][data-v="difficult"]\').click()')
        time.sleep(0.06)
        diff_marked = cdp.eval_js('document.getElementById("stage").innerText.includes("✓ Трудный вопрос")')
        click_mode(cdp, 'mistakes')
        diff_listed = cdp.eval_js('const t=document.getElementById("stage").innerText; t.includes("Отмеченные как «Трудный вопрос» (1)") && t.includes("Почему:")')
        navigate_wait(cdp, base_url)
        click_mode(cdp, 'mistakes')
        diff_persisted = cdp.eval_js('document.getElementById("stage").innerText.includes("Отмеченные как «Трудный вопрос» (1)")')
        chk('difficult', 'Difficult Question button marks in Practice, displays with explanations & persists after reload',
            bool(diff_btn_ok and diff_marked and diff_listed and diff_persisted),
            f'btn={diff_btn_ok} marked={diff_marked} listed={diff_listed} persisted={diff_persisted}')

        # 2f. Browser Back navigation
        click_mode(cdp, 'progress')
        click_mode(cdp, 'signs')
        cdp.eval_js('history.back()')
        time.sleep(0.12)
        back_txt = cdp.eval_js('document.getElementById("stage").innerText')
        chk('navigation', 'Browser Back button returns to Progress', 'Прогресс и резервное копирование' in back_txt)

        # 2g. Multi-tab sync (real 2nd Chrome tab in Learn while Tab 1 is in Practice + quiet-period ZERO write ping-pong check!)
        click_mode(cdp, 'practice')
        tab2 = open_new_tab(debug_port)
        cdp2 = CDPClient(tab2['webSocketDebuggerUrl'])
        cdp2.send('Page.enable')
        cdp2.send('Runtime.enable')
        navigate_wait(cdp2, base_url)
        click_mode(cdp2, 'learn')
        cdp2.eval_js('document.querySelector(\'[data-act="next"]\').click()')
        time.sleep(0.15)
        rev_before_quiet = cdp.eval_js('JSON.parse(localStorage.getItem("m1trainer.v3"))._rev')
        tab1_banner = cdp.eval_js('document.getElementById("banner").innerText')
        tab1_mode = cdp.eval_js('document.querySelector("nav button.active").dataset.mode')
        time.sleep(0.45)
        rev_after_quiet = cdp.eval_js('JSON.parse(localStorage.getItem("m1trainer.v3"))._rev')
        chk('multi-tab', 'Tab 1 (Practice) syncs from Tab 2 (Learn), keeps local mode, ZERO follow-up writes in quiet period',
            'другой открытой вкладки' in tab1_banner and tab1_mode == 'practice' and rev_before_quiet == rev_after_quiet,
            f'mode={tab1_mode} rev={rev_before_quiet}->{rev_after_quiet}')
        cdp2.close()
        close_tab(debug_port, tab2['id'])

        # 2h. Desktop 1440x900 Progress & Results AFTER screenshots
        if SHOT_DIR:
            set_viewport(cdp, 1440, 900, False)
            click_mode(cdp, 'progress')
            time.sleep(0.08)
            cdp.screenshot(SHOT_DIR / 'after_1440x900_progress.png')
            click_mode(cdp, 'exam64')
            cdp.eval_js('document.querySelector(\'[data-e64="review"]\').click()')
            time.sleep(0.08)
            cdp.screenshot(SHOT_DIR / 'after_1440x900_exam64_results.png')

        # 2h2. v6.7 DriveTest section-by-section mode in Exam64 (1-20 signs, 21-40 rules, 41-64 motorcycle)
        click_mode(cdp, 'exam64')
        cdp.eval_js('window.confirm=()=>true; document.querySelector(\'[data-e64="new"]\').click()')
        time.sleep(0.08)
        sec1_ok = cdp.eval_js('document.getElementById("stage").innerText.includes("Раздел 1 из 3: Дорожные знаки")')
        cdp.eval_js('document.getElementById("e64Num").value="21"; document.getElementById("e64Jump").dispatchEvent(new Event("submit",{cancelable:true,bubbles:true}))')
        time.sleep(0.05)
        sec2_ok = cdp.eval_js('document.getElementById("stage").innerText.includes("Раздел 2 из 3: Правила движения")')
        cdp.eval_js('document.getElementById("e64Num").value="41"; document.getElementById("e64Jump").dispatchEvent(new Event("submit",{cancelable:true,bubbles:true}))')
        time.sleep(0.05)
        sec3_ok = cdp.eval_js('document.getElementById("stage").innerText.includes("Раздел 3 из 3: Управление мотоциклом")')
        chk('exam64-sections', 'DriveTest section-by-section order (1-20 Signs -> 21-40 Rules -> 41-64 Motorcycle)',
            bool(sec1_ok and sec2_ok and sec3_ok), f's1={sec1_ok} s2={sec2_ok} s3={sec3_ok}')

        # 2i. Disabled localStorage in real Chrome (3rd tab with SecurityError injected before scripts run)
        tab3 = open_new_tab(debug_port)
        cdp3 = CDPClient(tab3['webSocketDebuggerUrl'])
        cdp3.send('Page.enable')
        cdp3.send('Runtime.enable')
        cdp3.send('Log.enable')
        cdp3.send('Page.addScriptToEvaluateOnNewDocument', {
            'source': 'Object.defineProperty(window, "localStorage", { get() { throw new DOMException("Blocked", "SecurityError"); } });'
        })
        set_viewport(cdp3, 390, 844, True)
        navigate_wait(cdp3, base_url)
        blk_banner = cdp3.eval_js('document.getElementById("banner").innerText')
        click_mode(cdp3, 'exam64')
        cdp3.eval_js('document.querySelector(\'[data-e64="new"]\').click()')
        time.sleep(0.06)
        cdp3.eval_js('document.querySelector(\'[data-e64="pick"]\').click(); document.querySelector(\'[data-e64="next"]\').click()')
        time.sleep(0.06)
        blk_stage = cdp3.eval_js('document.getElementById("stage").innerText')
        blk_roundtrip = cdp3.eval_js("""(() => {
            window.confirm = () => true;
            const live = window.M1Exam64.getActiveSession();
            const q0 = live.order[0];
            const ans0 = live.answers[q0];
            const payload = JSON.stringify({
                format: 'm1-progress', version: 3, appVersion: '6.7',
                data: { v: 3, bankVersion: 670, stats: {}, lessonsDone: {}, examHistory: [], dailyLog: {} },
                exam64: live,
                exam64History: window.M1Exam64.getActiveHistory()
            });
            window.M1Exam64.clearActiveSession();
            const ok = window.M1Progress.importFromJsonText(payload);
            const after = window.M1Exam64.getActiveSession();
            return ok && !!after && after.cursor === 1 && after.order[0] === q0 && after.answers[q0] === ans0
                && JSON.stringify(after.perms[q0]) === JSON.stringify(live.perms[q0]);
        })()""")
        blk_errs = collect_runtime_errors(cdp3)
        chk('blocked-storage', 'Disabled localStorage warns, runs exam64 in-memory & round-trips JSON export/import with zero errors',
            len(blk_errs) == 0 and 'недоступно' in blk_banner and 'Вопрос 2 из 64' in blk_stage and bool(blk_roundtrip),
            f'roundtrip={blk_roundtrip} errs={blk_errs}')
        cdp3.close()
        close_tab(debug_port, tab3['id'])

        func_errs = collect_runtime_errors(cdp)
        chk('functional', 'Zero console/page errors across all functional flows', len(func_errs) == 0, '; '.join(func_errs))
        errors.extend(func_errs)

        cdp.close()
        close_tab(debug_port, tab['id'])

    finally:
        chrome.terminate()
        try:
            chrome.wait(timeout=5)
        except Exception:
            chrome.kill()
        shutil.rmtree(user_data, ignore_errors=True)
        server.shutdown()

    summary = {
        'browser': browser_ver,
        'passed': sum(1 for r in results if r['pass']),
        'total': len(results),
        'failed': [r for r in results if not r['pass']],
        'errors': errors,
        'details': results
    }
    if OUT_JSON:
        OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
        OUT_JSON.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({k: v for k, v in summary.items() if k != 'details'}, ensure_ascii=False, indent=2))
    if summary['failed'] or errors:
        raise SystemExit(1)

if __name__ == '__main__':
    main()

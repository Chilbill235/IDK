const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const http = require('http');
const WebSocket = require('ws');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9333;
const OUT = __dirname;
const URL = 'http://localhost:5199/';
const TOKEN = 'sbs_verify_localtest_9f3a1b';

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.events = [];
    ws.on('message', raw => {
      const msg = JSON.parse(raw.toString());
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      } else if (msg.method) this.events.push(msg);
    });
  }
  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.id;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression, awaitPromise = false) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
    if (r.exceptionDetails) throw new Error('EVAL: ' + (r.exceptionDetails.text || '') + ' ' + (r.exceptionDetails.exception?.description || ''));
    return r.result.value;
  }
  async shot(name) {
    const r = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(r.data, 'base64'));
  }
}

(async () => {
  const profile = path.join(OUT, 'profile');
  fs.rmSync(profile, { recursive: true, force: true });
  const proc = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio',
    '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1440,900', 'about:blank',
  ], { stdio: 'ignore' });

  let target;
  for (let i = 0; i < 40; i++) {
    try {
      const list = await getJson(`http://127.0.0.1:${PORT}/json/list`);
      target = list.find(t => t.type === 'page');
      if (target) break;
    } catch (e) {}
    await sleep(250);
  }
  if (!target) throw new Error('No Edge target');

  const ws = new WebSocket(target.webSocketDebuggerUrl, { perMessageDeflate: false });
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  const cdp = new CDP(ws);

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `try {
      localStorage.setItem('sb26_token', ${JSON.stringify(TOKEN)});
      localStorage.setItem('sb26_session', ${JSON.stringify(JSON.stringify({ username: 'will', display: 'Will', avatar: 'WI' }))});
    } catch (e) {}`,
  });

  await cdp.send('Page.navigate', { url: URL });
  await sleep(2600);
  const gateInfo = await cdp.eval(`(() => {
    const gate = document.getElementById('sbBootGate');
    return {
      gatePresent: !!gate,
      pct: document.getElementById('bootAppPct')?.textContent || null,
      label: document.getElementById('bootAppLabel')?.textContent || null,
      tip: document.getElementById('bootAppTip')?.textContent || null,
      step: [...document.querySelectorAll('#bootAppSteps li')].map(li => li.textContent.trim()),
      gateVisible: gate ? getComputedStyle(gate).display !== 'none' && gate.getBoundingClientRect().width > 200 : false,
    };
  })()`);
  await cdp.shot('01-boot.png');

  await sleep(4200);
  const homeInfo = await cdp.eval(`(() => {
    const vis = (sel) => { const el = document.querySelector(sel); if (!el) return null; const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return s.display !== 'none' && r.width > 8 && r.height > 8; };
    return {
      gatePresent: !!document.getElementById('sbBootGate'),
      homeVisible: vis('.workspace'),
      privilege: !!window.AM_PRIVILEGED,
      modEntryVisible: vis('[data-mod-open], #modEntry, .mod-entry, #btnMod') ,
      modules: document.querySelectorAll('.module').length,
      moduleCats: [...document.querySelectorAll('.m-cat-title')].map(e => e.textContent),
      me: window.ME ? { username: ME.username, role: ME.role } : null,
      topbarTitle: document.querySelector('.topbar-title, .logo-text, .brand-text')?.textContent?.trim() || null,
      toasts: [...document.querySelectorAll('.toast')].map(t => t.textContent.replace(/\\s+/g, ' ').trim()),
    };
  })()`);
  await cdp.shot('02-home.png');

  // Messages modal
  await cdp.eval(`(async () => { window.App?.openChat?.(); await new Promise(r => setTimeout(r, 700)); })()`, true);
  await sleep(900);
  const chatInfo = await cdp.eval(`(() => {
    const app = document.querySelector('.imsg-app');
    const empty = document.getElementById('imsgEmpty');
    return {
      open: !!app && getComputedStyle(app).display !== 'none',
      width: app ? Math.round(app.getBoundingClientRect().width) : null,
      height: app ? Math.round(app.getBoundingClientRect().height) : null,
      count: document.getElementById('imsgConvCount')?.textContent,
      emptyVisible: !!empty && !empty.classList.contains('hidden'),
      emptyCta: document.getElementById('imsgEmptyBtn')?.textContent?.trim() || null,
      convEmpty: document.querySelector('.imsg-conv-empty')?.textContent?.replace(/\\s+/g, ' ').trim() || null,
    };
  })()`);
  await cdp.shot('03-messages.png');
  await cdp.eval(`window.App?.closeChat?.()`);
  await sleep(500);

  // Mod panel
  const modOpen = await cdp.eval(`typeof window.openModPanel === 'function'`);
  if (modOpen) {
    await cdp.eval(`window.openModPanel()`);
    await sleep(1600);
    const modInfo = await cdp.eval(`(() => {
      const shell = document.querySelector('.mp2-shell');
      return {
        shell: !!shell,
        tabs: [...document.querySelectorAll('.mp2-tab')].map(t => t.textContent.replace(/\\s+/g, ' ').trim()),
        stats: [...document.querySelectorAll('.mp2-stat')].map(s => s.textContent.replace(/\\s+/g, ' ').trim()).slice(0, 6),
        paneText: document.querySelector('.mp2-pane')?.innerText?.replace(/\\s+/g, ' ').slice(0, 300) || null,
      };
    })()`);
    await cdp.shot('04-mod-overview.png');
    await cdp.eval(`document.querySelectorAll('.mp2-tab')[1]?.click()`);
    await sleep(700);
    const modUsers = await cdp.eval(`(() => ({
      users: [...document.querySelectorAll('.mp2-user-row')].map(r => r.textContent.replace(/\\s+/g, ' ').trim()).slice(0, 5),
      roleChips: [...document.querySelectorAll('.mp2-chip')].map(c => c.textContent.trim()).slice(0, 8),
      searched: !!document.getElementById('mp2UserSearch'),
    }))()`);
    await cdp.shot('05-mod-users.png');
    await cdp.eval(`document.getElementById('mp2Close')?.click()`);
    console.log('MOD', JSON.stringify({ modInfo, modUsers }, null, 1));
  }

  const errors = cdp.events.filter(e =>
    (e.method === 'Runtime.exceptionThrown') ||
    (e.method === 'Log.entryAdded' && e.params?.entry?.level === 'error') ||
    (e.method === 'Runtime.consoleAPICalled' && e.params?.type === 'error')
  ).map(e => {
    if (e.method === 'Runtime.exceptionThrown') return 'EXC: ' + (e.params.exceptionDetails.text || '') + ' ' + (e.params.exceptionDetails.exception?.description || '');
    if (e.method === 'Log.entryAdded') return 'LOG: ' + e.params.entry.text + ' @ ' + (e.params.entry.url || '');
    return 'CONSOLE: ' + e.params.args.map(a => a.value ?? a.description ?? '').join(' ');
  });

  const netFails = cdp.events.filter(e => e.method === 'Network.loadingFailed').map(e => e.params.errorText + ' ' + (e.params.blockedReason || '')).slice(0, 10);

  console.log('GATE', JSON.stringify(gateInfo, null, 1));
  console.log('HOME', JSON.stringify(homeInfo, null, 1));
  console.log('CHAT', JSON.stringify(chatInfo, null, 1));
  console.log('ERRORS', JSON.stringify(errors, null, 1));
  console.log('NETFAILS', JSON.stringify(netFails, null, 1));

  ws.close();
  proc.kill();
  process.exit(0);
})().catch(err => { console.error('HARNESS FAIL', err); process.exit(1); });
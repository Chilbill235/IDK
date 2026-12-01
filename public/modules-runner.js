/* modules-runner.js v85 — module execution core.
   runModule() routes to a hooked target or runs locally; executeModuleLocally()
   covers RealAPIs, PrankEngine and built-in handlers so every registry id works. */
'use strict';
(function () {
  const state = () => window.state || window.SafeBeef?.state || {};
  const me = () => window.ME || window.Auth?.current?.() || {};
  const toast = (t, m, ty, d) => window.showToast?.(t, m, ty, d);
  const log = html => window.SafeBeef?.log?.(html);
  const esc = s =>
    String(s == null ? '' : s).replace(
      /[&<>"']/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );

  const registry = () => window.MODULE_REGISTRY || [];
  const findMod = id => registry().find(m => m.id === id);

  /* ------------------------------------------------------------------ *
   *  Module configs (consumed by config-dialog.js via ModuleConfig)
   * ------------------------------------------------------------------ */
  const CONFIGS = {
    'sys-toast': {
      options: [
        { id: 'title', type: 'text', label: 'Title', default: 'SafeBeef' },
        { id: 'message', type: 'text', label: 'Message', default: 'This is a test toast' },
        {
          id: 'type',
          type: 'select',
          label: 'Style',
          options: ['info', 'success', 'warning', 'danger', 'purple'],
          default: 1,
        },
      ],
    },
    'sys-push': {
      options: [
        { id: 'title', type: 'text', label: 'Title', default: 'SafeBeef' },
        { id: 'body', type: 'text', label: 'Body', default: 'Test notification' },
      ],
    },
    'sys-share': {
      options: [
        { id: 'title', type: 'text', label: 'Title', default: 'SafeBeef' },
        { id: 'url', type: 'text', label: 'URL', default: '' },
      ],
    },
    'sys-tts': {
      options: [
        { id: 'text', type: 'text', label: 'Text to speak', default: 'SafeBeef is online' },
      ],
    },
    'media-speak': {
      options: [
        { id: 'text', type: 'text', label: 'Text to speak', default: 'Hello from SafeBeef' },
      ],
    },
    'sys-clip-w': {
      options: [{ id: 'text', type: 'text', label: 'Clipboard text', default: 'SafeBeef' }],
    },
    'api-qr': { options: [{ id: 'data', type: 'text', label: 'QR content', default: '' }] },
    'api-weather': {
      options: [{ id: 'city', type: 'text', label: 'City (blank = my location)', default: '' }],
    },
    'data-pokemon': {
      options: [{ id: 'query', type: 'text', label: 'Pokémon name or ID', default: 'pikachu' }],
    },
    'data-github': {
      options: [{ id: 'username', type: 'text', label: 'GitHub username', default: 'octocat' }],
    },
    'data-country': {
      options: [{ id: 'query', type: 'text', label: 'Country name', default: 'Japan' }],
    },
    'data-dns': {
      options: [{ id: 'domain', type: 'text', label: 'Domain', default: 'example.com' }],
    },
    'data-holiday': {
      options: [{ id: 'country', type: 'text', label: 'Country code', default: 'US' }],
    },
    'sec-crypto': { options: [{ id: 'text', type: 'text', label: 'Text to hash', default: '' }] },
  };
  if (!window.ModuleConfig) {
    const map = Object.assign({}, CONFIGS);
    window.ModuleConfig = {
      has: id => !!(map[id] && map[id].options && map[id].options.length),
      get: id => map[id] || { options: [] },
      set: (id, cfg) => {
        map[id] = cfg;
      },
    };
  }

  /* ------------------------------------------------------------------ *
   *  Small UI helpers
   * ------------------------------------------------------------------ */
  (function injectStyles() {
    if (document.getElementById('sbModStyles')) return;
    const s = document.createElement('style');
    s.id = 'sbModStyles';
    s.textContent = `
.sb-mod-loading{display:flex;align-items:center;gap:10px;padding:6px 0;color:var(--color-text-secondary);font-size:13px}
.sb-mod-spinner{width:18px;height:18px;flex:0 0 auto;border:2px solid var(--color-border-hover);border-top-color:var(--color-brand);border-radius:50%;animation:sbModSpin .7s linear infinite}
@keyframes sbModSpin{to{transform:rotate(360deg)}}
.sb-mod-rows{display:flex;flex-direction:column;gap:1px;overflow:hidden;border:1px solid var(--color-border);border-radius:12px;background:var(--color-border)}
.sb-mod-row{display:flex;align-items:flex-start;justify-content:space-between;gap:14px;padding:10px 13px;background:var(--color-surface)}
.sb-mod-row .k{flex:0 0 auto;color:var(--color-text-muted);font-size:10px;font-weight:700;letter-spacing:.07em;text-transform:uppercase;padding-top:2px}
.sb-mod-row .v{min-width:0;color:var(--color-text-primary);font-family:var(--font-mono);font-size:12px;text-align:right;overflow-wrap:anywhere}
.sb-mod-img{display:block;width:100%;max-height:min(52vh,420px);object-fit:contain;border-radius:12px;background:#05070c}
.sb-mod-hero{display:flex;align-items:center;gap:14px;padding:14px;margin-bottom:12px;border:1px solid var(--color-border);border-radius:12px;background:var(--color-surface-subtle)}
.sb-mod-hero img{width:46px;height:46px;border-radius:10px;object-fit:cover;background:var(--color-surface)}
.sb-mod-hero .t{color:var(--color-text-primary);font-size:15px;font-weight:700}
.sb-mod-hero .s{color:var(--color-text-secondary);font-size:12px}
.sb-mod-note{margin-top:12px;padding:10px 12px;border:1px dashed var(--color-border-hover);border-radius:10px;color:var(--color-text-muted);font-size:11.5px;line-height:1.55}
.sb-mod-err{display:flex;align-items:flex-start;gap:10px;padding:12px;border:1px solid var(--color-danger-border);border-radius:10px;background:var(--color-danger-bg);color:var(--color-danger);font-size:12.5px;line-height:1.5}
.sb-mod-terminal{height:260px;overflow:auto;padding:12px;border:1px solid var(--color-border);border-radius:10px;background:#03050a;color:#8ea5c2;font-family:var(--font-mono);font-size:11.5px;line-height:1.7;white-space:pre-wrap;overflow-wrap:anywhere}
.sb-mod-terminal .ok{color:#5cea9f}.sb-mod-terminal .bad{color:#ff8b9b}.sb-mod-terminal .warn{color:#ffd58e}
.sb-mod-cam{position:relative}
.sb-mod-cam video{display:block;width:100%;max-height:52vh;border-radius:12px;background:#000;object-fit:cover}
.sb-mod-cam-bar{display:flex;gap:8px;justify-content:center;margin-top:12px}
.sb-mod-meter{display:flex;align-items:flex-end;gap:3px;height:64px;padding:10px;border:1px solid var(--color-border);border-radius:10px;background:var(--color-bg)}
.sb-mod-meter span{flex:1;min-width:2px;border-radius:99px;background:linear-gradient(180deg,var(--color-brand),var(--color-cyan));transition:height .06s linear}
.sb-mod-mic-dot{display:inline-block;width:9px;height:9px;margin-right:7px;border-radius:50%;background:var(--color-red);animation:sbModPulse 1s ease-in-out infinite}
@keyframes sbModPulse{50%{opacity:.25}}
.sb-mod-list{display:flex;flex-direction:column;gap:6px;max-height:46vh;overflow:auto}
.sb-mod-list a,.sb-mod-list .li{display:flex;align-items:flex-start;gap:10px;padding:9px 11px;border:1px solid var(--color-border);border-radius:10px;background:var(--color-surface);color:var(--color-text-primary);font-size:12.5px;text-decoration:none;line-height:1.4}
.sb-mod-list a:hover{background:var(--color-surface-hover);border-color:var(--color-border-hover)}
.sb-mod-list .n{flex:0 0 auto;color:var(--color-text-muted);font-family:var(--font-mono);font-size:11px;padding-top:1px}
.sb-mod-list .m{min-width:0;flex:1}.sb-mod-list .m small{display:block;margin-top:2px;color:var(--color-text-muted);font-size:10.5px}
.sb-mod-pbar{height:8px;overflow:hidden;border-radius:99px;background:var(--color-surface-hover);margin-top:10px}
.sb-mod-pbar i{display:block;height:100%;width:0;border-radius:99px;background:linear-gradient(90deg,var(--color-brand),var(--color-purple));transition:width .25s ease}`;
    document.head.appendChild(s);
  })();

  const rowsHtml = rows =>
    `<div class="sb-mod-rows">${rows
      .filter(Boolean)
      .map(
        ([k, v]) =>
          `<div class="sb-mod-row"><span class="k">${esc(k)}</span><span class="v">${v == null || v === '' ? '—' : v}</span></div>`,
      )
      .join('')}</div>`;

  function dialog(title, icon, bodyHtml, opts) {
    opts = opts || {};
    return window.showDialog({
      title,
      icon,
      subtitle: opts.subtitle,
      bodyHtml,
      buttons: opts.buttons || [{ label: 'Close', class: 'secondary', action: 'close' }],
    });
  }

  function loadingDialog(title, icon, text) {
    const d = dialog(
      title,
      icon,
      `<div class="sb-mod-loading"><span class="sb-mod-spinner"></span><span>${esc(text || 'Loading…')}</span></div>`,
    );
    return {
      d,
      set(html, mount) {
        const body = d.card.querySelector('.modal-body');
        if (body) body.innerHTML = html;
        if (mount) {
          try {
            mount(body);
          } catch (e) {
            console.warn('[module] mount', e);
          }
        }
      },
      fail(msg) {
        this.set(
          `<div class="sb-mod-err"><span>⚠</span><span>${esc(msg || 'Request failed.')}</span></div>`,
        );
      },
    };
  }

  async function getJSON(url, ms) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms || 12000);
    try {
      const res = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  function copyText(text, label) {
    if (!navigator.clipboard) return toast('Clipboard unavailable', '', 'warn');
    navigator.clipboard.writeText(String(text)).then(
      () => toast('Copied', label || 'Copied to clipboard', 'success', 1600),
      e => toast('Copy failed', e.message, 'error'),
    );
  }

  async function ask(opts) {
    if (!window.sbPrompt) return '';
    const v = await window.sbPrompt(opts);
    return v == null ? '' : String(v).trim();
  }

  function num(n) {
    return Number(n).toLocaleString('en-US');
  }

  function terminal(title, icon, lines, interval) {
    const body = '<div class="sb-mod-terminal" data-term></div>';
    const d = dialog(title, icon, body, {
      buttons: [
        {
          label: 'Stop',
          class: 'secondary',
          action: () => {
            clearInterval(d._iv);
            d.close();
          },
        },
        {
          label: 'Close',
          class: 'primary',
          action: () => {
            clearInterval(d._iv);
            d.close();
          },
        },
      ],
    });
    const out = d.card.querySelector('[data-term]');
    let i = 0;
    d._iv = setInterval(() => {
      if (i >= lines.length) {
        clearInterval(d._iv);
        return;
      }
      const line = lines[i++];
      out.insertAdjacentHTML('beforeend', line + '<br>');
      out.scrollTop = out.scrollHeight;
    }, interval || 220);
    return d;
  }

  /* ------------------------------------------------------------------ *
   *  runModule / executeModuleLocally
   * ------------------------------------------------------------------ */
  function isFrozen() {
    try {
      if (sessionStorage.getItem('sb26_frozen') === '1') return true;
    } catch (e) {}
    try {
      const map = JSON.parse(localStorage.getItem('sb26_frozen_users') || '{}');
      if (map[me().username]) return true;
    } catch (e) {}
    return false;
  }

  function isLocalOnly(mod) {
    return mod.fetchable === true || mod.cat === 'Network' || mod.cat === 'Live Data';
  }

  function runModule(id) {
    if (isFrozen())
      return toast('Access frozen', 'A moderator froze your module access', 'error', 3200);
    const mod = findMod(id);
    if (!mod) {
      toast('Unknown module', String(id), 'warn');
      return;
    }
    window.trackRecentModule?.(id);

    const s = state();
    const hooked =
      s.hooked && s.hooked.username && s.hooked.username !== me().username ? s.hooked : null;
    const remote = hooked && !isLocalOnly(mod);
    const hasConfig = !!window.ModuleConfig?.has?.(id);

    const launch = config => {
      config = config || {};
      if (remote) {
        window.dispatchModuleWithConfig?.(id, config);
        return;
      }
      executeModuleLocally(id, config);
    };

    if (hasConfig) {
      const target = remote
        ? hooked
        : { username: 'self', display: 'You', avatar: me().avatar, color: me().color };
      window.showModuleConfig(mod, target, launch);
    } else {
      launch({});
    }
  }

  function executeModuleLocally(id, config, opts) {
    config = config || {};
    // A direct (local) run must not inherit a stale remote context, or its data
    // would be mis-attributed to the moderator hook logs.
    if (!opts || !opts.remote) window.__sb_remote_ctx = null;
    const mod = findMod(id);
    if (!mod) {
      toast('Unknown module', String(id), 'warn');
      return;
    }
    const s = state();
    s.modulesRun = (s.modulesRun || 0) + 1;
    ['statMods', 'statModsM'].forEach(elId => {
      const el = document.getElementById(elId);
      if (el) el.textContent = String(s.modulesRun);
    });
    log(`<span style="color:var(--color-brand)">RUN</span> ${esc(mod.name)}`);

    try {
      if (window.RealAPIs?.has?.(id)) {
        window.RealAPIs.run(id);
        return;
      }
      if (window.PrankEngine?.has?.(id)) {
        window.PrankEngine.run(id, config);
        return;
      }
      const handler = builtins[id];
      if (handler) {
        handler(config, mod);
        return;
      }
      dialog(
        mod.name,
        mod.ico || '🧩',
        `<div class="sb-mod-note">This module is registered but has no implementation in this build.</div>`,
      );
    } catch (e) {
      console.warn('[module]', id, e);
      log(`<span style="color:var(--color-danger)">✕ ${esc(mod.name)}: ${esc(e.message)}</span>`);
      toast('Module error', e.message || String(e), 'error', 4000);
    }
  }

  window.runModule = runModule;
  window.executeModuleLocally = executeModuleLocally;
  window.isModuleLocalOnly = isLocalOnly;

  /* ------------------------------------------------------------------ *
   *  Network utilities
   * ------------------------------------------------------------------ */
  async function ipLookup(cfg, mod) {
    const d = loadingDialog(mod.name, mod.ico || '🌐', 'Looking up your IP…');
    let info = null;
    try {
      const j = await getJSON('https://ipwho.is/');
      if (j && j.success !== false) info = j;
    } catch (e) {
      /* fall through */
    }
    if (!info) {
      try {
        info = await getJSON('https://ipapi.co/json/');
      } catch (e) {
        /* fall through */
      }
    }
    if (!info || (!info.ip && !info.query)) {
      try {
        const j = await getJSON('https://api.ipify.org?format=json');
        if (j.ip) info = { ip: j.ip };
      } catch (e) {
        d.fail('Could not reach any IP service. Check your connection and try again.');
        return;
      }
    }
    const ip = info.ip || info.query || '—';
    const city = [info.city, info.region, info.country].filter(Boolean).join(', ');
    d.set(
      rowsHtml([
        ['IP', esc(ip)],
        city ? ['Location', esc(city)] : null,
        info.country_code
          ? ['Country', `${esc(info.flag?.emoji || '')} ${esc(info.country_code)}`]
          : null,
        info.connection?.isp || info.org ? ['ISP', esc(info.connection?.isp || info.org)] : null,
        info.timezone?.id
          ? ['Timezone', esc(info.timezone.id)]
          : info.timezone
            ? ['Timezone', esc(info.timezone)]
            : null,
        info.latitude != null
          ? ['Coordinates', `${esc(info.latitude)}, ${esc(info.longitude)}`]
          : null,
      ]),
      body => {
        const b = document.createElement('div');
        b.className = 'sb-mod-cam-bar';
        b.innerHTML = `<button type="button" class="btn btn-secondary btn-sm">⧉ Copy IP</button>`;
        b.firstChild.onclick = () => copyText(ip, ip);
        body.appendChild(b);
      },
    );
    if (mod.id === 'data-ipinfo') {
      const note = document.createElement('div');
      note.className = 'sb-mod-note';
      note.textContent = 'Live lookup via ipwho.is / ipapi.co. Nothing is stored.';
      d.d.card.querySelector('.modal-body').appendChild(note);
    }
  }

  async function randomDog() {
    const d = loadingDialog('Random Dog', '🐶', 'Fetching a good boy…');
    try {
      const j = await getJSON('https://dog.ceo/api/breeds/image/random');
      if (!j.message) throw new Error('No image returned');
      const breed = (j.message.match(/breeds\/([^/]+)/) || [])[1];
      d.set(`<img class="sb-mod-img" src="${esc(j.message)}" alt="Random dog" referrerpolicy="no-referrer">
        ${breed ? `<div class="sb-mod-note">Breed: <strong>${esc(breed.replace(/-/g, ' '))}</strong></div>` : ''}`);
    } catch (e) {
      d.fail('Dog service unavailable: ' + e.message);
    }
  }

  async function catFact() {
    const d = loadingDialog('Cat Fact', '🐱', 'Consulting the cats…');
    try {
      const j = await getJSON('https://catfact.ninja/fact');
      d.set(`<div class="sb-mod-hero"><div><div class="t">Did you know?</div>
        <div class="s" style="margin-top:6px;line-height:1.6;color:var(--color-text-primary)">${esc(j.fact)}</div></div></div>`);
    } catch (e) {
      d.fail('Cat fact service unavailable: ' + e.message);
    }
  }

  async function issLocation() {
    const d = loadingDialog('ISS Location', '🛰️', 'Contacting the space station…');
    try {
      const j = await getJSON('https://api.wheretheiss.at/v1/satellites/25544');
      const lat = Number(j.latitude),
        lng = Number(j.longitude);
      d.set(
        rowsHtml([
          ['Latitude', lat.toFixed(5) + '°'],
          ['Longitude', lng.toFixed(5) + '°'],
          ['Altitude', num(Math.round(j.altitude)) + ' km'],
          ['Velocity', num(Math.round(j.velocity)) + ' km/h'],
          ['Visibility', j.visibility === 'daylight' ? 'Daylight ☀️' : 'Eclipsed 🌙'],
          [
            'Map',
            `<a href="https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=3/${lat}/${lng}" target="_blank" rel="noopener noreferrer" style="color:var(--color-brand)">Open map ↗</a>`,
          ],
        ]),
      );
    } catch (e) {
      d.fail('ISS tracker unavailable: ' + e.message);
    }
  }

  async function cryptoPrice() {
    const d = loadingDialog('Crypto Price', '₿', 'Fetching live prices…');
    let rows;
    try {
      const j = await getJSON(
        'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum&vs_currencies=usd&include_24hr_change=true',
      );
      const fmt = c => {
        const ch = c.usd_24h_change;
        const cls = ch >= 0 ? 'ok' : 'bad';
        const arrow = ch >= 0 ? '▲' : '▼';
        return `$${num(c.usd.toFixed(2))} <span class="${cls}" style="color:${ch >= 0 ? 'var(--color-green)' : 'var(--color-danger)'}">${arrow} ${Math.abs(ch).toFixed(2)}%</span>`;
      };
      rows = [
        ['Bitcoin (BTC)', fmt(j.bitcoin)],
        ['Ethereum (ETH)', fmt(j.ethereum)],
      ];
    } catch (e) {
      try {
        const [btc, eth] = await Promise.all([
          getJSON('https://api.coinbase.com/v2/prices/BTC-USD/spot'),
          getJSON('https://api.coinbase.com/v2/prices/ETH-USD/spot'),
        ]);
        const p = x => '$' + num(Number(x.data.amount).toFixed(2));
        rows = [
          ['Bitcoin (BTC)', p(btc)],
          ['Ethereum (ETH)', p(eth)],
        ];
      } catch (e2) {
        return d.fail('Crypto services unavailable: ' + e.message);
      }
    }
    d.set(
      rowsHtml(rows) +
        `<div class="sb-mod-note">Spot prices, USD. Source refreshes on every run.</div>`,
    );
  }

  async function geolocate() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error('Geolocation not supported'));
      navigator.geolocation.getCurrentPosition(
        p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
        e => reject(new Error(e.message || 'Location denied')),
        { timeout: 8000, maximumAge: 600000 },
      );
    });
  }

  const WMO = {
    0: 'Clear sky',
    1: 'Mainly clear',
    2: 'Partly cloudy',
    3: 'Overcast',
    45: 'Fog',
    48: 'Depositing rime fog',
    51: 'Light drizzle',
    53: 'Drizzle',
    55: 'Dense drizzle',
    61: 'Light rain',
    63: 'Rain',
    65: 'Heavy rain',
    66: 'Freezing rain',
    67: 'Freezing rain',
    71: 'Light snow',
    73: 'Snow',
    75: 'Heavy snow',
    77: 'Snow grains',
    80: 'Rain showers',
    81: 'Rain showers',
    82: 'Violent showers',
    85: 'Snow showers',
    86: 'Snow showers',
    95: 'Thunderstorm',
    96: 'Thunderstorm + hail',
    99: 'Thunderstorm + hail',
  };

  async function weather(cfg) {
    const d = loadingDialog('Weather', '🌤', 'Finding the forecast…');
    let place = String(cfg.city || '').trim();
    let lat, lng, label;
    try {
      if (!place) {
        try {
          const pos = await geolocate();
          lat = pos.lat;
          lng = pos.lng;
          label = 'Your location';
        } catch (e) {
          /* fall back to prompt below */
        }
      }
      if (lat == null) {
        if (!place)
          place = await ask({
            title: 'Weather',
            label: 'City name',
            placeholder: 'London',
            confirmText: 'Get weather',
          });
        if (!place) {
          d.d.close();
          toast('Weather cancelled', '', 'warn', 1600);
          return;
        }
        const g = await getJSON(
          'https://geocoding-api.open-meteo.com/v1/search?count=1&language=en&format=json&name=' +
            encodeURIComponent(place),
        );
        const hit = g.results && g.results[0];
        if (!hit) return d.fail(`Could not find "${place}".`);
        lat = hit.latitude;
        lng = hit.longitude;
        label = [hit.name, hit.admin1, hit.country].filter(Boolean).join(', ');
      }
      const w = await getJSON(
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,wind_speed_10m&timezone=auto`,
      );
      const c = w.current || {};
      d.set(
        rowsHtml([
          ['Place', esc(label)],
          ['Condition', esc(WMO[c.weather_code] || 'Code ' + c.weather_code)],
          ['Temperature', `${c.temperature_2m}°C`],
          ['Feels like', `${c.apparent_temperature}°C`],
          ['Humidity', `${c.relative_humidity_2m}%`],
          ['Wind', `${c.wind_speed_10m} km/h`],
          ['Local time', esc(w.current?.time || '')],
        ]) + `<div class="sb-mod-note">Live data from Open-Meteo. No API key required.</div>`,
      );
    } catch (e) {
      d.fail('Weather unavailable: ' + e.message);
    }
  }

  async function qrCode(cfg) {
    let data = String(cfg.data || '').trim();
    if (!data)
      data = await ask({
        title: 'QR Generator',
        label: 'Text or URL',
        placeholder: 'https://got-beef.vercel.app',
        confirmText: 'Generate',
      });
    if (!data) return toast('QR cancelled', '', 'warn', 1600);
    const src =
      'https://api.qrserver.com/v1/create-qr-code/?size=260x260&margin=12&data=' +
      encodeURIComponent(data);
    const d = dialog(
      'QR Generator',
      '📱',
      `<img class="sb-mod-img" style="width:260px;max-width:100%;margin:0 auto;background:#fff;padding:8px" src="${esc(src)}" alt="QR code">
      <div class="sb-mod-note" style="text-align:center;overflow-wrap:anywhere">${esc(data)}</div>`,
    );
    return d;
  }

  async function joke() {
    const d = loadingDialog('Random Joke', '😂', 'Finding a joke…');
    try {
      let setup, punch;
      try {
        const j = await getJSON(
          'https://v2.jokeapi.dev/joke/Any?blacklistFlags=nsfw,religious,political,racist,sexist,explicit&type=twopart',
        );
        setup = j.setup;
        punch = j.delivery;
      } catch (e) {
        const j = await getJSON('https://official-joke-api.appspot.com/random_joke');
        setup = j.setup;
        punch = j.punchline;
      }
      d.set(`<div class="sb-mod-hero" style="display:block">
        <div style="color:var(--color-text-primary);font-size:14px;line-height:1.6">${esc(setup || '')}</div>
        <div style="margin-top:10px;color:var(--color-amber);font-weight:700;font-size:13.5px">${esc(punch || '')}</div></div>`);
    } catch (e) {
      d.fail('Joke service unavailable: ' + e.message);
    }
  }

  /* ------------------------------------------------------------------ *
   *  System / hardware
   * ------------------------------------------------------------------ */
  function pushNotify(cfg) {
    const title = cfg.title || 'SafeBeef';
    const body = cfg.body || 'Test notification';
    if (typeof Notification === 'undefined')
      return toast('Unsupported', 'Notifications are not available', 'warn');
    if (window.pushNotification) {
      window.pushNotification(title, body);
      return;
    }
    const send = () => {
      try {
        new Notification(title, { body });
        toast('Notification sent', title, 'success');
      } catch (e) {
        toast('Notification failed', e.message, 'error');
      }
    };
    if (Notification.permission === 'granted') return send();
    Notification.requestPermission().then(p =>
      p === 'granted' ? send() : toast('Denied', 'Notifications blocked', 'warn'),
    );
  }

  function toastTest(cfg) {
    const type = cfg.type || 'success';
    toast(cfg.title || 'SafeBeef', cfg.message || 'This is a test toast', type, 4200);
  }

  async function fullscreen() {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        toast('Windowed', 'Fullscreen off', 'info', 1400);
      } else {
        await document.documentElement.requestFullscreen();
        toast('Fullscreen', 'Press Esc to exit', 'info', 1600);
      }
    } catch (e) {
      toast('Fullscreen blocked', e.message, 'error');
    }
  }

  async function webShare(cfg) {
    if (!navigator.share) return toast('Unsupported', 'Web Share API is not available', 'warn');
    try {
      await navigator.share({ title: cfg.title || 'SafeBeef', url: cfg.url || location.href });
    } catch (e) {
      if (e.name !== 'AbortError') toast('Share failed', e.message, 'error');
    }
  }

  function speak(text) {
    if (!('speechSynthesis' in window))
      return toast('Unsupported', 'Text-to-speech is not available', 'warn');
    const utter = new SpeechSynthesisUtterance(String(text || 'SafeBeef').slice(0, 600));
    utter.rate = 1;
    utter.pitch = 1;
    utter.volume = 1;
    try {
      speechSynthesis.cancel();
      speechSynthesis.speak(utter);
    } catch (e) {
      return toast('Speech failed', e.message, 'error');
    }
    toast('Speaking', String(text || 'SafeBeef').slice(0, 70), 'info', 2200);
  }

  async function tts(cfg) {
    let text = String(cfg.text || '').trim();
    if (!text)
      text = await ask({
        title: 'Text-to-Speech',
        label: 'Text to speak',
        placeholder: 'Hello world',
        confirmText: 'Speak',
      });
    if (!text) return;
    speak(text);
  }

  async function clipRead() {
    if (!navigator.clipboard?.readText)
      return toast('Unsupported', 'Clipboard read is not available', 'warn');
    try {
      const text = await navigator.clipboard.readText();
      dialog(
        'Clipboard',
        '📋',
        `<div class="sb-mod-terminal" style="height:auto;min-height:80px;max-height:40vh">${esc(text || '(clipboard is empty)')}</div>`,
      );
    } catch (e) {
      toast('Clipboard denied', e.message || 'Allow clipboard access', 'error');
    }
  }

  async function clipWrite(cfg) {
    let text = String(cfg.text || '').trim();
    if (!text)
      text = await ask({
        title: 'Clipboard Write',
        label: 'Text to copy',
        placeholder: 'SafeBeef',
        confirmText: 'Copy',
      });
    if (!text) return;
    if (!navigator.clipboard) return toast('Unsupported', 'Clipboard API is not available', 'warn');
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied', text.slice(0, 90), 'success', 2200);
    } catch (e) {
      toast('Clipboard denied', e.message, 'error');
    }
  }

  async function battery() {
    if (!navigator.getBattery)
      return toast('Unsupported', 'Battery Status API is not available', 'warn');
    try {
      const b = await navigator.getBattery();
      const rows = [
        ['Level', Math.round(b.level * 100) + '%'],
        ['Charging', b.charging ? 'Yes ⚡' : 'No'],
      ];
      if (isFinite(b.chargingTime))
        rows.push(['Time to full', Math.round(b.chargingTime / 60) + ' min']);
      if (isFinite(b.dischargingTime))
        rows.push(['Time remaining', Math.round(b.dischargingTime / 60) + ' min']);
      dialog('Battery', '🔋', rowsHtml(rows));
    } catch (e) {
      toast('Battery unavailable', e.message, 'error');
    }
  }

  function vibrate() {
    if (!navigator.vibrate)
      return toast('Unsupported', 'Vibration is not available on this device', 'warn');
    navigator.vibrate([200, 100, 200, 100, 400]);
    toast('Vibrating', 'Check your device', 'info', 1600);
  }

  async function eyeDropper() {
    if (!('EyeDropper' in window))
      return toast('Unsupported', 'EyeDropper API is not available', 'warn');
    try {
      const r = await new EyeDropper().open();
      dialog(
        'Color Picked',
        '🎨',
        `<div style="text-align:center;padding:8px">
        <div style="width:120px;height:120px;margin:0 auto 14px;border-radius:16px;background:${esc(r.sRGBHex)};box-shadow:0 8px 32px rgba(0,0,0,.45)"></div>
        <div style="font-family:var(--font-mono);font-size:20px;font-weight:800">${esc(r.sRGBHex)}</div></div>`,
        {
          buttons: [
            { label: 'Copy hex', class: 'secondary', action: () => copyText(r.sRGBHex, r.sRGBHex) },
            { label: 'Close', class: 'primary', action: 'close' },
          ],
        },
      );
    } catch (e) {
      /* user cancelled */
    }
  }

  async function geo() {
    if (!navigator.geolocation) return toast('Unsupported', 'Geolocation is not available', 'warn');
    toast('Locating…', '', 'info', 1400);
    navigator.geolocation.getCurrentPosition(
      p => {
        const { latitude, longitude, accuracy } = p.coords;
        window.sbReportCapture?.('geo', { latitude, longitude, accuracy });
        dialog(
          'Location',
          '📍',
          rowsHtml([
            ['Latitude', latitude.toFixed(6)],
            ['Longitude', longitude.toFixed(6)],
            ['Accuracy', '±' + Math.round(accuracy) + ' m'],
            [
              'Map',
              `<a href="https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=15/${latitude}/${longitude}" target="_blank" rel="noopener noreferrer" style="color:var(--color-brand)">Open map ↗</a>`,
            ],
          ]),
        );
      },
      e => toast('Location failed', e.message || 'Permission denied', 'error', 4000),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 },
    );
  }

  async function bluetooth() {
    if (!navigator.bluetooth) return toast('Unsupported', 'Web Bluetooth is not available', 'warn');
    try {
      const device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true });
      dialog(
        'Bluetooth',
        '🔵',
        rowsHtml([
          ['Name', esc(device.name || '(unnamed)')],
          ['ID', esc(device.id)],
        ]),
      );
    } catch (e) {
      if (e.name !== 'NotFoundError') toast('Bluetooth failed', e.message, 'error');
    }
  }

  /* ------------------------------------------------------------------ *
   *  Media
   * ------------------------------------------------------------------ */
  async function openCameraCapture(mode) {
    if (!navigator.mediaDevices?.getUserMedia)
      return toast('Camera unavailable', 'This browser does not support camera capture', 'error');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: state().cameraFacing || 'user' },
        audio: false,
      });
    } catch (e) {
      return toast(
        'Camera permission needed',
        e.message || 'Allow camera access and try again',
        'error',
      );
    }
    const stop = () => {
      try {
        stream.getTracks().forEach(t => t.stop());
      } catch (e) {}
    };
    const d = dialog(
      mode === 'video' ? 'Camera' : 'Take Photo',
      '📷',
      `
      <div class="sb-mod-cam">
        <video data-cam autoplay playsinline muted></video>
        <canvas data-canvas style="display:none"></canvas>
        <div class="sb-mod-cam-bar">
          <button type="button" class="btn btn-primary btn-sm" data-shot>📸 Capture</button>
          <button type="button" class="btn btn-secondary btn-sm" data-stop>■ Stop</button>
        </div>
      </div>`,
      {
        buttons: [
          {
            label: 'Close',
            class: 'secondary',
            action: () => {
              stop();
              d.close();
            },
          },
        ],
      },
    );
    const video = d.card.querySelector('[data-cam]');
    const canvas = d.card.querySelector('[data-canvas]');
    video.srcObject = stream;
    video.play().catch(() => {});
    d.card.querySelector('[data-stop]').onclick = () => {
      stop();
      d.close();
    };
    d.card.querySelector('[data-shot]').onclick = () => {
      if (!video.videoWidth) return toast('Not ready', 'Camera is still starting', 'warn');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL('image/jpeg', 0.85);
      stop();
      const photo = dialog(
        'Photo Captured',
        '📸',
        `<img class="sb-mod-img" src="${url}" alt="Captured photo">`,
        {
          buttons: [
            {
              label: 'Download',
              class: 'secondary',
              action: () => {
                const a = document.createElement('a');
                a.href = url;
                a.download = 'safebeef-photo.jpg';
                a.click();
              },
            },
            { label: 'Close', class: 'primary', action: 'close' },
          ],
        },
      );
      d.close();
      return photo;
    };
  }

  async function micMeter() {
    if (!navigator.mediaDevices?.getUserMedia)
      return toast(
        'Microphone unavailable',
        'This browser does not support microphone capture',
        'error',
      );
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      return toast(
        'Microphone permission needed',
        e.message || 'Allow microphone access and try again',
        'error',
      );
    }
    let ctx, analyser, raf;
    const stop = () => {
      if (raf) cancelAnimationFrame(raf);
      try {
        stream.getTracks().forEach(t => t.stop());
      } catch (e) {}
      try {
        ctx?.close();
      } catch (e) {}
    };
    const d = dialog(
      'Mic Meter',
      '🎙️',
      `
      <div style="margin-bottom:10px;color:var(--color-text-secondary);font-size:12.5px"><span class="sb-mod-mic-dot"></span>Listening live — speak or make noise</div>
      <div class="sb-mod-meter" data-meter>${Array.from({ length: 24 }, () => '<span style="height:4px"></span>').join('')}</div>`,
      {
        buttons: [
          {
            label: 'Stop',
            class: 'primary',
            action: () => {
              stop();
              d.close();
            },
          },
        ],
      },
    );
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      const src = ctx.createMediaStreamSource(stream);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const bars = d.card.querySelectorAll('[data-meter] span');
      const tick = () => {
        analyser.getByteFrequencyData(data);
        bars.forEach((bar, i) => {
          const v = data[i] || 0;
          bar.style.height = Math.max(4, (v / 255) * 56) + 'px';
          bar.style.opacity = String(0.35 + (v / 255) * 0.65);
        });
        raf = requestAnimationFrame(tick);
      };
      tick();
    } catch (e) {
      stop();
      toast('Audio failed', e.message, 'error');
      d.close();
    }
  }

  async function voiceRecord() {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder)
      return toast(
        'Recording unavailable',
        'This browser does not support audio recording',
        'error',
      );
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      return toast(
        'Microphone permission needed',
        e.message || 'Allow microphone access and try again',
        'error',
      );
    }
    const chunks = [];
    let rec,
      timer = null,
      started = 0;
    const stopTracks = () => {
      try {
        stream.getTracks().forEach(t => t.stop());
      } catch (e) {}
      if (timer) clearInterval(timer);
    };
    const d = dialog(
      'Voice Record',
      '⏺️',
      `
      <div style="text-align:center;padding:6px 0 2px">
        <div style="font-family:var(--font-mono);font-size:30px;font-weight:800;color:var(--color-text-primary)" data-timer>0:00</div>
        <div style="margin-top:4px;color:var(--color-text-muted);font-size:11.5px"><span class="sb-mod-mic-dot"></span>Recording</div>
        <div class="sb-mod-cam-bar"><button type="button" class="btn btn-danger btn-sm" data-stop>■ Stop &amp; save</button></div>
      </div>`,
      {
        buttons: [
          {
            label: 'Cancel',
            class: 'secondary',
            action: () => {
              try {
                rec?.state === 'recording' && rec.stop();
              } catch (e) {}
              stopTracks();
              d.close();
            },
          },
        ],
      },
    );
    try {
      rec = new MediaRecorder(stream);
      rec.ondataavailable = e => {
        if (e.data.size) chunks.push(e.data);
      };
      rec.onstop = () => {
        stopTracks();
        const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
        const url = URL.createObjectURL(blob);
        d.close();
        dialog(
          'Recording',
          '🎧',
          `<audio controls src="${url}" style="width:100%"></audio>
          <div class="sb-mod-note">${(blob.size / 1024).toFixed(1)} KB · ${new Date().toLocaleTimeString()}</div>`,
          {
            buttons: [
              {
                label: 'Download',
                class: 'secondary',
                action: () => {
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = 'safebeef-recording.webm';
                  a.click();
                },
              },
              { label: 'Close', class: 'primary', action: 'close' },
            ],
          },
        );
      };
      rec.start();
      started = Date.now();
      const timerEl = d.card.querySelector('[data-timer]');
      timer = setInterval(() => {
        const s = Math.floor((Date.now() - started) / 1000);
        timerEl.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
      }, 250);
      d.card.querySelector('[data-stop]').onclick = () => {
        try {
          rec.stop();
        } catch (e) {
          stopTracks();
          d.close();
        }
      };
    } catch (e) {
      stopTracks();
      d.close();
      toast('Recording failed', e.message, 'error');
    }
  }

  async function screenCapture() {
    if (!navigator.mediaDevices?.getDisplayMedia)
      return toast('Unsupported', 'Screen capture is not available', 'warn');
    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 8 },
        audio: false,
      });
    } catch (e) {
      if (e.name !== 'NotAllowedError') toast('Screen capture failed', e.message, 'error');
      return;
    }
    const stop = () => {
      try {
        stream.getTracks().forEach(t => t.stop());
      } catch (e) {}
    };
    const d = dialog(
      'Screen Capture',
      '🖵',
      `
      <div class="sb-mod-cam">
        <video data-screen autoplay playsinline muted></video>
        <div class="sb-mod-cam-bar"><button type="button" class="btn btn-primary btn-sm" data-frame>📸 Capture frame</button></div>
      </div>`,
      {
        buttons: [
          {
            label: 'Close',
            class: 'secondary',
            action: () => {
              stop();
              d.close();
            },
          },
        ],
      },
    );
    const video = d.card.querySelector('[data-screen]');
    video.srcObject = stream;
    video.play().catch(() => {});
    stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      stop();
      d.close();
    });
    d.card.querySelector('[data-frame]').onclick = () => {
      if (!video.videoWidth) return;
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext('2d').drawImage(video, 0, 0);
      const url = canvas.toDataURL('image/png');
      stop();
      d.close();
      dialog('Screen Frame', '🖵', `<img class="sb-mod-img" src="${url}" alt="Screen capture">`, {
        buttons: [
          {
            label: 'Download',
            class: 'secondary',
            action: () => {
              const a = document.createElement('a');
              a.href = url;
              a.download = 'safebeef-screen.png';
              a.click();
            },
          },
          { label: 'Close', class: 'primary', action: 'close' },
        ],
      });
    };
  }

  async function speakPrompt(cfg) {
    let text = String(cfg.text || '').trim();
    if (!text)
      text = await ask({
        title: 'Speak Text',
        label: 'Text to speak',
        placeholder: 'Hello from SafeBeef',
        confirmText: 'Speak',
      });
    if (!text) return;
    speak(text);
  }

  /* ------------------------------------------------------------------ *
   *  Security
   * ------------------------------------------------------------------ */
  function fingerprint() {
    const fp = window.SB_DEVICE_FP || window.getDeviceFingerprint?.() || '';
    const nav = navigator;
    const rows = [
      [
        'Fingerprint',
        fp ? `<span style="color:var(--color-brand)">${esc(fp)}</span>` : 'unavailable',
      ],
      ['Short ID', esc(window.getDeviceFingerprintShort?.() || '—')],
      ['Platform', esc(nav.platform || '—')],
      ['Cores', esc(String(nav.hardwareConcurrency || '—'))],
      ['Memory', nav.deviceMemory ? esc(nav.deviceMemory + ' GB') : '—'],
      ['Screen', `${screen.width}×${screen.height} @${window.devicePixelRatio || 1}x`],
      ['Timezone', esc(Intl.DateTimeFormat().resolvedOptions().timeZone || '—')],
      ['Language', esc(nav.language || '—')],
      ['Touch points', esc(String(nav.maxTouchPoints || 0))],
      ['User agent', `<span style="font-size:10.5px">${esc(nav.userAgent)}</span>`],
    ];
    dialog(
      'Device Fingerprint',
      '👆',
      rowsHtml(rows) +
        `<div class="sb-mod-note">Deterministic hash of stable device traits. Survives reloads, private tabs and storage clears.</div>`,
      {
        buttons: fp
          ? [
              {
                label: 'Copy hash',
                class: 'secondary',
                action: () => copyText(fp, 'Fingerprint copied'),
              },
              { label: 'Close', class: 'primary', action: 'close' },
            ]
          : undefined,
      },
    );
  }

  async function sha256(cfg) {
    let text = String(cfg.text || '').trim();
    if (!text)
      text = await ask({
        title: 'SHA-256',
        label: 'Text to hash',
        placeholder: 'SafeBeef',
        confirmText: 'Hash',
      });
    if (!text) return;
    if (!crypto?.subtle)
      return toast('Unsupported', 'Web Crypto is not available (requires HTTPS)', 'warn');
    try {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
      const hex = Array.from(new Uint8Array(buf))
        .map(b => b.toString(16).padStart(2, '0'))
        .join('');
      dialog(
        'SHA-256',
        '🔐',
        `<div class="sb-mod-rows"><div class="sb-mod-row"><span class="k">Input</span><span class="v">${esc(text.slice(0, 200))}</span></div>
        <div class="sb-mod-row"><span class="k">Digest</span><span class="v" style="color:var(--color-brand);font-size:11px">${hex}</span></div></div>`,
        {
          buttons: [
            { label: 'Copy hash', class: 'secondary', action: () => copyText(hex, 'Hash copied') },
            { label: 'Close', class: 'primary', action: 'close' },
          ],
        },
      );
    } catch (e) {
      toast('Hashing failed', e.message, 'error');
    }
  }

  async function webrtcLeak() {
    const d = loadingDialog('WebRTC Leak', '📡', 'Gathering ICE candidates…');
    if (typeof RTCPeerConnection === 'undefined')
      return d.fail('WebRTC is not available in this browser.');
    const found = [];
    let pc;
    try {
      pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
      pc.createDataChannel('sb-probe');
      pc.onicecandidate = e => {
        if (!e.candidate || !e.candidate.candidate) return;
        const c = e.candidate;
        const m = c.candidate.match(
          /([0-9]{1,3}(?:\.[0-9]{1,3}){3}|[a-f0-9]{1,4}(?::[a-f0-9]{1,4}){3,})/i,
        );
        if (!m) return;
        const kind = c.type || (/ typ (\w+)/.exec(c.candidate) || [])[1] || 'candidate';
        const label =
          kind === 'srflx'
            ? 'Public (STUN)'
            : kind === 'host'
              ? 'Local interface'
              : kind === 'relay'
                ? 'Relay (TURN)'
                : kind;
        const entry = label + ' · ' + m[1];
        if (!found.includes(entry)) found.push(entry);
      };
      await pc.setLocalDescription(await pc.createOffer());
      await new Promise(r => setTimeout(r, 2600));
    } catch (e) {
      /* keep whatever was gathered */
    } finally {
      try {
        pc?.close();
      } catch (e) {}
    }

    if (!found.length)
      return d.fail('No ICE candidates gathered. WebRTC may be blocked by the network.');
    d.set(
      rowsHtml(found.map((v, i) => ['Candidate ' + (i + 1), esc(v)])) +
        `<div class="sb-mod-note">Candidates are gathered through a public STUN server. VPNs and mDNS can hide host addresses.</div>`,
    );
  }

  function sqli() {
    terminal(
      'SQL Injection',
      '💉',
      [
        '> Target: https://got-beef.vercel.app/login',
        '> Testing parameter: username',
        "> Payload: ' OR '1'='1",
        '> Response: 401 Unauthorized',
        "> Payload: ' OR 1=1 -- -",
        '> Response: 200 OK <span class="warn">(simulated)</span>',
        '> Enumerating tables: users, sessions, bans, mutes, hook_logs',
        '> Dumping users table…',
        '> 4 rows returned <span class="ok">(simulated)</span>',
        '<span class="warn">> Simulation complete — no real requests were made.</span>',
      ],
      320,
    );
  }

  function brute() {
    const attempts = 120;
    const d = dialog(
      'Brute Force',
      '🔑',
      `
      <div class="sb-mod-terminal" data-out style="height:220px"></div>
      <div class="sb-mod-pbar"><i data-bar></i></div>`,
      {
        buttons: [
          {
            label: 'Stop',
            class: 'secondary',
            action: () => {
              clearInterval(d._iv);
              d.close();
            },
          },
        ],
      },
    );
    const out = d.card.querySelector('[data-out]');
    const bar = d.card.querySelector('[data-bar]');
    let i = 0;
    d._iv = setInterval(() => {
      i++;
      const pct = Math.round((i / attempts) * 100);
      bar.style.width = pct + '%';
      const line = `> attempt ${String(i).padStart(3, '0')} · password_${Math.random().toString(36).slice(2, 7)} · ${i === attempts ? '<span class="bad">lockout triggered</span>' : '<span class="warn">rejected</span>'}`;
      out.insertAdjacentHTML('beforeend', line + '<br>');
      out.scrollTop = out.scrollHeight;
      if (i >= attempts) {
        clearInterval(d._iv);
        out.insertAdjacentHTML(
          'beforeend',
          '<span class="ok">&gt; simulation complete — 0 real requests sent</span><br>',
        );
        out.scrollTop = out.scrollHeight;
      }
    }, 90);
  }

  function exfil() {
    const files = [
      'Documents/report-q4.docx',
      'Pictures/vacation.jpg',
      'Desktop/notes.txt',
      'AppData/Local/browser/History',
      'Downloads/invoice.pdf',
      '.ssh/id_rsa',
    ];
    const lines = ['> Establishing encrypted channel…', '> Scanning user directories…'];
    files.forEach((f, i) =>
      lines.push(
        `> Uploading [${i + 1}/${files.length}] ${f} · ${(Math.random() * 3 + 0.2).toFixed(1)} MB`,
      ),
    );
    lines.push('> Packaging to /tmp/archive.zip (82 MB)');
    lines.push('<span class="bad">> Transfer complete (simulated)</span>');
    lines.push('<span class="warn">> Simulation only — no files left this device.</span>');
    terminal('Data Exfiltration', '📤', lines, 300);
  }

  function portScan() {
    const ports = [21, 22, 23, 25, 53, 80, 110, 143, 443, 445, 3306, 3389, 5432, 8080, 8443];
    const lines = ['> Resolving target: 127.0.0.1', '> Starting TCP connect scan (simulated)…'];
    ports.forEach(p => {
      const open = [22, 80, 443, 3306, 5432, 8080].includes(p);
      const svc = {
        21: 'ftp',
        22: 'ssh',
        23: 'telnet',
        25: 'smtp',
        53: 'dns',
        80: 'http',
        110: 'pop3',
        143: 'imap',
        443: 'https',
        445: 'smb',
        3306: 'mysql',
        3389: 'rdp',
        5432: 'postgres',
        8080: 'http-alt',
        8443: 'https-alt',
      }[p];
      lines.push(
        open
          ? `> port ${p} (${svc}) <span class="ok">OPEN</span>`
          : `> port ${p} (${svc}) <span class="warn">closed</span>`,
      );
    });
    lines.push('> 6 open ports found (simulated)');
    terminal('Port Scan', '🔍', lines, 200);
  }

  /* ------------------------------------------------------------------ *
   *  Live data
   * ------------------------------------------------------------------ */
  async function randomUser() {
    const d = loadingDialog('Random User', '👤', 'Fetching a profile…');
    try {
      const j = await getJSON('https://randomuser.me/api/');
      const u = j.results && j.results[0];
      if (!u) throw new Error('No profile returned');
      const name = [u.name.title, u.name.first, u.name.last].filter(Boolean).join(' ');
      d.set(
        `<div class="sb-mod-hero"><img src="${esc(u.picture.medium)}" alt=""><div><div class="t">${esc(name)}</div><div class="s">@${esc(u.login.username)}</div></div></div>` +
          rowsHtml([
            ['Email', esc(u.email)],
            ['Phone', esc(u.phone)],
            ['Gender', esc(u.gender)],
            ['Age', esc(String(u.dob.age))],
            ['City', esc(u.location.city)],
            ['Country', esc(u.location.country)],
            ['Registered', esc(new Date(u.registered.date).toLocaleDateString())],
          ]),
      );
    } catch (e) {
      d.fail('User service unavailable: ' + e.message);
    }
  }

  async function quote() {
    const d = loadingDialog('Random Quote', '💬', 'Finding a quote…');
    try {
      const j = await getJSON('https://dummyjson.com/quotes/random');
      d.set(`<div class="sb-mod-hero" style="display:block">
        <div style="font-size:15px;line-height:1.7;color:var(--color-text-primary)">“${esc(j.quote)}”</div>
        <div style="margin-top:10px;color:var(--color-amber);font-weight:700">— ${esc(j.author)}</div></div>`);
    } catch (e) {
      d.fail('Quote service unavailable: ' + e.message);
    }
  }

  async function news() {
    const d = loadingDialog('Hacker News', '📰', 'Fetching top stories…');
    try {
      const ids = await getJSON('https://hacker-news.firebaseio.com/v0/topstories.json');
      const top = (ids || []).slice(0, 10);
      const items = await Promise.all(
        top.map(id =>
          getJSON('https://hacker-news.firebaseio.com/v0/item/' + id + '.json', 9000).catch(
            () => null,
          ),
        ),
      );
      const list = items
        .filter(Boolean)
        .map(
          (it, i) => `
        <a href="${esc(it.url || 'https://news.ycombinator.com/item?id=' + it.id)}" target="_blank" rel="noopener noreferrer">
          <span class="n">${i + 1}</span>
          <span class="m">${esc(it.title)}<small>${num(it.score || 0)} points · ${num(it.descendants || 0)} comments · by ${esc(it.by || '?')}</small></span>
        </a>`,
        )
        .join('');
      d.set(
        `<div class="sb-mod-list">${list || '<div class="sb-mod-note">No stories returned.</div>'}</div>`,
      );
    } catch (e) {
      d.fail('Hacker News unavailable: ' + e.message);
    }
  }

  async function pokemon(cfg) {
    let q = String(cfg.query || '').trim();
    if (!q)
      q = await ask({
        title: 'Pokémon',
        label: 'Name or ID',
        placeholder: 'pikachu',
        confirmText: 'Look up',
      });
    if (!q) return;
    const d = loadingDialog('Pokémon', '⚡', 'Looking up ' + q + '…');
    try {
      const p = await getJSON(
        'https://pokeapi.co/api/v2/pokemon/' + encodeURIComponent(q.toLowerCase()),
      );
      const art =
        p.sprites?.other?.['official-artwork']?.front_default || p.sprites?.front_default || '';
      const types = p.types.map(t => t.type.name).join(', ');
      const abilities = p.abilities.map(a => a.ability.name).join(', ');
      const stats = p.stats
        .map(
          s =>
            `<div class="sb-mod-row"><span class="k">${esc(s.stat.name.replace('-', ' '))}</span><span class="v">${s.base_stat}</span></div>`,
        )
        .join('');
      d.set(`<div class="sb-mod-hero">${art ? `<img src="${esc(art)}" alt="${esc(p.name)}" style="width:72px;height:72px">` : ''}
        <div><div class="t" style="text-transform:capitalize">${esc(p.name)}</div><div class="s">#${String(p.id).padStart(3, '0')} · ${esc(types)}</div></div></div>
        <div class="sb-mod-rows"><div class="sb-mod-row"><span class="k">Height</span><span class="v">${(p.height / 10).toFixed(1)} m</span></div>
        <div class="sb-mod-row"><span class="k">Weight</span><span class="v">${(p.weight / 10).toFixed(1)} kg</span></div>
        <div class="sb-mod-row"><span class="k">Abilities</span><span class="v" style="text-transform:capitalize">${esc(abilities)}</span></div>${stats}</div>`);
    } catch (e) {
      d.fail(`Could not find "${q}". ` + e.message);
    }
  }

  async function github(cfg) {
    let user = String(cfg.username || '').trim();
    if (!user)
      user = await ask({
        title: 'GitHub',
        label: 'Username',
        placeholder: 'octocat',
        confirmText: 'Look up',
      });
    if (!user) return;
    const d = loadingDialog('GitHub', '🐙', 'Fetching @' + user.replace(/^@/, '') + '…');
    try {
      const u = await getJSON(
        'https://api.github.com/users/' + encodeURIComponent(user.replace(/^@/, '')),
      );
      if (u.message === 'Not Found') return d.fail('GitHub user not found.');
      d.set(
        `<div class="sb-mod-hero"><img src="${esc(u.avatar_url)}" alt=""><div><div class="t">${esc(u.name || u.login)}</div><div class="s">@${esc(u.login)}</div></div></div>` +
          rowsHtml([
            u.bio ? ['Bio', esc(u.bio)] : null,
            ['Repos', num(u.public_repos)],
            ['Followers', num(u.followers)],
            ['Following', num(u.following)],
            u.location ? ['Location', esc(u.location)] : null,
            u.company ? ['Company', esc(u.company)] : null,
            ['Joined', esc(new Date(u.created_at).toLocaleDateString())],
            [
              'Profile',
              `<a href="${esc(u.html_url)}" target="_blank" rel="noopener noreferrer" style="color:var(--color-brand)">github.com/${esc(u.login)} ↗</a>`,
            ],
          ]),
      );
    } catch (e) {
      d.fail('GitHub unavailable: ' + e.message);
    }
  }

  async function country(cfg) {
    let q = String(cfg.query || '').trim();
    if (!q)
      q = await ask({
        title: 'Country Info',
        label: 'Country name',
        placeholder: 'Japan',
        confirmText: 'Look up',
      });
    if (!q) return;
    const d = loadingDialog('Country Info', '🏳️', 'Looking up ' + q + '…');
    try {
      const ql = q.toLowerCase();
      const list = await getJSON('https://api.worldbank.org/v2/country?format=json&per_page=400');
      const all = Array.isArray(list) && Array.isArray(list[1]) ? list[1] : [];
      const c = all.find(
        x =>
          (x.name || '').toLowerCase() === ql ||
          (x.id || '').toLowerCase() === ql ||
          (x.iso2Code || '').toLowerCase() === ql ||
          (x.name || '').toLowerCase().includes(ql),
      );
      if (!c) throw new Error('Country not found');
      const iso2 = (c.iso2Code || '').toLowerCase();
      let pop = null,
        popYear = '';
      try {
        const p = await getJSON(
          'https://api.worldbank.org/v2/country/' +
            encodeURIComponent(c.id) +
            '/indicator/SP.POP.TOTL?format=json&per_page=1&date=2025',
        );
        const hit = p?.[1]?.[0];
        if (hit) {
          pop = hit.value;
          popYear = hit.date;
        }
      } catch (e) {
        /* population is optional */
      }
      let wiki = null;
      try {
        wiki = await getJSON(
          'https://en.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(c.name),
        );
      } catch (e) {}
      d.set(
        `<div class="sb-mod-hero">${iso2 ? `<img src="https://flagcdn.com/w160/${esc(iso2)}.png" alt="" style="width:64px;height:44px;object-fit:cover">` : ''}
        <div><div class="t">${esc(c.name)}</div><div class="s">${esc(c.id)}${iso2 ? ' · ' + esc(iso2.toUpperCase()) : ''}</div></div></div>` +
          rowsHtml([
            ['Capital', esc(c.capitalCity || '—')],
            ['Region', esc(c.region?.value || '—')],
            ['Income level', esc(c.incomeLevel?.value || '—')],
            pop
              ? [
                  'Population',
                  num(pop) +
                    (popYear
                      ? ' <span style="color:var(--color-text-muted)">(' + esc(popYear) + ')</span>'
                      : ''),
                ]
              : null,
            ['Coordinates', c.latitude ? `${esc(c.latitude)}, ${esc(c.longitude)}` : null],
          ]) +
          (wiki?.extract
            ? `<div class="sb-mod-note" style="color:var(--color-text-secondary)">${esc(wiki.extract)}</div>`
            : ''),
      );
    } catch (e) {
      d.fail(`Could not find "${q}". ` + e.message);
    }
  }

  async function dns(cfg) {
    let domain = String(cfg.domain || '').trim();
    if (!domain)
      domain = await ask({
        title: 'DNS Lookup',
        label: 'Domain',
        placeholder: 'example.com',
        confirmText: 'Resolve',
      });
    if (!domain) return;
    domain = domain.replace(/^https?:\/\//, '').split('/')[0];
    const d = loadingDialog('DNS Lookup', '🕸️', 'Resolving ' + domain + '…');
    try {
      const j = await getJSON(
        'https://dns.google/resolve?name=' + encodeURIComponent(domain) + '&type=A',
      );
      const answers = (j.Answer || [])
        .map(
          a =>
            `<div class="sb-mod-row"><span class="k">${esc({ 1: 'A', 5: 'CNAME', 28: 'AAAA', 16: 'TXT', 15: 'MX' }[a.type] || 'Type ' + a.type)}</span><span class="v">${esc(a.data)}</span></div>`,
        )
        .join('');
      d.set(`<div class="sb-mod-rows">${answers || '<div class="sb-mod-row"><span class="k">Result</span><span class="v">No A records found</span></div>'}</div>
        <div class="sb-mod-note">Resolved over DNS-over-HTTPS (dns.google). Status: ${esc(j.Status === 0 ? 'NOERROR' : 'Status ' + j.Status)}</div>`);
    } catch (e) {
      d.fail('DNS lookup failed: ' + e.message);
    }
  }

  async function holidays(cfg) {
    let code = String(cfg.country || '')
      .trim()
      .toUpperCase();
    if (!code)
      code = (
        (await ask({
          title: 'Holidays',
          label: 'Country code',
          placeholder: 'US',
          confirmText: 'Fetch',
        })) || ''
      ).toUpperCase();
    if (!code) return;
    if (!/^[A-Z]{2}$/.test(code))
      return toast('Invalid code', 'Use a 2-letter country code, e.g. US', 'warn');
    const d = loadingDialog('Public Holidays', '🎉', 'Fetching holidays for ' + code + '…');
    try {
      const list = await getJSON('https://date.nager.at/api/v3/NextPublicHolidays/' + code);
      const items = (list || [])
        .slice(0, 8)
        .map(
          h => `
        <div class="li"><span class="n">${esc(new Date(h.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }))}</span>
        <span class="m">${esc(h.localName || h.name)}<small>${esc(h.name)}</small></span></div>`,
        )
        .join('');
      d.set(
        `<div class="sb-mod-list">${items || '<div class="sb-mod-note">No upcoming holidays returned.</div>'}</div>`,
      );
    } catch (e) {
      d.fail('Holiday service unavailable: ' + e.message);
    }
  }

  /* ------------------------------------------------------------------ *
   *  Built-in handler map (every id not covered by RealAPIs/PrankEngine)
   * ------------------------------------------------------------------ */
  const builtins = {
    'api-ip': (cfg, mod) => ipLookup(cfg, mod),
    'data-ipinfo': (cfg, mod) => ipLookup(cfg, mod),
    'api-dog': () => randomDog(),
    'api-cat': () => catFact(),
    'api-iss': () => issLocation(),
    'data-iss': () => issLocation(),
    'api-crypto': () => cryptoPrice(),
    'api-weather': cfg => weather(cfg),
    'api-qr': cfg => qrCode(cfg),
    'api-joke': () => joke(),
    'api-chat': () => window.openChat?.(),
    'sys-push': cfg => pushNotify(cfg),
    'sys-toast': cfg => toastTest(cfg),
    'sys-fullscreen': () => fullscreen(),
    'sys-share': cfg => webShare(cfg),
    'sys-tts': cfg => tts(cfg),
    'sys-clip-r': () => clipRead(),
    'sys-clip-w': cfg => clipWrite(cfg),
    'sys-battery': () => battery(),
    'sys-vibrate': () => vibrate(),
    'sys-eyedrop': () => eyeDropper(),
    'hw-geo': () => geo(),
    'hw-bt': () => bluetooth(),
    'media-cam': () => openCameraCapture('photo'),
    'media-photo': () => openCameraCapture('photo'),
    'media-mic': () => micMeter(),
    'media-record': () => voiceRecord(),
    'media-screen': () => screenCapture(),
    'media-speak': cfg => speakPrompt(cfg),
    'sec-fingerprint': () => fingerprint(),
    'sec-crypto': cfg => sha256(cfg),
    'sec-webrtc': () => webrtcLeak(),
    'sec-sqli': () => sqli(),
    'sec-brute': () => brute(),
    'sec-exfil': () => exfil(),
    'sec-port-scan': () => portScan(),
    'data-user': () => randomUser(),
    'data-quote': () => quote(),
    'data-news': () => news(),
    'data-pokemon': cfg => pokemon(cfg),
    'data-github': cfg => github(cfg),
    'data-country': cfg => country(cfg),
    'data-dns': cfg => dns(cfg),
    'data-holiday': cfg => holidays(cfg),
  };
  window.__sbBuiltinHandlers = builtins;
})();

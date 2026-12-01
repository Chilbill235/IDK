/* avatar.js — SafeBeef v85 — emoji + uploaded profile pictures */
'use strict';
(function () {
  const EMOJIS = [
    '🦊',
    '🐼',
    '🐸',
    '🐯',
    '🦁',
    '🐨',
    '🐵',
    '🐙',
    '🦄',
    '🐳',
    '🦉',
    '🐝',
    '🦋',
    '🐢',
    '🦖',
    '🐧',
    '🦈',
    '🐺',
    '🐻',
    '🐰',
    '😎',
    '🤖',
    '👾',
    '🎃',
    '👻',
    '🔥',
    '⚡',
    '🌙',
    '🌟',
    '🍀',
    '🍉',
    '🍕',
    '🎧',
    '🎮',
    '🚀',
    '🛸',
    '🎯',
    '🧿',
    '💎',
    '🪐',
    '🌵',
    '🍄',
    '❄️',
    '🌈',
    '🦴',
    '🧠',
    '🕶️',
    '🥷',
    '🧙',
    '🦾',
  ];

  function hashName(name) {
    const text = String(name || '').toLowerCase();
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function emojiFor(username) {
    if (!username) return EMOJIS[0];
    return EMOJIS[hashName(username) % EMOJIS.length];
  }

  function normalizeImage(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(raw)) return raw;
    if (/^https?:\/\/[^\s"']+$/i.test(raw)) return raw;
    return '';
  }

  function info(user) {
    const u = user || {};
    const image = normalizeImage(u.avatarImage || u.avatar_image);
    let text = String(u.avatar == null ? '' : u.avatar).trim();
    // Legacy initials (and the old "?" default) are replaced with an emoji.
    if (!text || /^[A-Za-z0-9!?.]{1,3}$/.test(text)) text = emojiFor(u.username);
    return { image, text };
  }

  function html(user, extraAttrs) {
    const { image, text } = info(user);
    if (image) {
      const src = image.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
      return `<img class="sb-avatar-img" src="${src}" alt=""${extraAttrs ? ' ' + extraAttrs : ''}>`;
    }
    return text.replace(
      /[&<>"']/g,
      c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  }

  function paint(el, user) {
    if (!el) return;
    const u = user || {};
    const { image, text } = info(u);
    if (u.color) el.style.background = u.color;
    if (image) {
      let img = el.querySelector(':scope > img.sb-avatar-img');
      if (!img || img.getAttribute('src') !== image) {
        el.textContent = '';
        img = document.createElement('img');
        img.className = 'sb-avatar-img';
        img.alt = '';
        img.src = image;
        el.appendChild(img);
      }
      el.classList.add('has-avatar-img');
    } else {
      el.textContent = text;
      el.classList.remove('has-avatar-img');
    }
  }

  function fileToDataUrl(file, size) {
    const dim = size || 256;
    return new Promise((resolve, reject) => {
      if (!file || !/^image\//.test(file.type || ''))
        return reject(new Error('Choose an image file'));
      if (file.size > 12 * 1024 * 1024) return reject(new Error('Image is larger than 12 MB'));
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read that file'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('That image could not be decoded'));
        img.onload = () => {
          try {
            const side = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
            const sx = ((img.naturalWidth || img.width) - side) / 2;
            const sy = ((img.naturalHeight || img.height) - side) / 2;
            const canvas = document.createElement('canvas');
            canvas.width = dim;
            canvas.height = dim;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, sx, sy, side, side, 0, 0, dim, dim);
            let out = canvas.toDataURL('image/webp', 0.86);
            if (!/^data:image\/webp/.test(out)) out = canvas.toDataURL('image/jpeg', 0.86);
            resolve(out);
          } catch (e) {
            reject(e);
          }
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  window.SBAvatar = { EMOJIS, emojiFor, info, html, paint, fileToDataUrl };
})();

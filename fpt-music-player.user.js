// ==UserScript==
// @name         FPT Place Music Player (Auto-Update Loader)
// @namespace    https://github.com/kuminhdey/fpt-place-music-player
// @version      1.0.0
// @author       kuminhdey
// @description  Tự bật player nhạc HLS cho post 01a1cdbe-3b8e-763c-914c-eaaf9a61f6b0 và luôn tải bản mới nhất từ GitHub
// @match        https://chat.fpt.com/place/*
// @updateURL    https://raw.githubusercontent.com/kuminhdey/fpt-place-music-player/main/fpt-music-player.user.js
// @downloadURL  https://raw.githubusercontent.com/kuminhdey/fpt-place-music-player/main/fpt-music-player.user.js
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  const TARGET_POST_ID = '01a1cdbe-3b8e-763c-914c-eaaf9a61f6b0';
  const HASH_TRIGGER = '#fpt-player';
  const REMOTE_JS = 'https://raw.githubusercontent.com/kuminhdey/fpt-place-music-player/main/player.js';

  let waitTimer = null;
  let loading = false;

  async function loadLatestPlayer() {
    if (loading || document.getElementById('fpt-mini-music-player')) return;
    loading = true;
    try {
      const resp = await fetch(`${REMOTE_JS}?t=${Date.now()}`, { cache: 'no-store' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const code = await resp.text();
      (0, eval)(code);
    } catch (err) {
      console.error('[FPT Music Player] Không tải được bản mới nhất từ GitHub:', err);
    } finally {
      loading = false;
    }
  }

  function maybeAutoLaunch() {
    if (!location.href.includes(TARGET_POST_ID) || location.hash !== HASH_TRIGGER) return;
    if (document.getElementById('fpt-mini-music-player')) return;

    clearInterval(waitTimer);
    let tries = 0;
    waitTimer = setInterval(() => {
      tries++;
      const hasModal =
        Array.from(document.querySelectorAll('div.fixed.inset-0')).some(
          el => el.querySelector('.custom-scrollbar-inside') && el.querySelector('.vp-container')
        ) || Boolean(document.querySelector('.custom-scrollbar-inside .vp-container'));

      if (hasModal) {
        clearInterval(waitTimer);
        loadLatestPlayer();
      } else if (tries >= 40) {
        clearInterval(waitTimer);
      }
    }, 500);
  }

  maybeAutoLaunch();
  window.addEventListener('hashchange', maybeAutoLaunch);
})();

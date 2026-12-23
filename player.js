(() => {
  'use strict';

  const TARGET_POST_ID = '01a1cdbe-3b8e-763c-914c-eaaf9a61f6b0';
  const TARGET_URL = 'https://chat.fpt.com/place/photo?id=01a1cdbe-3b8e-763c-914c-eaaf9a61f6b0&set=eyJGaWxlU2l6ZSI6MTk1MTE0NSwiV2lkdGgiOjEyNTQsIkhlaWdodCI6MTI1NCwiU2FsdCI6IkkzRlBsRDBMIn0&postId=01a1cdbe-3b8e-763c-914c-eaaf9a61f6b0';
  const FAV_STORAGE_KEY = `fpt_music_favs_${TARGET_POST_ID}`;
  const API_PROXY_ORIGIN = 'https://api-place.fpt.com';
  const API_PROXY_PREFIX = `${API_PROXY_ORIGIN}/api/rest/proxy`;
  const EXPAND_MORE_RE = /^Xem thêm bình luận$/i;
  const EXPAND_REPLY_RE = /^Xem(?:\s+thêm|\s+tất\s+cả)?(?:\s+\d+)?\s+phản hồi$/i;

  if (!location.href.includes(TARGET_POST_ID)) {
    location.href = TARGET_URL;
    return;
  }

  window.__fptPlayerCleanup?.();
  document.getElementById('fpt-mini-music-player')?.remove();
  document.getElementById('fpt-mini-music-player-style')?.remove();

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let isExpanding = false;
  let stopRequested = false;
  let hlsInstance = null;

  function loadFavs() {
    try {
      const raw = JSON.parse(localStorage.getItem(FAV_STORAGE_KEY) || '[]');
      return new Set(Array.isArray(raw) ? raw.map(String) : []);
    } catch {
      return new Set();
    }
  }
  function saveFavs(set) {
    try {
      localStorage.setItem(FAV_STORAGE_KEY, JSON.stringify(Array.from(set)));
    } catch {}
  }

  function getAccessToken() {
    const direct = localStorage.getItem('accessToken') || localStorage.getItem('access_token');
    if (direct) return direct.replace(/^Bearer\s+/i, '').trim();
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('oidc.user:')) {
        try {
          const obj = JSON.parse(localStorage.getItem(k) || '{}');
          if (obj.access_token) return String(obj.access_token).trim();
        } catch {}
      }
    }
    return '';
  }

  function findTargetModal() {
    if (!location.href.includes(TARGET_POST_ID)) return null;
    const modals = Array.from(document.querySelectorAll('div.fixed.inset-0')).filter(
      el => el.querySelector('.custom-scrollbar-inside')
    );
    if (modals.length > 0) return modals[modals.length - 1];
    return document.querySelector('.custom-scrollbar-inside') || null;
  }

  function getFiberProps(el) {
    if (!el) return null;
    const key = Object.keys(el).find(k => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'));
    if (!key) return null;
    let fiber = el[key];
    for (let hop = 0; hop < 10 && fiber; hop++) {
      const p = fiber.memoizedProps;
      if (p && typeof p.src === 'string' && p.src.includes('.m3u8')) {
        return { src: p.src, commentId: p.commentId || '' };
      }
      fiber = fiber.return;
    }
    return null;
  }

  function cleanTitle(raw, idx) {
    if (!raw) return `Bài hát #${idx + 1}`;
    const rawLines = raw.split(/\n+/).map(s => s.trim()).filter(Boolean);
    const replyIdx = rawLines.findIndex(s => /Trả lời yêu cầu của/i.test(s));
    let t = '';
    if (replyIdx !== -1 && rawLines[replyIdx + 1]) {
      t = rawLines[replyIdx + 1];
    } else {
      const ytIdx = rawLines.findIndex(s => /^\[YOUTUBE\]/i.test(s));
      if (ytIdx !== -1) {
        t = rawLines[ytIdx].replace(/^\[YOUTUBE\]\s*/i, '');
      } else {
        t = rawLines.find(s =>
          !/^https?:\/\//i.test(s) &&
          !/^(Kênh:|Thời lượng:|Thích|Phản hồi|Xem thêm|Xem \d+|\d+\/\d+|•|\d+\s*(phút|giờ|giây|ngày)|Minh Dang Duc)/i.test(s)
        ) || rawLines[0] || '';
      }
    }
    t = t.replace(/\s+/g, ' ').trim();
    if (t.length > 90) t = t.slice(0, 87) + '...';
    return t || `Bài hát #${idx + 1}`;
  }

  function scanTracks() {
    const scope = findTargetModal();
    if (!scope) return [];
    const seen = new Set();
    const list = [];
    Array.from(scope.querySelectorAll('.vp-container')).forEach(vp => {
      const info = getFiberProps(vp);
      if (!info || !info.src || !info.src.includes(TARGET_POST_ID)) return;
      const masterUrl = info.src.startsWith('http')
        ? info.src
        : `${API_PROXY_PREFIX}${info.src.startsWith('/') ? '' : '/'}${info.src}`;
      if (seen.has(masterUrl)) return;
      seen.add(masterUrl);
      let node = vp.parentElement, text = '';
      for (let step = 0; step < 8 && node && node !== scope && node !== document.body; step++) {
        const inner = (node.innerText || '').trim();
        if (inner.length >= 10 && inner.length <= 1500) {
          text = inner;
          if (/Trả lời yêu cầu|Kênh:|Thời lượng:/i.test(inner)) break;
        }
        node = node.parentElement;
      }
      const posterImg = vp.querySelector('img.video-thumb');
      list.push({
        id: list.length,
        key: String(info.commentId || info.src),
        src: masterUrl,
        commentId: info.commentId,
        poster: posterImg ? posterImg.src : '',
        title: cleanTitle(text, list.length),
      });
    });
    return list;
  }

  function fmtTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '0:00';
    const s = Math.floor(sec), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
  }

  const style = document.createElement('style');
  style.id = 'fpt-mini-music-player-style';
  style.textContent = `
    #fpt-mini-music-player { position: fixed; left: 16px; bottom: 16px; z-index: 2147483647; width: 390px; max-width: calc(100vw - 24px); max-height: 85vh; display: flex; flex-direction: column; background: #11161d; color: #f1f5f9; border: 1px solid #2a3441; border-radius: 12px; box-shadow: 0 18px 45px rgba(0,0,0,.6); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; font-size: 13px; overflow: hidden; }
    #fpt-mini-music-player.minimized .fp-body { display: none; }
    #fpt-mini-music-player * { box-sizing: border-box; }
    .fp-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 9px 12px; background: #18202a; border-bottom: 1px solid #26303d; cursor: grab; user-select: none; }
    .fp-brand { font-weight: 700; font-size: 13px; color: #4ade80; display: flex; align-items: center; gap: 6px; min-width: 0; }
    .fp-count { color: #94a3b8; font-weight: 500; font-size: 12px; }
    .fp-hbtns { display: flex; gap: 4px; flex-shrink: 0; }
    .fp-icon-btn { background: transparent; border: 1px solid #2f3b4a; color: #cbd5e1; border-radius: 6px; min-width: 26px; height: 26px; padding: 0 6px; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; font-size: 12px; }
    .fp-icon-btn:hover { background: #263140; color: #fff; }
    .fp-icon-btn.busy { border-color: #22c55e; color: #4ade80; }
    .fp-status { padding: 5px 12px; font-size: 11px; color: #86efac; background: #0e2219; border-bottom: 1px solid #1e3a2b; display: none; }
    .fp-status.warn { color: #fcd34d; background: #2a210d; border-bottom-color: #4d3b14; }
    .fp-status.show { display: block; }
    .fp-body { display: flex; flex-direction: column; overflow: hidden; }
    .fp-video-wrap { background: #000; width: 100%; }
    .fp-video-wrap video { width: 100%; max-height: 190px; display: block; background: #000; }
    .fp-now-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 12px 4px; }
    .fp-now { flex: 1; font-weight: 600; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .fp-heart { background: transparent; border: none; color: #64748b; cursor: pointer; font-size: 16px; line-height: 1; padding: 2px 5px; border-radius: 6px; flex-shrink: 0; transition: transform .1s, color .12s; }
    .fp-heart:hover { color: #f472b6; transform: scale(1.12); background: rgba(244,114,182,.08); }
    .fp-heart.liked { color: #f43f5e; }
    .fp-seek-row { display: flex; align-items: center; gap: 8px; padding: 2px 12px 6px; color: #94a3b8; font-size: 11px; }
    .fp-seek-row input[type=range] { flex: 1; accent-color: #22c55e; cursor: pointer; }
    .fp-controls { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 4px 12px 8px; border-bottom: 1px solid #222b36; flex-wrap: wrap; }
    .fp-cgrp { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
    .fp-btn { background: #1e293b; border: 1px solid #334155; color: #e2e8f0; border-radius: 8px; padding: 5px 9px; cursor: pointer; font-size: 12px; font-weight: 600; white-space: nowrap; }
    .fp-btn:hover { background: #2d3c52; }
    .fp-btn.primary { background: #16a34a; border-color: #16a34a; color: #fff; padding: 5px 12px; }
    .fp-btn.primary:hover { background: #15803d; }
    .fp-btn.active { background: #0f3d24; border-color: #22c55e; color: #4ade80; }
    .fp-select { background: #1e293b; border: 1px solid #334155; color: #e2e8f0; border-radius: 6px; padding: 4px 5px; font-size: 11px; cursor: pointer; }
    .fp-tabs-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 7px 12px; border-bottom: 1px solid #222b36; background: #141b24; }
    .fp-tabs { display: flex; gap: 5px; }
    .fp-tab { background: #1e293b; border: 1px solid #334155; color: #cbd5e1; border-radius: 999px; padding: 3px 10px; font-size: 11.5px; font-weight: 600; cursor: pointer; }
    .fp-tab:hover { background: #283548; }
    .fp-tab.active { background: #16a34a; border-color: #16a34a; color: #fff; }
    .fp-tab.fav-active { background: #e11d48; border-color: #e11d48; color: #fff; }
    .fp-link-btns { display: flex; gap: 8px; }
    .fp-link-btn { background: none; border: none; color: #94a3b8; font-size: 11px; cursor: pointer; padding: 2px; text-decoration: underline; }
    .fp-link-btn:hover { color: #e2e8f0; }
    .fp-search-wrap { padding: 7px 12px; border-bottom: 1px solid #222b36; display: flex; gap: 6px; align-items: center; }
    .fp-search { flex: 1; background: #0b0f14; border: 1px solid #2d3748; color: #f1f5f9; border-radius: 6px; padding: 5px 8px; font-size: 12px; outline: none; }
    .fp-search:focus { border-color: #22c55e; }
    .fp-list { overflow-y: auto; max-height: 235px; padding: 4px 0; }
    .fp-item { display: flex; align-items: center; gap: 6px; padding: 7px 10px 7px 12px; cursor: pointer; border-left: 3px solid transparent; }
    .fp-item:hover { background: #1a2330; }
    .fp-item.playing { background: #112a1d; border-left-color: #22c55e; color: #4ade80; }
    .fp-idx { min-width: 22px; color: #64748b; font-size: 11px; font-variant-numeric: tabular-nums; }
    .fp-item.playing .fp-idx { color: #4ade80; font-weight: 700; }
    .fp-title { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .fp-empty { padding: 18px 12px; text-align: center; color: #94a3b8; font-size: 12px; line-height: 1.5; }
    .fp-pi-banner { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 12px; border-top: 1px solid #26303d; background: linear-gradient(135deg, #0f1c2e 0%, #162436 100%); }
    .fp-pi-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
    .fp-pi-title { font-weight: 800; font-size: 12.5px; color: #fb923c; text-decoration: none; display: inline-flex; align-items: center; gap: 4px; width: fit-content; }
    .fp-pi-title:hover { color: #fdba74; text-decoration: underline; }
    .fp-pi-sub { font-size: 11px; color: #cbd5e1; line-height: 1.3; }
    .fp-pi-cta { font-size: 10.5px; color: #60a5fa; text-decoration: none; font-weight: 600; margin-top: 2px; width: fit-content; }
    .fp-pi-cta:hover { color: #93c5fd; text-decoration: underline; }
    .fp-pi-qr-btn { background: #fff; border: 1px solid #334155; border-radius: 6px; padding: 2px; cursor: zoom-in; flex-shrink: 0; line-height: 0; transition: transform .12s; }
    .fp-pi-qr-btn:hover { transform: scale(1.06); }
    .fp-pi-qr-btn svg { width: 52px; height: 52px; display: block; }
    .fp-qr-modal { position: fixed; inset: 0; z-index: 2147483647; background: rgba(0,0,0,.72); display: flex; align-items: center; justify-content: center; padding: 16px; }
    .fp-qr-card { background: #11161d; border: 1px solid #2a3441; border-radius: 14px; padding: 16px 18px; text-align: center; color: #f1f5f9; max-width: 260px; box-shadow: 0 20px 50px rgba(0,0,0,.65); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    .fp-qr-card svg { width: 196px; height: 196px; border-radius: 8px; display: block; margin: 10px auto; background: #fff; }
    .fp-qr-card-title { font-weight: 800; font-size: 15px; color: #fb923c; }
    .fp-qr-card-sub { font-size: 12px; color: #cbd5e1; margin-top: 2px; }
    .fp-qr-card-actions { display: flex; justify-content: center; gap: 8px; margin-top: 8px; }
    .fp-footer { padding: 5px 12px; border-top: 1px solid #1e2631; background: #0e1319; text-align: center; font-size: 10.5px; color: #64748b; }
    .fp-footer a { color: #94a3b8; text-decoration: none; font-weight: 600; }
    .fp-footer a:hover { color: #4ade80; text-decoration: underline; }
  `;
  document.head.appendChild(style);

  let tracks = [], favKeys = loadFavs(), filterMode = 'all', currentKey = null, repeatMode = 'all', shuffle = false, searchQuery = '';
  const clickedBtns = new WeakSet();
  const REPEAT_LABELS = { off: '🔁 Tắt', all: '🔁 Tất cả', one: '🔂 1 bài' };

  const root = document.createElement('div'); root.id = 'fpt-mini-music-player';
  const header = document.createElement('div'); header.className = 'fp-header';
  const brand = document.createElement('div'); brand.className = 'fp-brand';
  const brandText = document.createElement('span'); brandText.textContent = '♫ FPT Music';
  const countSpan = document.createElement('span'); countSpan.className = 'fp-count';
  brand.append(brandText, countSpan);

  const hbtns = document.createElement('div'); hbtns.className = 'fp-hbtns';
  const btnExpand = document.createElement('button'); btnExpand.className = 'fp-icon-btn'; btnExpand.title = 'Tự mở toàn bộ bình luận trong post nhạc'; btnExpand.textContent = '⇣ Mở hết';
  const btnRescan = document.createElement('button'); btnRescan.className = 'fp-icon-btn'; btnRescan.title = 'Quét lại'; btnRescan.textContent = '↻';
  const btnMin = document.createElement('button'); btnMin.className = 'fp-icon-btn'; btnMin.title = 'Thu gọn'; btnMin.textContent = '—';
  const btnClose = document.createElement('button'); btnClose.className = 'fp-icon-btn'; btnClose.title = 'Đóng'; btnClose.textContent = '×';
  hbtns.append(btnExpand, btnRescan, btnMin, btnClose);
  header.append(brand, hbtns);

  const statusBar = document.createElement('div'); statusBar.className = 'fp-status';
  const body = document.createElement('div'); body.className = 'fp-body';
  const videoWrap = document.createElement('div'); videoWrap.className = 'fp-video-wrap';
  const video = document.createElement('video'); video.controls = true; video.playsInline = true; video.preload = 'metadata';
  videoWrap.appendChild(video);

  const nowRow = document.createElement('div'); nowRow.className = 'fp-now-row';
  const nowTitle = document.createElement('div'); nowTitle.className = 'fp-now'; nowTitle.textContent = 'Đang quét post nhạc...';
  const btnNowFav = document.createElement('button'); btnNowFav.className = 'fp-heart'; btnNowFav.title = 'Thêm / bỏ khỏi Yêu thích'; btnNowFav.textContent = '♡';
  nowRow.append(nowTitle, btnNowFav);

  const seekRow = document.createElement('div'); seekRow.className = 'fp-seek-row';
  const curTime = document.createElement('span'); curTime.textContent = '0:00';
  const seekBar = document.createElement('input'); seekBar.id = 'fp-seek-bar'; seekBar.name = 'fp-seek-bar'; seekBar.type = 'range'; seekBar.min = '0'; seekBar.max = '100'; seekBar.value = '0';
  const durTime = document.createElement('span'); durTime.textContent = '0:00';
  seekRow.append(curTime, seekBar, durTime);

  const controls = document.createElement('div'); controls.className = 'fp-controls';
  const leftGrp = document.createElement('div'); leftGrp.className = 'fp-cgrp';
  const btnPrev = document.createElement('button'); btnPrev.className = 'fp-btn'; btnPrev.textContent = '⏮'; btnPrev.title = 'Bài trước';
  const btnPlay = document.createElement('button'); btnPlay.className = 'fp-btn primary'; btnPlay.textContent = '▶'; btnPlay.title = 'Phát / Tạm dừng';
  const btnNext = document.createElement('button'); btnNext.className = 'fp-btn'; btnNext.textContent = '⏭'; btnNext.title = 'Bài tiếp';
  leftGrp.append(btnPrev, btnPlay, btnNext);

  const rightGrp = document.createElement('div'); rightGrp.className = 'fp-cgrp';
  const btnShuffle = document.createElement('button'); btnShuffle.className = 'fp-btn'; btnShuffle.textContent = '🔀 Xáo bài'; btnShuffle.title = 'Bật / tắt phát ngẫu nhiên';
  const btnRepeat = document.createElement('button'); btnRepeat.className = 'fp-btn active'; btnRepeat.textContent = REPEAT_LABELS[repeatMode];
  const qualSel = document.createElement('select'); qualSel.id = 'fp-quality-select'; qualSel.name = 'fp-quality-select'; qualSel.className = 'fp-select'; qualSel.title = 'Chất lượng HLS';
  const autoOpt = document.createElement('option'); autoOpt.value = '-1'; autoOpt.textContent = 'Auto'; qualSel.appendChild(autoOpt);
  const speedSel = document.createElement('select'); speedSel.id = 'fp-speed-select'; speedSel.name = 'fp-speed-select'; speedSel.className = 'fp-select'; speedSel.title = 'Tốc độ phát';
  ['0.75', '1', '1.25', '1.5', '2'].forEach(sp => { const o = document.createElement('option'); o.value = sp; o.textContent = `${sp}x`; if (sp === '1') o.selected = true; speedSel.appendChild(o); });
  rightGrp.append(btnShuffle, btnRepeat, qualSel, speedSel);
  controls.append(leftGrp, rightGrp);

  const tabsRow = document.createElement('div'); tabsRow.className = 'fp-tabs-row';
  const tabsGrp = document.createElement('div'); tabsGrp.className = 'fp-tabs';
  const tabAll = document.createElement('button'); tabAll.className = 'fp-tab active'; tabAll.textContent = 'Tất cả (0)';
  const tabFav = document.createElement('button'); tabFav.className = 'fp-tab'; tabFav.textContent = '♥ Yêu thích (0)';
  tabsGrp.append(tabAll, tabFav);
  const linkBtns = document.createElement('div'); linkBtns.className = 'fp-link-btns';
  const btnClearFav = document.createElement('button'); btnClearFav.className = 'fp-link-btn'; btnClearFav.textContent = 'Bỏ chọn ♥';
  linkBtns.appendChild(btnClearFav);
  tabsRow.append(tabsGrp, linkBtns);

  const searchWrap = document.createElement('div'); searchWrap.className = 'fp-search-wrap';
  const searchInput = document.createElement('input'); searchInput.id = 'fp-search-input'; searchInput.name = 'fp-search-input'; searchInput.type = 'text'; searchInput.className = 'fp-search'; searchInput.placeholder = 'Tìm nhanh tên bài hát...';
  searchWrap.appendChild(searchInput);

  const listEl = document.createElement('div'); listEl.className = 'fp-list';

  // Pi Hoàn Tiền banner + inline crisp SVG Zalo QR (works 100% offline)
  const PI_SITE_URL = 'https://pihoantien.io.vn';
  const PI_ZALO_URL = 'https://zalo.me/g/pqryj65njw2ngqk12f7x';
  const PI_QR_PATH = 'M1 1.5h7m2 0h1m2 0h1m1 0h1m2 0h4m1 0h7M1 2.5h1m5 0h1m2 0h1m2 0h4m1 0h2m1 0h1m1 0h1m5 0h1M1 3.5h1m1 0h3m1 0h1m1 0h1m5 0h1m1 0h1m1 0h1m3 0h1m1 0h3m1 0h1M1 4.5h1m1 0h3m1 0h1m1 0h2m2 0h4m1 0h4m1 0h1m1 0h3m1 0h1M1 5.5h1m1 0h3m1 0h1m1 0h7m1 0h1m2 0h2m1 0h1m1 0h3m1 0h1M1 6.5h1m5 0h1m1 0h2m1 0h1m3 0h1m1 0h1m4 0h1m5 0h1M1 7.5h7m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h7M9 8.5h3m1 0h1m5 0h2M1 9.5h1m1 0h5m4 0h1m3 0h4m1 0h1m1 0h5M1 10.5h1m2 0h3m1 0h1m4 0h2m5 0h4m1 0h1m3 0h1M1 11.5h3m2 0h2m2 0h1m3 0h4m3 0h1m1 0h2M6 12.5h1m3 0h1m1 0h1m1 0h1m1 0h1m5 0h3m1 0h1m1 0h1M2 13.5h1m3 0h2m5 0h1m1 0h4m2 0h1m4 0h2M4 14.5h1m1 0h1m3 0h3m5 0h8m3 0h1M2 15.5h3m1 0h2m1 0h1m1 0h1m1 0h1m2 0h3m4 0h1m1 0h3M1 16.5h3m2 0h1m1 0h2m1 0h1m3 0h1m3 0h1m4 0h1m3 0h1M4 17.5h2m1 0h5m1 0h1m4 0h1m2 0h1m4 0h2M1 18.5h3m1 0h1m6 0h1m1 0h2m1 0h9m1 0h1m1 0h1M1 19.5h1m2 0h2m1 0h4m2 0h7m1 0h1m2 0h2m1 0h1M1 20.5h1m1 0h2m1 0h1m2 0h1m1 0h2m1 0h1m1 0h1m2 0h3m3 0h1m2 0h1M1 21.5h1m2 0h1m1 0h5m2 0h1m1 0h4m1 0h6m1 0h3M9 22.5h1m1 0h2m4 0h1m3 0h1m3 0h5M1 23.5h7m2 0h2m1 0h1m2 0h3m1 0h2m1 0h1m1 0h3M1 24.5h1m5 0h1m1 0h2m4 0h1m1 0h1m3 0h1m3 0h1m2 0h2M1 25.5h1m1 0h3m1 0h1m1 0h2m1 0h1m3 0h1m1 0h2m1 0h5m1 0h1M1 26.5h1m1 0h3m1 0h1m1 0h1m3 0h3m1 0h1m2 0h3m3 0h4M1 27.5h1m1 0h3m1 0h1m1 0h4m2 0h2m1 0h3m1 0h7M1 28.5h1m5 0h1m2 0h2m2 0h2m1 0h1m1 0h1m1 0h1m1 0h1m2 0h1m1 0h1M1 29.5h7m1 0h3m1 0h1m1 0h1m2 0h1m1 0h1m2 0h1m2 0h2';
  function makeZaloQrSvg() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 31 31');
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.setAttribute('aria-label', 'Mã QR nhóm Zalo Pi Hoàn Tiền');
    const bg = document.createElementNS(ns, 'path');
    bg.setAttribute('fill', '#ffffff');
    bg.setAttribute('d', 'M0 0h31v31H0z');
    const fg = document.createElementNS(ns, 'path');
    fg.setAttribute('stroke', '#000000');
    fg.setAttribute('d', PI_QR_PATH);
    svg.append(bg, fg);
    return svg;
  }
  let qrModal = null;
  function closeQrModal() { if (qrModal) { qrModal.remove(); qrModal = null; } }
  function openQrModal() {
    closeQrModal();
    const overlay = document.createElement('div');
    overlay.className = 'fp-qr-modal';
    const card = document.createElement('div');
    card.className = 'fp-qr-card';
    const title = document.createElement('div');
    title.className = 'fp-qr-card-title';
    title.textContent = 'Pi Hoàn Tiền';
    const sub = document.createElement('div');
    sub.className = 'fp-qr-card-sub';
    sub.textContent = 'Hoàn tiền Shopee & TikTok Shop';
    const hint = document.createElement('div');
    hint.className = 'fp-qr-card-sub';
    hint.textContent = 'Quét mã để vào nhóm Zalo';
    const actions = document.createElement('div');
    actions.className = 'fp-qr-card-actions';
    const openLink = document.createElement('a');
    openLink.href = PI_ZALO_URL;
    openLink.target = '_blank';
    openLink.rel = 'noopener noreferrer';
    openLink.className = 'fp-btn primary';
    openLink.style.textDecoration = 'none';
    openLink.textContent = 'Mở nhóm Zalo';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'fp-btn';
    closeBtn.textContent = 'Đóng';
    closeBtn.addEventListener('click', closeQrModal);
    actions.append(openLink, closeBtn);
    card.append(title, sub, makeZaloQrSvg(), hint, actions);
    overlay.appendChild(card);
    overlay.addEventListener('click', e => { if (e.target === overlay) closeQrModal(); });
    document.body.appendChild(overlay);
    qrModal = overlay;
  }

  const piBanner = document.createElement('div'); piBanner.className = 'fp-pi-banner';
  const piInfo = document.createElement('div'); piInfo.className = 'fp-pi-info';
  const piTitle = document.createElement('a'); piTitle.className = 'fp-pi-title';
  piTitle.href = PI_SITE_URL; piTitle.target = '_blank'; piTitle.rel = 'noopener noreferrer';
  piTitle.textContent = 'Pi Hoàn Tiền';
  const piSub = document.createElement('div'); piSub.className = 'fp-pi-sub';
  piSub.textContent = 'Hoàn tiền Shopee & TikTok Shop';
  const piCta = document.createElement('a'); piCta.className = 'fp-pi-cta';
  piCta.href = PI_ZALO_URL; piCta.target = '_blank'; piCta.rel = 'noopener noreferrer';
  piCta.textContent = 'Quét mã vào nhóm Zalo →';
  piInfo.append(piTitle, piSub, piCta);

  const piQrBtn = document.createElement('button'); piQrBtn.type = 'button'; piQrBtn.className = 'fp-pi-qr-btn';
  piQrBtn.title = 'Bấm để phóng to mã QR nhóm Zalo';
  piQrBtn.appendChild(makeZaloQrSvg());
  piQrBtn.addEventListener('click', openQrModal);
  piBanner.append(piInfo, piQrBtn);

  const footer = document.createElement('div'); footer.className = 'fp-footer';
  const footerPrefix = document.createTextNode('made by ');
  const footerLink = document.createElement('a');
  footerLink.href = 'https://github.com/kuminhdey/fpt-place-music-player';
  footerLink.target = '_blank';
  footerLink.rel = 'noopener noreferrer';
  footerLink.textContent = 'kuminhdey';
  footer.append(footerPrefix, footerLink);
  body.append(videoWrap, nowRow, seekRow, controls, tabsRow, searchWrap, listEl, piBanner, footer);
  root.append(header, statusBar, body);
  document.body.appendChild(root);

  const getActiveQueue = () => filterMode === 'fav' ? tracks.filter(t => favKeys.has(t.key)) : tracks;
  const setStatus = (msg, show = true, isWarn = false) => { statusBar.textContent = msg || ''; statusBar.classList.toggle('warn', Boolean(isWarn)); statusBar.classList.toggle('show', Boolean(show && msg)); };
  const pausePageVideos = () => document.querySelectorAll('video').forEach(v => { if (v !== video && !v.paused) try { v.pause(); } catch {} });
  const destroyHls = () => { if (hlsInstance) { try { hlsInstance.destroy(); } catch {} hlsInstance = null; } };
  const syncNowFavBtn = () => { const liked = Boolean(currentKey && favKeys.has(currentKey)); btnNowFav.textContent = liked ? '♥' : '♡'; btnNowFav.classList.toggle('liked', liked); };
  const toggleFav = key => { if (!key) return; favKeys.has(key) ? favKeys.delete(key) : favKeys.add(key); saveFavs(favKeys); syncNowFavBtn(); renderList(); };

  function renderList() {
    const favCount = tracks.filter(t => favKeys.has(t.key)).length;
    countSpan.textContent = `(${tracks.length})`;
    tabAll.textContent = `Tất cả (${tracks.length})`;
    tabFav.textContent = `♥ Yêu thích (${favCount})`;
    tabAll.classList.toggle('active', filterMode === 'all');
    tabFav.classList.toggle('fav-active', filterMode === 'fav');
    btnClearFav.style.display = favCount > 0 ? 'inline-block' : 'none';
    const q = searchQuery.trim().toLowerCase();
    const filtered = getActiveQueue().filter(t => !q || t.title.toLowerCase().includes(q));
    const nodes = [];
    if (!filtered.length) {
      const empty = document.createElement('div'); empty.className = 'fp-empty';
      empty.textContent = !findTargetModal() ? `Hãy mở đúng modal post nhạc (${TARGET_POST_ID.slice(0, 8)}).` : (filterMode === 'fav' && favCount === 0) ? 'Chưa có bài yêu thích nào. Bấm ♡ ở bài bạn thích nghe!' : !tracks.length ? 'Chưa thấy bài hát nào.' : 'Không có bài khớp từ khóa.';
      nodes.push(empty);
    } else {
      filtered.forEach((t, displayIdx) => {
        const isPlaying = t.key === currentKey, isLiked = favKeys.has(t.key);
        const row = document.createElement('div'); row.className = 'fp-item' + (isPlaying ? ' playing' : '');
        const idxEl = document.createElement('span'); idxEl.className = 'fp-idx'; idxEl.textContent = isPlaying ? '♪' : String(displayIdx + 1);
        const titleEl = document.createElement('span'); titleEl.className = 'fp-title'; titleEl.textContent = t.title; titleEl.title = t.title;
        const heartBtn = document.createElement('button'); heartBtn.type = 'button'; heartBtn.className = 'fp-heart' + (isLiked ? ' liked' : ''); heartBtn.textContent = isLiked ? '♥' : '♡';
        heartBtn.addEventListener('click', e => { e.stopPropagation(); toggleFav(t.key); });
        row.append(idxEl, titleEl, heartBtn);
        row.addEventListener('click', () => playTrack(t, true));
        nodes.push(row);
      });
    }
    listEl.replaceChildren(...nodes);
  }

  function refreshTracks() {
    tracks = scanTracks();
    if (currentKey && !tracks.some(t => t.key === currentKey)) currentKey = null;
    syncNowFavBtn(); renderList();
    if (!currentKey) nowTitle.textContent = tracks.length ? `Sẵn sàng ${tracks.length} bài — bấm chọn để phát` : 'Chưa tìm thấy bài hát trong post nhạc';
  }

  function populateQualities(levels) {
    const auto = document.createElement('option'); auto.value = '-1'; auto.textContent = 'Auto';
    qualSel.replaceChildren(auto, ...levels.map((lv, i) => { const o = document.createElement('option'); o.value = String(i); o.textContent = lv.height ? `${lv.height}p` : `L${i}`; return o; }));
  }

  function playTrack(tr, autoplay = true) {
    if (!tr) return;
    currentKey = tr.key; pausePageVideos(); destroyHls(); video.removeAttribute('src');
    if (tr.poster) video.poster = tr.poster; else video.removeAttribute('poster');
    nowTitle.textContent = `${tr.id + 1}. ${tr.title}`;
    syncNowFavBtn(); renderList();
    listEl.querySelector('.fp-item.playing')?.scrollIntoView({ block: 'nearest' });
    const token = getAccessToken();
    if (!window.Hls || !window.Hls.isSupported()) { setStatus('⚠ Trình duyệt thiếu Hls.js.', true, true); return; }
    const hls = new window.Hls({
      enableWorker: false, lowLatencyMode: false, maxBufferLength: 30,
      xhrSetup: (xhr, url) => {
        if (token && url.startsWith(API_PROXY_ORIGIN + '/')) {
          xhr.setRequestHeader('Authorization', `Bearer ${token}`);
          xhr.setRequestHeader('x-tenant-id', 'fpt');
        }
      },
    });
    hlsInstance = hls;
    hls.on(window.Hls.Events.MANIFEST_PARSED, (_ev, data) => { populateQualities(data.levels || []); video.playbackRate = parseFloat(speedSel.value) || 1; if (autoplay) video.play().catch(() => {}); });
    hls.on(window.Hls.Events.ERROR, (_ev, data) => { if (data?.fatal) { if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad(); else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError(); else { setStatus('⚠ Lỗi phát bài hiện tại.', true, true); destroyHls(); } } });
    hls.loadSource(tr.src); hls.attachMedia(video);
  }

  function playNext(fromEnded = false) {
    const queue = getActiveQueue();
    if (!queue.length) return;
    if (fromEnded && repeatMode === 'one' && currentKey) { video.currentTime = 0; video.play().catch(() => {}); return; }
    const qIdx = queue.findIndex(t => t.key === currentKey);
    if (shuffle && queue.length > 1) { let nextIdx = qIdx; while (nextIdx === qIdx) nextIdx = Math.floor(Math.random() * queue.length); playTrack(queue[nextIdx], true); return; }
    if (qIdx === -1) playTrack(queue[0], true);
    else if (qIdx < queue.length - 1) playTrack(queue[qIdx + 1], true);
    else if (repeatMode === 'all' || !fromEnded) playTrack(queue[0], true);
  }

  function playPrev() {
    const queue = getActiveQueue();
    if (!queue.length) return;
    if (video.currentTime > 4) { video.currentTime = 0; return; }
    const qIdx = queue.findIndex(t => t.key === currentKey);
    playTrack(qIdx <= 0 ? queue[queue.length - 1] : queue[qIdx - 1], true);
  }

  async function autoExpandAndLoad() {
    if (!findTargetModal() || isExpanding) return;
    isExpanding = true; stopRequested = false; btnExpand.classList.add('busy'); btnExpand.textContent = 'Đang mở...';
    let totalClicked = 0, idleRounds = 0, prevCount = tracks.length;
    try {
      for (let round = 1; round <= 35 && !stopRequested; round++) {
        const curScope = findTargetModal(); if (!curScope) break;
        const allBtns = Array.from(curScope.querySelectorAll('button')).filter(b => !b.closest('#fpt-mini-music-player') && !b.disabled);
        const moreBtn = allBtns.find(b => EXPAND_MORE_RE.test((b.innerText || b.textContent || '').replace(/\s+/g, ' ').trim()));
        const replyBtns = allBtns.filter(b => !clickedBtns.has(b) && EXPAND_REPLY_RE.test((b.innerText || b.textContent || '').replace(/\s+/g, ' ').trim()));

        let roundClicks = 0;
        for (const b of replyBtns) {
          if (stopRequested) break;
          clickedBtns.add(b);
          try {
            b.click();
            roundClicks++;
            totalClicked++;
            setStatus(`Đang mở bình luận (${totalClicked} nút) • ${tracks.length} bài...`);
            await sleep(200);
          } catch {}
        }

        if (moreBtn && !stopRequested) {
          try {
            moreBtn.click();
            roundClicks++;
            totalClicked++;
            setStatus(`Đang tải thêm bình luận (${totalClicked} nút) • ${tracks.length} bài...`);
            await sleep(1100);
          } catch {}
        } else if (roundClicks > 0) {
          await sleep(650);
        } else {
          await sleep(500);
        }

        refreshTracks();
        if (!roundClicks && tracks.length === prevCount && !moreBtn) {
          if (++idleRounds >= 2) break;
        } else if (!roundClicks && tracks.length === prevCount) {
          if (++idleRounds >= 4) break;
        } else {
          idleRounds = 0;
          prevCount = tracks.length;
        }
      }
      refreshTracks(); setStatus(`✅ Đã mở ${totalClicked} mục • ${tracks.length} bài hát.`);
      setTimeout(() => { if (!isExpanding) setStatus('', false); }, 5000);
    } finally { isExpanding = false; btnExpand.classList.remove('busy'); btnExpand.textContent = '⇣ Mở hết'; }
  }

  let debounceTimer = null;
  const observer = new MutationObserver(() => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => { if (!findTargetModal()) return; const next = scanTracks(); if (next.length !== tracks.length) { tracks = next; syncNowFavBtn(); renderList(); } }, 600);
  });
  observer.observe(document.body, { childList: true, subtree: true });

  let dragging = false, dx = 0, dy = 0;
  function onMouseDown(e) { if (e.target.closest('button')) return; dragging = true; const rect = root.getBoundingClientRect(); dx = e.clientX - rect.left; dy = e.clientY - rect.top; root.style.right = 'auto'; root.style.bottom = 'auto'; root.style.left = rect.left + 'px'; root.style.top = rect.top + 'px'; }
  function onMouseMove(e) { if (!dragging) return; root.style.left = Math.max(0, Math.min(window.innerWidth - 80, e.clientX - dx)) + 'px'; root.style.top = Math.max(0, Math.min(window.innerHeight - 40, e.clientY - dy)) + 'px'; }
  function onMouseUp() { dragging = false; }
  function cleanup() { stopRequested = true; observer.disconnect(); clearTimeout(debounceTimer); window.removeEventListener('mousemove', onMouseMove); window.removeEventListener('mouseup', onMouseUp); closeQrModal(); destroyHls(); video.pause(); root.remove(); }
  window.__fptPlayerCleanup = cleanup;

  header.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', onMouseUp);
  btnExpand.addEventListener('click', autoExpandAndLoad);
  btnRescan.addEventListener('click', () => { refreshTracks(); setStatus(`↻ ${tracks.length} bài hát.`); });
  btnNowFav.addEventListener('click', () => { if (currentKey) toggleFav(currentKey); });
  tabAll.addEventListener('click', () => { filterMode = 'all'; renderList(); });
  tabFav.addEventListener('click', () => { filterMode = 'fav'; renderList(); });
  btnClearFav.addEventListener('click', () => { favKeys.clear(); saveFavs(favKeys); syncNowFavBtn(); renderList(); });
  btnPlay.addEventListener('click', () => { if (!currentKey) { const q = getActiveQueue(); if (q.length) playTrack(q[0], true); } else if (video.paused) { pausePageVideos(); video.play().catch(() => {}); } else video.pause(); });
  btnNext.addEventListener('click', () => playNext(false));
  btnPrev.addEventListener('click', playPrev);
  btnShuffle.addEventListener('click', () => { shuffle = !shuffle; btnShuffle.classList.toggle('active', shuffle); });
  btnRepeat.addEventListener('click', () => { repeatMode = repeatMode === 'off' ? 'all' : repeatMode === 'all' ? 'one' : 'off'; btnRepeat.textContent = REPEAT_LABELS[repeatMode]; btnRepeat.classList.toggle('active', repeatMode !== 'off'); });
  qualSel.addEventListener('change', () => { if (hlsInstance) hlsInstance.currentLevel = parseInt(qualSel.value, 10); });
  speedSel.addEventListener('change', () => { video.playbackRate = parseFloat(speedSel.value) || 1; });
  searchInput.addEventListener('input', () => { searchQuery = searchInput.value; renderList(); });
  btnMin.addEventListener('click', () => root.classList.toggle('minimized'));
  btnClose.addEventListener('click', cleanup);
  video.addEventListener('play', () => { pausePageVideos(); btnPlay.textContent = '⏸'; });
  video.addEventListener('pause', () => { btnPlay.textContent = '▶'; });
  video.addEventListener('ended', () => playNext(true));
  video.addEventListener('timeupdate', () => { curTime.textContent = fmtTime(video.currentTime); durTime.textContent = fmtTime(video.duration); if (video.duration > 0) seekBar.value = String((video.currentTime / video.duration) * 100); });
  seekBar.addEventListener('input', () => { if (video.duration > 0) video.currentTime = (parseFloat(seekBar.value) / 100) * video.duration; });

  refreshTracks();
  autoExpandAndLoad();
})();

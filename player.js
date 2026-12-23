(() => {
  'use strict';

  const TARGET_POST_ID = '01a1cdbe-3b8e-763c-914c-eaaf9a61f6b0';
  const TARGET_URL = 'https://chat.fpt.com/place/photo?id=01a1cdbe-3b8e-763c-914c-eaaf9a61f6b0&set=eyJGaWxlU2l6ZSI6MTk1MTE0NSwiV2lkdGgiOjEyNTQsIkhlaWdodCI6MTI1NCwiU2FsdCI6IkkzRlBsRDBMIn0&postId=01a1cdbe-3b8e-763c-914c-eaaf9a61f6b0';
  const FAV_STORAGE_KEY = `fpt_music_favs_${TARGET_POST_ID}`;
  const API_PROXY_ORIGIN = 'https://api-place.fpt.com';
  const API_PROXY_PREFIX = `${API_PROXY_ORIGIN}/api/rest/proxy`;
  const EXPAND_MORE_RE = /^(?:Xem(?:\s+thêm|\s+tất\s+cả)?(?:\s+\d+)?\s+bình luận(?:\s*\(\d+\))?|(?:View|See|Show|Load)(?:\s+(?:more|all|previous))?(?:\s+\d+)?\s+comments?(?:\s*\(\d+\))?)$/i;
  const EXPAND_REPLY_RE = /^(?:Xem(?:\s+thêm|\s+tất\s+cả)?(?:\s+\d+)?\s+phản hồi(?:\s*\(\d+\))?|(?:View|See|Show|Load)(?:\s+(?:more|all|previous))?(?:\s+\d+)?\s+repl(?:y|ies)(?:\s*\(\d+\))?)$/i;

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
    const replyIdx = rawLines.findIndex(s => /Trả lời yêu cầu của|Reply(?:ing)? to (?:the )?request/i.test(s));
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
          !/^(?:Kênh:|Channel:|Thời lượng:|Duration:|Thích$|Like$|Phản hồi$|Reply$|Đã chỉnh sửa$|Edited$|Xem thêm(?:\s+bình luận)?$|Xem\s+\d+\s+phản hồi$|View\s+(?:more|all|\d+)\s+(?:comments?|repl(?:y|ies))$|See\s+more$|\d+\/\d+$|•|\d+\s*(?:phút|giờ|giây|ngày|mins?|minutes?|hours?|hrs?|secs?|seconds?|days?)(?:\s+(?:trước|ago))?$|\d+[wdhm]$|Minh Dang Duc$)/i.test(s)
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
    .fp-header { flex-shrink: 0; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 9px 12px; background: #18202a; border-bottom: 1px solid #26303d; cursor: grab; user-select: none; }
    .fp-brand { font-weight: 700; font-size: 13px; color: #4ade80; display: flex; align-items: center; gap: 6px; min-width: 0; }
    .fp-count { color: #94a3b8; font-weight: 500; font-size: 12px; }
    .fp-hbtns { display: flex; gap: 4px; flex-shrink: 0; }
    .fp-icon-btn { background: transparent; border: 1px solid #2f3b4a; color: #cbd5e1; border-radius: 6px; min-width: 26px; height: 26px; padding: 0 6px; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; font-size: 12px; }
    .fp-icon-btn:hover { background: #263140; color: #fff; }
    .fp-icon-btn.busy { border-color: #22c55e; color: #4ade80; }
    .fp-status { padding: 5px 12px; font-size: 11px; color: #86efac; background: #0e2219; border-bottom: 1px solid #1e3a2b; display: none; }
    .fp-status.warn { color: #fcd34d; background: #2a210d; border-bottom-color: #4d3b14; }
    .fp-status.show { display: block; }
    .fp-body { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; overflow: hidden; }
    .fp-video-wrap { flex-shrink: 0; background: #000; width: 100%; }
    .fp-video-wrap video { width: 100%; max-height: 175px; display: block; background: #000; }
    .fp-now-row { flex-shrink: 0; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 12px 4px; }
    .fp-now { flex: 1; font-weight: 600; color: #fff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .fp-heart { background: transparent; border: none; color: #64748b; cursor: pointer; font-size: 16px; line-height: 1; padding: 2px 5px; border-radius: 6px; flex-shrink: 0; transition: transform .1s, color .12s; }
    .fp-heart:hover { color: #f472b6; transform: scale(1.12); background: rgba(244,114,182,.08); }
    .fp-heart.liked { color: #f43f5e; }
    .fp-seek-row { flex-shrink: 0; display: flex; align-items: center; gap: 8px; padding: 2px 12px 6px; color: #94a3b8; font-size: 11px; }
    .fp-seek-row input[type=range] { flex: 1; accent-color: #22c55e; cursor: pointer; }
    .fp-controls { flex-shrink: 0; display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 4px 12px 8px; border-bottom: 1px solid #222b36; flex-wrap: wrap; }
    .fp-cgrp { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
    .fp-btn { background: #1e293b; border: 1px solid #334155; color: #e2e8f0; border-radius: 8px; padding: 5px 9px; cursor: pointer; font-size: 12px; font-weight: 600; white-space: nowrap; }
    .fp-btn:hover { background: #2d3c52; }
    .fp-btn.primary { background: #16a34a; border-color: #16a34a; color: #fff; padding: 5px 12px; }
    .fp-btn.primary:hover { background: #15803d; }
    .fp-btn.active { background: #0f3d24; border-color: #22c55e; color: #4ade80; }
    .fp-select { background: #1e293b; border: 1px solid #334155; color: #e2e8f0; border-radius: 6px; padding: 4px 5px; font-size: 11px; cursor: pointer; }
    .fp-tabs-row { flex-shrink: 0; display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 7px 12px; border-bottom: 1px solid #222b36; background: #141b24; }
    .fp-tabs { display: flex; gap: 5px; }
    .fp-tab { background: #1e293b; border: 1px solid #334155; color: #cbd5e1; border-radius: 999px; padding: 3px 10px; font-size: 11.5px; font-weight: 600; cursor: pointer; }
    .fp-tab:hover { background: #283548; }
    .fp-tab.active { background: #16a34a; border-color: #16a34a; color: #fff; }
    .fp-tab.fav-active { background: #e11d48; border-color: #e11d48; color: #fff; }
    .fp-link-btns { display: flex; gap: 8px; }
    .fp-link-btn { background: none; border: none; color: #94a3b8; font-size: 11px; cursor: pointer; padding: 2px; text-decoration: underline; }
    .fp-link-btn:hover { color: #e2e8f0; }
    .fp-search-wrap { flex-shrink: 0; padding: 7px 12px; border-bottom: 1px solid #222b36; display: flex; gap: 6px; align-items: center; }
    .fp-search { flex: 1; background: #0b0f14; border: 1px solid #2d3748; color: #f1f5f9; border-radius: 6px; padding: 5px 8px; font-size: 12px; outline: none; }
    .fp-search:focus { border-color: #22c55e; }
    .fp-list { flex: 1 1 auto; min-height: 90px; overflow-y: auto; max-height: 220px; padding: 4px 0; }
    .fp-item { display: flex; align-items: center; gap: 6px; padding: 7px 10px 7px 12px; cursor: pointer; border-left: 3px solid transparent; }
    .fp-item:hover { background: #1a2330; }
    .fp-item.playing { background: #112a1d; border-left-color: #22c55e; color: #4ade80; }
    .fp-idx { min-width: 22px; color: #64748b; font-size: 11px; font-variant-numeric: tabular-nums; }
    .fp-item.playing .fp-idx { color: #4ade80; font-weight: 700; }
    .fp-title { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .fp-empty { padding: 18px 12px; text-align: center; color: #94a3b8; font-size: 12px; line-height: 1.5; }
    @keyframes fpPiFloat { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-2.5px); } }
    .fp-pi-banner { flex-shrink: 0; position: relative; display: flex; align-items: center; gap: 9px; padding: 9px 11px; border-top: 1px solid rgba(251,146,60,.35); background: radial-gradient(circle at 12% 50%, rgba(255,138,0,.22), transparent 55%), linear-gradient(135deg, #0b1930 0%, #112445 55%, #191f36 100%); overflow: hidden; }
    .fp-pi-art-wrap { position: relative; width: 48px; height: 48px; flex-shrink: 0; display: flex; align-items: center; justify-content: center; border-radius: 10px; background: radial-gradient(circle, rgba(255,186,0,.22), rgba(255,81,0,.05) 70%); border: 1px solid rgba(255,186,0,.28); text-decoration: none; }
    .fp-pi-art { width: 44px; height: 44px; object-fit: contain; animation: fpPiFloat 3.2s ease-in-out infinite; filter: drop-shadow(0 3px 6px rgba(0,0,0,.4)); }
    .fp-pi-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2.5px; }
    .fp-pi-head { display: flex; align-items: center; gap: 5px; flex-wrap: nowrap; min-width: 0; }
    .fp-pi-mini-mark { width: 15px; height: 15px; object-fit: contain; flex-shrink: 0; }
    .fp-pi-title { font-weight: 800; font-size: 13px; color: #ffad33; text-decoration: none; white-space: nowrap; }
    .fp-pi-title:hover { color: #ffd180; text-decoration: underline; }
    .fp-pi-domain { font-size: 9.5px; font-weight: 700; color: #fff; background: linear-gradient(90deg, #ff7a00, #ff4d00); border-radius: 999px; padding: 1px 6px; text-decoration: none; white-space: nowrap; }
    .fp-pi-domain:hover { filter: brightness(1.1); }
    .fp-pi-sub { font-size: 11px; color: #e2e8f0; line-height: 1.25; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .fp-pi-badges { display: flex; align-items: center; gap: 4px; margin-top: 1px; flex-wrap: wrap; }
    .fp-chip { font-size: 9.5px; font-weight: 700; padding: 1px 5px; border-radius: 4px; line-height: 1.2; }
    .fp-chip-shopee { background: rgba(238,77,45,.2); color: #ff8a65; border: 1px solid rgba(238,77,45,.45); }
    .fp-chip-tiktok { background: rgba(0,242,234,.12); color: #67e8f9; border: 1px solid rgba(0,242,234,.35); }
    .fp-pi-cta { font-size: 10.5px; color: #60a5fa; text-decoration: none; font-weight: 700; width: fit-content; margin-left: 1px; }
    .fp-pi-cta:hover { color: #93c5fd; text-decoration: underline; }
    .fp-pi-qr-btn { position: relative; background: #fff; border: 1.5px solid #fb923c; border-radius: 8px; padding: 2px; cursor: zoom-in; flex-shrink: 0; line-height: 0; box-shadow: 0 4px 12px rgba(0,0,0,.35); transition: transform .12s; }
    .fp-pi-qr-btn:hover { transform: scale(1.06); }
    .fp-pi-qr-btn svg { width: 54px; height: 54px; display: block; border-radius: 5px; }
    .fp-pi-qr-tag { display: block; text-align: center; font-size: 8.5px; font-weight: 800; color: #0b1930; line-height: 1.25; padding-top: 1px; letter-spacing: .2px; }
    .fp-qr-modal { position: fixed; inset: 0; z-index: 2147483647; background: rgba(0,0,0,.74); display: flex; align-items: center; justify-content: center; padding: 16px; }
    .fp-qr-card { background: linear-gradient(160deg, #0d1d38 0%, #111827 100%); border: 1px solid rgba(251,146,60,.45); border-radius: 16px; padding: 18px 20px; text-align: center; color: #f1f5f9; max-width: 280px; box-shadow: 0 22px 55px rgba(0,0,0,.68); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    .fp-qr-hero { width: 64px; height: 64px; object-fit: contain; display: block; margin: 0 auto 6px; filter: drop-shadow(0 4px 10px rgba(255,138,0,.35)); }
    .fp-qr-card svg { width: 196px; height: 196px; border-radius: 10px; display: block; margin: 10px auto; background: #fff; padding: 4px; }
    .fp-qr-card-title { font-weight: 800; font-size: 16px; color: #ffad33; }
    .fp-qr-card-sub { font-size: 12px; color: #cbd5e1; margin-top: 2px; }
    .fp-qr-card-actions { display: flex; justify-content: center; gap: 8px; margin-top: 10px; }
    .fp-footer { flex-shrink: 0; padding: 5px 12px; border-top: 1px solid #1e2631; background: #0e1319; text-align: center; font-size: 10.5px; color: #64748b; }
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
  const PI_WALLET_IMG = "data:image/webp;base64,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";
  const PI_MARK_IMG = "data:image/webp;base64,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";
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
    const heroImg = document.createElement('img');
    heroImg.className = 'fp-qr-hero';
    heroImg.src = PI_WALLET_IMG;
    heroImg.alt = 'Pi Hoàn Tiền';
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
    card.append(heroImg, title, sub, makeZaloQrSvg(), hint, actions);
    overlay.appendChild(card);
    overlay.addEventListener('click', e => { if (e.target === overlay) closeQrModal(); });
    document.body.appendChild(overlay);
    qrModal = overlay;
  }

  const piBanner = document.createElement('div'); piBanner.className = 'fp-pi-banner';
  const piArtWrap = document.createElement('a'); piArtWrap.className = 'fp-pi-art-wrap';
  piArtWrap.href = PI_SITE_URL; piArtWrap.target = '_blank'; piArtWrap.rel = 'noopener noreferrer';
  piArtWrap.title = 'Mở Pi Hoàn Tiền (pihoantien.io.vn)';
  const piArt = document.createElement('img'); piArt.className = 'fp-pi-art';
  piArt.src = PI_WALLET_IMG; piArt.alt = 'Pi Hoàn Tiền';
  piArtWrap.appendChild(piArt);

  const piInfo = document.createElement('div'); piInfo.className = 'fp-pi-info';
  const piHead = document.createElement('div'); piHead.className = 'fp-pi-head';
  const piMiniMark = document.createElement('img'); piMiniMark.className = 'fp-pi-mini-mark';
  piMiniMark.src = PI_MARK_IMG; piMiniMark.alt = 'Logo Pi';
  const piTitle = document.createElement('a'); piTitle.className = 'fp-pi-title';
  piTitle.href = PI_SITE_URL; piTitle.target = '_blank'; piTitle.rel = 'noopener noreferrer';
  piTitle.textContent = 'Pi Hoàn Tiền';
  const piDomain = document.createElement('a'); piDomain.className = 'fp-pi-domain';
  piDomain.href = PI_SITE_URL; piDomain.target = '_blank'; piDomain.rel = 'noopener noreferrer';
  piDomain.textContent = 'pihoantien.io.vn';
  piHead.append(piMiniMark, piTitle, piDomain);

  const piSub = document.createElement('div'); piSub.className = 'fp-pi-sub';
  piSub.textContent = 'Hoàn tiền Shopee & TikTok Shop';
  const piBadges = document.createElement('div'); piBadges.className = 'fp-pi-badges';
  const chipShopee = document.createElement('span'); chipShopee.className = 'fp-chip fp-chip-shopee'; chipShopee.textContent = 'Shopee';
  const chipTiktok = document.createElement('span'); chipTiktok.className = 'fp-chip fp-chip-tiktok'; chipTiktok.textContent = 'TikTok';
  const piCta = document.createElement('a'); piCta.className = 'fp-pi-cta';
  piCta.href = PI_ZALO_URL; piCta.target = '_blank'; piCta.rel = 'noopener noreferrer';
  piCta.textContent = 'Quét mã vào nhóm Zalo →';
  piBadges.append(chipShopee, chipTiktok, piCta);
  piInfo.append(piHead, piSub, piBadges);

  const piQrBtn = document.createElement('button'); piQrBtn.type = 'button'; piQrBtn.className = 'fp-pi-qr-btn';
  piQrBtn.title = 'Bấm để phóng to mã QR nhóm Zalo';
  const piQrTag = document.createElement('span'); piQrTag.className = 'fp-pi-qr-tag'; piQrTag.textContent = 'QUÉT ZALO';
  piQrBtn.append(makeZaloQrSvg(), piQrTag);
  piQrBtn.addEventListener('click', openQrModal);
  piBanner.append(piArtWrap, piInfo, piQrBtn);

  const footer = document.createElement('div'); footer.className = 'fp-footer';
  const footerPrefix = document.createTextNode('made by ');
  const footerLink = document.createElement('a');
  footerLink.href = 'https://github.com/kuminhdey/fpt-place-music-player';
  footerLink.target = '_blank';
  footerLink.rel = 'noopener noreferrer';
  footerLink.textContent = 'kuminhdey';
  const footerVer = document.createTextNode(' • v1.3');
  footer.append(footerPrefix, footerLink, footerVer);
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
    if (isExpanding) return;
    isExpanding = true; stopRequested = false; btnExpand.classList.add('busy'); btnExpand.textContent = 'Đang mở...';
    let totalClicked = 0, idleRounds = 0, prevCount = tracks.length;
    try {
      for (let w = 0; w < 10 && !findTargetModal() && !stopRequested; w++) {
        setStatus('Đang chờ modal post nhạc...');
        await sleep(300);
      }
      if (!findTargetModal()) {
        setStatus(`⚠ Chưa thấy modal post nhạc (${TARGET_POST_ID.slice(0, 8)}).`, true, true);
        return;
      }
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

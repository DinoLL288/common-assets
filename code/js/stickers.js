// Stickers everywhere — copied over from the Charlotte- site's sticker
// overlay and adapted: a floating 🎨 palette button, tap a sticker to
// place it on the page, drag it around, drag it to the bin (or tap it
// and hit ✕) to remove it, resize with the corner handle. Emoji stickers
// plus imported image stickers, shared by everyone via /api/stickers.
(function () {
  if (/login\.html$/i.test(location.pathname)) return;
  if (!localStorage.getItem('mug-user')) return;
  if (window.__stickersLoaded) return;
  window.__stickersLoaded = true;

  const user = localStorage.getItem('mug-user') || '';
  const STICKERS = [
  
  ];
  const pageKey = (location.pathname.split('/').pop() || 'index').replace(/\.html$/i, '') || 'index';

  // --- Sticker maker -------------------------------------------------
  // Ported from the Charlotte- site's photo-to-sticker flow, minus the
  // photo storage: you upload an image, the background is cut out in the
  // browser, and the finished sticker joins the shared palette. The
  // original upload never leaves this device. The cutout model is loaded
  // on demand from a CDN (cached by the browser after the first use).
  const CUTOUT_URL = 'https://cdn.jsdelivr.net/npm/@imgly/background-removal@1.5.5/+esm';
  const STICKER_SIZE_STEPS = [512, 384, 256, 192];
  const MAX_STICKER_BASE64 = 700000; // matches /api/stickers import limit
  let cutoutModulePromise = null;
  let paletteStatus = '';
  let importMode = 'add';
  // Calm mode: hide most stickers, keep a random ~35% each time it is
  // turned on or the page reloads. The choice is per device, per load.
  let calmMode = localStorage.getItem('mug-calm-mode') === '1';
  let calmKept = new Set();
  function pickCalm() {
    calmKept = new Set();
    placements.forEach(pl => { if (Math.random() < 0.35) calmKept.add(pl.id); });
  }

  function setPaletteStatus(text) {
    paletteStatus = text || '';
    const el = palette.querySelector('#sticker-status');
    if (el) el.textContent = paletteStatus;
  }

  function fitSize(width, height, maxSide) {
    const w = Math.max(1, Math.round(Number(width) || 0));
    const h = Math.max(1, Math.round(Number(height) || 0));
    const longest = Math.max(w, h);
    if (longest <= maxSide) return { width: w, height: h };
    const scale = maxSide / longest;
    return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
  }

  function drawOnCanvas(source, width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser could not draw that image.');
    ctx.drawImage(source, 0, 0, width, height);
    return canvas;
  }

  function canvasToBlob(canvas, type) {
    return new Promise(resolve => canvas.toBlob(resolve, type));
  }

  async function decodeImage(blob) {
    if (typeof createImageBitmap === 'function') return await createImageBitmap(blob);
    const url = URL.createObjectURL(blob);
    try {
      return await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Could not read that image.'));
        img.src = url;
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function loadCutoutLibrary() {
    if (!cutoutModulePromise) {
      cutoutModulePromise = import(CUTOUT_URL).catch(error => {
        cutoutModulePromise = null;
        throw error;
      });
    }
    return cutoutModulePromise;
  }

  async function cutoutBitmap(bitmap, onStatus) {
    onStatus('Loading the sticker maker…');
    const module = await loadCutoutLibrary();
    const removeBackground = module.default || module.removeBackground;
    if (typeof removeBackground !== 'function') throw new Error('The sticker maker did not load.');
    // The model resizes internally to 1024px; a 512px input is plenty.
    const size = fitSize(bitmap.width, bitmap.height, 512);
    const blob = await canvasToBlob(drawOnCanvas(bitmap, size.width, size.height), 'image/png');
    if (!blob) throw new Error('Could not prepare that image.');
    onStatus('Cutting out the background…');
    const cut = await removeBackground(blob, {
      model: 'isnet_quint8',
      output: { format: 'image/png' },
      progress: (key, current, total) => {
        if (typeof key === 'string' && key.startsWith('compute:')) {
          onStatus('Cutting out the background…');
        } else if (total > 0) {
          onStatus('Loading the sticker maker… ' + Math.round((current / total) * 100) + '%');
        }
      }
    });
    return await decodeImage(cut);
  }

  function encodeSticker(bitmap) {
    for (const maxSide of STICKER_SIZE_STEPS) {
      const size = fitSize(bitmap.width, bitmap.height, maxSide);
      const base64 = drawOnCanvas(bitmap, size.width, size.height).toDataURL('image/png').split(',')[1] || '';
      if (base64 && base64.length <= MAX_STICKER_BASE64) return base64;
    }
    throw new Error('That image is too detailed to make into a sticker. Try a simpler one.');
  }

  async function makeSticker(file, onStatus) {
    onStatus('Reading your image…');
    const original = await decodeImage(file);
    let source = original;
    try {
      source = await cutoutBitmap(original, onStatus);
    } catch (error) {
      // The model may be blocked or offline; the whole image still makes
      // a good sticker, so fall back instead of failing.
      onStatus('Cutout unavailable — using the whole image…');
      source = original;
    }
    try {
      onStatus('Finishing your sticker…');
      return encodeSticker(source);
    } finally {
      try { original?.close?.(); } catch (e) {}
      if (source !== original) { try { source?.close?.(); } catch (e) {} }
    }
  }

  // Plain import: keep the picture exactly as it is (transparent PNGs stay
  // transparent) — no background removal, no upload of the original.
  async function plainSticker(file, onStatus) {
    onStatus('Reading your image…');
    const bitmap = await decodeImage(file);
    try {
      onStatus('Finishing your sticker…');
      return encodeSticker(bitmap);
    } finally {
      try { bitmap?.close?.(); } catch (e) {}
    }
  }

  let placements = [];
  let imports = [];
  let names = {};
  fetch('/api/users').then(r => r.json()).then(j => {
    (Array.isArray(j.users) ? j.users : []).forEach(u => { if (u && u.id) names[u.id] = u.name || u.id; });
    render();
  }).catch(() => {});
  let selectedId = null;

  const style = document.createElement('style');
  style.textContent = `
    #sticker-layer { position:absolute; top:0; left:0; width:100%; min-height:100%; z-index:40; pointer-events:none; overflow:visible; }
    #sticker-layer .placed { position:absolute; font-size:2rem; cursor:grab; user-select:none; -webkit-user-select:none; touch-action:none; filter:drop-shadow(0 2px 4px rgba(0,0,0,.18)); transform:translate(-50%,-50%); pointer-events:auto; line-height:1; }
    #sticker-layer .placed:active { cursor:grabbing; }
    #sticker-layer .placed img { width:48px; height:48px; object-fit:contain; pointer-events:none; }
    #sticker-layer .placed.selected { outline:2px dashed #2a78a8; outline-offset:4px; }
    #sticker-layer .placed .del { position:absolute; top:-14px; right:-14px; width:22px; height:22px; border-radius:50%; border:2px solid #fff; background:#c0392b; color:#fff; font-size:13px; line-height:18px; text-align:center; cursor:pointer; box-shadow:0 2px 6px rgba(0,0,0,.3); pointer-events:auto; padding:0; }
    #sticker-layer .placed .handle { position:absolute; right:-10px; bottom:-10px; width:16px; height:16px; background:#2a78a8; border:2px solid #fff; border-radius:50%; cursor:nwse-resize; box-shadow:0 2px 6px rgba(0,0,0,.3); pointer-events:auto; touch-action:none; }
    #sticker-btn { position:fixed; left:16px; bottom:16px; z-index:999; width:52px; height:52px; border-radius:50%; border:0; background:#2a78a8; color:#fff; font-size:1.4rem; cursor:pointer; box-shadow:0 4px 14px rgba(0,0,0,.25); touch-action:none; }
    #sticker-palette { position:fixed; z-index:999; width:min(280px,calc(100vw - 32px)); max-height:65vh; overflow:auto; background:#fff; border:1px solid #c8dceb; border-radius:14px; padding:12px; box-shadow:0 8px 24px rgba(0,0,0,.2); display:none; }
    #sticker-palette.open { display:block; }
    #sticker-palette h4 { margin:0 0 4px; color:#123a58; }
    #sticker-palette .hint { margin:0 0 10px; font-size:.8rem; color:#52697b; }
    #sticker-palette .pg { display:grid; grid-template-columns:repeat(5,1fr); gap:6px; }
    #sticker-palette .pslot { aspect-ratio:1; border-radius:8px; background:#fff7df; display:grid; place-items:center; font-size:1.2rem; cursor:pointer; border:2px solid #c9a24a; overflow:hidden; padding:0; }
    #sticker-palette .pslot.imported { border-color:#7aa8c4; background:#eaf4fb; }
    #sticker-palette .pslot img { width:100%; height:100%; object-fit:contain; pointer-events:none; }
    #sticker-palette .row { margin-top:10px; display:flex; gap:6px; flex-wrap:wrap; }
    #sticker-palette .row button { min-height:38px; padding:8px 14px; border:1px solid #bfd3e0; border-radius:999px; background:#fff; color:#1f5778; font:inherit; font-weight:600; font-size:.88rem; cursor:pointer; }
    #sticker-palette .row button:hover { background:#e4eff5; }
    #sticker-palette .status { margin:8px 0 0; font-size:.78rem; color:#73591f; min-height:1em; }
    #sticker-bin { position:fixed; left:50%; bottom:18px; transform:translateX(-50%); z-index:998; width:64px; height:64px; border-radius:50%; background:rgba(192,57,43,.92); color:#fff; font-size:1.7rem; display:none; place-items:center; box-shadow:0 6px 18px rgba(0,0,0,.3); pointer-events:none; }
    #sticker-bin.show { display:grid; }
    #sticker-bin.over { background:#e74c3c; transform:translateX(-50%) scale(1.15); }
  `;
  document.head.appendChild(style);

  const layer = document.createElement('div');
  layer.id = 'sticker-layer';
  document.body.appendChild(layer);

  const bin = document.createElement('div');
  bin.id = 'sticker-bin';
  bin.textContent = '🗑️';
  document.body.appendChild(bin);

  const btn = document.createElement('button');
  btn.id = 'sticker-btn';
  btn.type = 'button';
  btn.textContent = '🎨';
  btn.title = 'Stickers';
  btn.setAttribute('aria-label', 'Open stickers');
  document.body.appendChild(btn);

  const palette = document.createElement('div');
  palette.id = 'sticker-palette';
  document.body.appendChild(palette);

  // Remember where the palette button was dragged to.
  try {
    const saved = JSON.parse(localStorage.getItem('sticker-btn-pos') || 'null');
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
      btn.style.left = saved.x + 'px';
      btn.style.top = saved.y + 'px';
      btn.style.bottom = 'auto';
    }
  } catch (e) {}

  async function api(body) {
    const res = await fetch('/api/stickers', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ user, ...body })
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || 'Sticker save failed');
    return json;
  }

  async function load() {
    try {
      const res = await fetch('/api/stickers', { cache: 'no-store' });
      const json = await res.json();
      imports = Array.isArray(json.imports) ? json.imports : [];
      const all = Array.isArray(json.placements) ? json.placements : [];
      placements = all.filter(p => String(p.page || '').replace(/\.html$/i, '') === pageKey);
      if (calmMode) pickCalm();
    } catch (e) { /* keep what's on screen if the load fails */ }
    render();
    renderPalette();
  }

  function findSticker(pl) {
    if (pl.kind === 'image') return imports.find(s => s.id === pl.stickerId);
    return STICKERS.find(s => s.id === pl.stickerId);
  }

  function render() {
    layer.querySelectorAll('.placed').forEach(el => el.remove());
    layer.style.height = Math.max(document.body.scrollHeight, window.innerHeight) + 'px';
    placements.forEach(pl => {
      if (calmMode && !calmKept.has(pl.id)) return;
      const st = findSticker(pl);
      if (!st) return;
      const size = pl.size || 1;
      const el = document.createElement('div');
      el.className = 'placed' + (pl.id === selectedId ? ' selected' : '');
      if (pl.user) el.title = 'Placed by ' + (names[pl.user] || pl.user);
      el.style.left = pl.x + 'px';
      el.style.top = pl.y + 'px';
      if (pl.kind === 'image') {
        const img = document.createElement('img');
        img.src = st.src;
        img.alt = 'sticker';
        img.style.width = (48 * size) + 'px';
        img.style.height = (48 * size) + 'px';
        el.appendChild(img);
      } else {
        el.textContent = st.icon;
        el.style.fontSize = (2 * size) + 'rem';
      }
      if (pl.id === selectedId) {
        const del = document.createElement('button');
        del.className = 'del';
        del.type = 'button';
        del.textContent = '✕';
        del.title = 'Remove this sticker';
        del.setAttribute('aria-label', 'Remove this sticker');
        del.addEventListener('pointerdown', e => e.stopPropagation());
        del.addEventListener('click', async e => {
          e.stopPropagation();
          if (await confirmRemove()) removePlacement(pl.id);
        });
        el.appendChild(del);
        const handle = document.createElement('div');
        handle.className = 'handle';
        handle.addEventListener('pointerdown', e => startResize(e, pl, el));
        el.appendChild(handle);
      }
      el.addEventListener('pointerdown', e => startDrag(e, pl, el));
      el.addEventListener('dblclick', async e => {
        e.stopPropagation();
        if (await confirmRemove()) removePlacement(pl.id);
      });
      layer.appendChild(el);
    });
  }

  async function confirmRemove() {
    if (window.siteDialog) {
      return window.siteDialog.confirm('Remove this sticker?', { title: 'Stickers', confirmText: 'Remove' });
    }
    return false;
  }

  async function removePlacement(id) {
    placements = placements.filter(p => p.id !== id);
    if (selectedId === id) selectedId = null;
    render();
    try {
      const json = await api({ action: 'remove', placementId: id });
      placements = (json.placements || []).filter(p => String(p.page || '').replace(/\.html$/i, '') === pageKey);
      render();
    } catch (e) { load(); }
  }

  function startDrag(e, pl, el) {
    if (e.target.closest('.del') || e.target.closest('.handle')) return;
    e.preventDefault();
    const startX = e.clientX, startY = e.clientY;
    const origX = pl.x, origY = pl.y;
    let moved = false;
    el.setPointerCapture(e.pointerId);

    const onMove = (ev) => {
      const dx = ev.clientX - startX, dy = ev.clientY - startY;
      if (Math.abs(dx) > 6 || Math.abs(dy) > 6) moved = true;
      if (!moved) return;
      el.style.left = (origX + dx) + 'px';
      el.style.top = (origY + dy) + 'px';
      bin.classList.add('show');
      const r = bin.getBoundingClientRect();
      bin.classList.toggle('over', ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom);
    };
    const onUp = async (ev) => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      const overBin = bin.classList.contains('over');
      bin.classList.remove('show', 'over');
      if (!moved) {
        selectedId = selectedId === pl.id ? null : pl.id;
        render();
        return;
      }
      if (overBin) { removePlacement(pl.id); return; }
      pl.x = Math.round(origX + (ev.clientX - startX));
      pl.y = Math.round(origY + (ev.clientY - startY));
      selectedId = pl.id;
      render();
      try { await api({ action: 'move', placementId: pl.id, x: pl.x, y: pl.y, size: pl.size || 1 }); }
      catch (err) { load(); }
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
  }

  function startResize(e, pl, el) {
    e.stopPropagation();
    e.preventDefault();
    const startX = e.clientX, startY = e.clientY;
    const startSize = pl.size || 1;
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const onMove = (ev) => {
      const ns = Math.max(0.4, Math.min(4, startSize + ((ev.clientX - startX) + (ev.clientY - startY)) / 120));
      pl.size = ns;
      const img = el.querySelector('img');
      if (img) { img.style.width = (48 * ns) + 'px'; img.style.height = (48 * ns) + 'px'; }
      else { el.style.fontSize = (2 * ns) + 'rem'; }
    };
    const onUp = async () => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
      try { await api({ action: 'move', placementId: pl.id, x: pl.x, y: pl.y, size: pl.size }); }
      catch (err) { load(); }
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  }

  async function placeSticker(kind, stickerId) {
    const x = Math.round(window.scrollX + window.innerWidth / 2 + (Math.random() * 80 - 40));
    const y = Math.round(window.scrollY + window.innerHeight / 2 + (Math.random() * 80 - 40));
    try {
      const json = await api({ action: 'place', placement: { stickerId, kind, page: pageKey, x, y } });
      if (json.placement) {
        placements.push(json.placement);
        selectedId = json.placement.id;
        render();
      }
    } catch (e) {
      if (window.siteDialog) window.siteDialog.alert(e.message, { title: 'Stickers' });
    }
  }

  function renderPalette() {
    palette.innerHTML = `
      <h4>🎨 Stickers</h4>
      <p class="hint">Tap one to drop it on this page. “Add a sticker” keeps your picture as it is; “Make a sticker” cuts the background out.</p>
      <div class="pg">
        ${STICKERS.map(s => `<button class="pslot" type="button" data-kind="emoji" data-id="${s.id}" title="${s.name}">${s.icon}</button>`).join('')}
        ${imports.map(s => `<button class="pslot imported" type="button" data-kind="image" data-id="${s.id}" title="Imported sticker"><img src="${s.src}" alt="Imported sticker"></button>`).join('')}
      </div>
      <p class="status" id="sticker-status"></p>
      <div class="row">
        <button type="button" id="sticker-calm-btn">${calmMode ? '🧘 Calm mode: on' : '🧘 Calm mode: off'}</button>
      </div>
      <div class="row">
        <button type="button" id="sticker-add-btn">➕ Add a sticker</button>
        <button type="button" id="sticker-make-btn">✂️ Make a sticker</button>
        <button type="button" id="sticker-clear-btn">Empty Da Page </button>
        <input type="file" id="sticker-file" accept="image/*" hidden>
      </div>`;
    setPaletteStatus(paletteStatus);
    palette.querySelectorAll('.pslot').forEach(slot => {
      slot.addEventListener('click', () => placeSticker(slot.dataset.kind, slot.dataset.id));
    });
    const fileInput = palette.querySelector('#sticker-file');
    palette.querySelector('#sticker-calm-btn').addEventListener('click', () => {
      calmMode = !calmMode;
      try { localStorage.setItem('mug-calm-mode', calmMode ? '1' : '0'); } catch {}
      if (calmMode) pickCalm();
      render();
      renderPalette();
    });
    palette.querySelector('#sticker-add-btn').addEventListener('click', () => { importMode = 'add'; fileInput.click(); });
    palette.querySelector('#sticker-make-btn').addEventListener('click', () => { importMode = 'make'; fileInput.click(); });
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      if (!file) return;
      const making = importMode === 'make';
      try {
        const base64 = making ? await makeSticker(file, setPaletteStatus) : await plainSticker(file, setPaletteStatus);
        setPaletteStatus('Saving your sticker…');
        const json = await api({ action: 'import', image: base64 });
        imports = Array.isArray(json.imports) ? json.imports : imports;
        renderPalette();
        setPaletteStatus('Sticker ready — tap it to place it.');
        if (json.sticker) placeSticker('image', json.sticker.id);
      } catch (e) {
        const msg = e.message || (making ? 'Could not make that sticker.' : 'Could not add that sticker.');
        setPaletteStatus(msg);
        if (window.siteDialog) window.siteDialog.alert(msg, { title: 'Stickers' });
      }
    });
    palette.querySelector('#sticker-clear-btn').addEventListener('click', async () => {
      if (!placements.length) return;
      const ok = window.siteDialog
        ? await window.siteDialog.confirm('Remove every sticker on this page?', { title: 'Stickers', confirmText: 'Clear page' })
        : false;
      if (!ok) return;
      placements = [];
      selectedId = null;
      render();
      try { await api({ action: 'clear-page', page: pageKey }); }
      catch (e) { load(); }
    });
  }

  function positionPalette() {
    const r = btn.getBoundingClientRect();
    palette.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 296)) + 'px';
    palette.style.bottom = Math.max(8, window.innerHeight - r.top + 10) + 'px';
    palette.style.top = 'auto';
  }

  // Palette button: tap to open, drag to move it.
  let btnDrag = null;
  btn.addEventListener('pointerdown', e => {
    btnDrag = { x: e.clientX, y: e.clientY, left: btn.offsetLeft, top: btn.offsetTop, moved: false };
    btn.setPointerCapture(e.pointerId);
  });
  btn.addEventListener('pointermove', e => {
    if (!btnDrag) return;
    const dx = e.clientX - btnDrag.x, dy = e.clientY - btnDrag.y;
    if (Math.abs(dx) > 6 || Math.abs(dy) > 6) btnDrag.moved = true;
    if (!btnDrag.moved) return;
    btn.style.left = Math.max(0, Math.min(window.innerWidth - 52, btnDrag.left + dx)) + 'px';
    btn.style.top = Math.max(0, Math.min(window.innerHeight - 52, btnDrag.top + dy)) + 'px';
    btn.style.bottom = 'auto';
    if (palette.classList.contains('open')) positionPalette();
  });
  btn.addEventListener('pointerup', () => {
    if (!btnDrag) return;
    const wasDrag = btnDrag.moved;
    btnDrag = null;
    if (wasDrag) {
      try { localStorage.setItem('sticker-btn-pos', JSON.stringify({ x: btn.offsetLeft, y: btn.offsetTop })); } catch (e) {}
      return;
    }
    palette.classList.toggle('open');
    if (palette.classList.contains('open')) positionPalette();
  });

  document.addEventListener('pointerdown', e => {
    if (palette.classList.contains('open') && !palette.contains(e.target) && e.target !== btn) {
      palette.classList.remove('open');
    }
    if (selectedId && !e.target.closest('.placed')) {
      selectedId = null;
      render();
    }
  });

  load();
})();

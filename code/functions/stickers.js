// Stickers — same idea as the Charlotte- site: a floating palette, tap a
// sticker to place it on the page, drag it around, drag it to the bin (or
// tap it and hit ✕) to remove it. Placements and imported image stickers
// are shared by everyone via data/stickers.json.

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
  });
}

function githubHeaders(token) {
  const headers = { 'Accept': 'application/vnd.github+json', 'User-Agent': 'cf-pages-stickers' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

function decodeContent(content) {
  const binary = atob((content || '').replace(/\s/g, ''));
  const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function encodeContent(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function newId() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

const STORE_PATH = 'data/stickers.json';
const EMOJI_IDS = ['heart', 'star', 'moon', 'music', 'dice', 'camera', 'lock', 'trophy', 'wave', 'fire', 'rainbow', 'question'];

function cleanPage(value) {
  return String(value || '').trim().replace(/\.html$/i, '').slice(0, 60) || 'index';
}

function normalizePlacement(value) {
  if (!value || typeof value !== 'object') return null;
  const stickerId = String(value.stickerId || '').trim().slice(0, 80);
  if (!stickerId) return null;
  const x = Number(value.x), y = Number(value.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const size = Number(value.size);
  return {
    id: typeof value.id === 'string' && value.id ? value.id : newId(),
    stickerId,
    kind: value.kind === 'image' ? 'image' : 'emoji',
    page: cleanPage(value.page),
    x: Math.round(Math.max(0, Math.min(10000, x))),
    y: Math.round(Math.max(0, Math.min(20000, y))),
    size: Number.isFinite(size) ? Math.max(0.4, Math.min(4, size)) : 1,
    user: String(value.user || '').trim().slice(0, 40)
  };
}

function normalizeImport(value) {
  if (!value || typeof value !== 'object') return null;
  const id = String(value.id || '').trim().slice(0, 80);
  const src = String(value.src || '').trim();
  if (!id || !/^stickers\/[a-zA-Z0-9-]+\.png$/.test(src)) return null;
  return { id, src, user: String(value.user || '').trim().slice(0, 40) };
}

async function userName(env, id) {
  if (!id) return '';
  try {
    const url = `https://api.github.com/repos/${env.GITHUB_REPO}/contents/data/users.json?ref=${encodeURIComponent(env.GITHUB_BRANCH || 'main')}`;
    const response = await fetch(url, { headers: githubHeaders(env.GITHUB_TOKEN) });
    if (!response.ok) return id;
    const json = await response.json();
    const data = JSON.parse(decodeContent(json.content));
    const found = (Array.isArray(data.users) ? data.users : []).find(u => u && u.id === id);
    return (found && found.name) || id;
  } catch { return id; }
}

async function getStore(env) {
  const repo = env.GITHUB_REPO;
  const token = env.GITHUB_TOKEN;
  const branch = env.GITHUB_BRANCH || 'main';
  if (!repo || !token) throw new Error('Missing GITHUB_REPO or GITHUB_TOKEN');
  const url = `https://api.github.com/repos/${repo}/contents/${STORE_PATH}?ref=${encodeURIComponent(branch)}`;
  const response = await fetch(url, { headers: githubHeaders(token) });
  if (response.status === 404) return { placements: [], imports: [], sha: null, branch, repo, token };
  if (!response.ok) throw new Error(`GitHub read failed (${response.status})`);
  const json = await response.json();
  let data;
  try { data = JSON.parse(decodeContent(json.content)); } catch { throw new Error(`Could not parse ${STORE_PATH}`); }
  return {
    placements: Array.isArray(data.placements) ? data.placements.map(normalizePlacement).filter(Boolean) : [],
    imports: Array.isArray(data.imports) ? data.imports.map(normalizeImport).filter(Boolean) : [],
    sha: json.sha, branch, repo, token
  };
}

async function saveStore(store, message) {
  const content = encodeContent(JSON.stringify({ placements: store.placements, imports: store.imports }, null, 2) + '\n');
  const body = { message, content, branch: store.branch };
  if (store.sha) body.sha = store.sha;
  const response = await fetch(`https://api.github.com/repos/${store.repo}/contents/${STORE_PATH}`, {
    method: 'PUT',
    headers: { ...githubHeaders(store.token), 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(json.message || 'GitHub API error');
  return json.content?.sha || null;
}

async function putFile(env, path, base64, message) {
  const repo = env.GITHUB_REPO;
  const token = env.GITHUB_TOKEN;
  const branch = env.GITHUB_BRANCH || 'main';
  const url = `https://api.github.com/repos/${repo}/contents/${path}`;
  const existing = await fetch(`${url}?ref=${encodeURIComponent(branch)}`, { headers: githubHeaders(token) });
  const body = { message, content: base64, branch };
  if (existing.ok) {
    const json = await existing.json().catch(() => ({}));
    if (json.sha) body.sha = json.sha;
  }
  const response = await fetch(url, {
    method: 'PUT',
    headers: { ...githubHeaders(token), 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(json.message || 'GitHub API error');
}

export async function onRequestGet(context) {
  try {
    const store = await getStore(context.env);
    return jsonResponse({ placements: store.placements, imports: store.imports });
  } catch (e) {
    return jsonResponse({ placements: [], imports: [], error: e.message }, 500);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  let body;
  try { body = await request.json(); } catch { return jsonResponse({ error: 'Invalid JSON' }, 400); }
  if (!body || typeof body !== 'object') return jsonResponse({ error: 'Invalid request body' }, 400);
  // Two people saving at the same moment used to fail with a version
  // mismatch — re-read the latest file and try the save again instead.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await handlePost(env, body);
    } catch (e) {
      if (!/does not match/i.test(e.message || '') || attempt === 2) {
        return jsonResponse({ error: e.message || 'Internal server error' }, 500);
      }
    }
  }
}

async function handlePost(env, body) {
  try {

    const store = await getStore(env);
    const action = body.action || '';
    const user = String(body.user || '').trim().slice(0, 40);
    const who = await userName(env, user);
    const by = who ? ` (${who})` : '';

    if (action === 'place') {
      const placement = normalizePlacement({ ...(body.placement || {}), user });
      if (!placement) return jsonResponse({ error: 'Invalid placement' }, 400);
      if (placement.kind === 'emoji' && !EMOJI_IDS.includes(placement.stickerId)) {
        return jsonResponse({ error: 'Unknown sticker' }, 400);
      }
      if (placement.kind === 'image' && !store.imports.some(s => s.id === placement.stickerId)) {
        return jsonResponse({ error: 'Unknown sticker' }, 400);
      }
      store.placements.push(placement);
      await saveStore(store, `Place sticker on ${placement.page}${by}`);
      return jsonResponse({ ok: true, placement, placements: store.placements });
    }

    if (action === 'move') {
      const placement = store.placements.find(p => p.id === body.placementId);
      if (!placement) return jsonResponse({ error: 'Sticker not found' }, 404);
      const x = Number(body.x), y = Number(body.y), size = Number(body.size);
      if (Number.isFinite(x)) placement.x = Math.round(Math.max(0, Math.min(10000, x)));
      if (Number.isFinite(y)) placement.y = Math.round(Math.max(0, Math.min(20000, y)));
      if (Number.isFinite(size)) placement.size = Math.max(0.4, Math.min(4, size));
      if (user) placement.user = user;
      await saveStore(store, `Move sticker on ${placement.page}${by}`);
      return jsonResponse({ ok: true, placements: store.placements });
    }

    if (action === 'remove') {
      const index = store.placements.findIndex(p => p.id === body.placementId);
      if (index === -1) return jsonResponse({ error: 'Sticker not found' }, 404);
      const [removed] = store.placements.splice(index, 1);
      await saveStore(store, `Remove sticker from ${removed.page}${by}`);
      return jsonResponse({ ok: true, placements: store.placements });
    }

    if (action === 'clear-page') {
      const page = cleanPage(body.page);
      store.placements = store.placements.filter(p => p.page !== page);
      await saveStore(store, `Clear stickers from ${page}${by}`);
      return jsonResponse({ ok: true, placements: store.placements });
    }

    if (action === 'import') {
      const image = String(body.image || '');
      if (!/^[A-Za-z0-9+/=]+$/.test(image) || image.length > 700000) {
        return jsonResponse({ error: 'Image too big — try a smaller one' }, 400);
      }
      const id = newId();
      const src = `stickers/${id}.png`;
      await putFile(env, src, image, `Add imported sticker image${by}`);
      const imported = { id, src, user };
      store.imports.push(imported);
      await saveStore(store, `Add imported sticker${by}`);
      return jsonResponse({ ok: true, sticker: imported, imports: store.imports });
    }

    return jsonResponse({ error: 'Unknown action' }, 400);
  } catch (e) {
    throw e;
  }
}

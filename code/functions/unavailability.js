function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
  });
}

function githubHeaders(token) {
  const headers = { 'Accept': 'application/vnd.github+json', 'User-Agent': 'cf-pages-unavailability' };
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

function isValidDate(value) {
  if (typeof value !== 'string') return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function cleanUser(value) {
  return String(value || '').trim().slice(0, 40);
}

const STORE_PATH = 'data/unavailability.json';

function normalizeEntry(value) {
  if (!value || typeof value !== 'object') return null;
  const user = cleanUser(value.user);
  const date = typeof value.date === 'string' ? value.date : '';
  if (!user || !isValidDate(date)) return null;
  return {
    id: typeof value.id === 'string' && value.id ? value.id : newId(),
    user,
    date
  };
}

async function getStore(env) {
  const repo = env.GITHUB_REPO;
  const token = env.GITHUB_TOKEN;
  const branch = env.GITHUB_BRANCH || 'main';
  if (!repo || !token) throw new Error('Missing GITHUB_REPO or GITHUB_TOKEN');
  const url = `https://api.github.com/repos/${repo}/contents/${STORE_PATH}?ref=${encodeURIComponent(branch)}`;
  const response = await fetch(url, { headers: githubHeaders(token) });
  if (response.status === 404) return { entries: [], sha: null, branch, repo, token };
  if (!response.ok) throw new Error(`GitHub read failed (${response.status})`);
  const json = await response.json();
  let data;
  try { data = JSON.parse(decodeContent(json.content)); } catch { throw new Error(`Could not parse ${STORE_PATH}`); }
  const entries = Array.isArray(data.entries) ? data.entries.map(normalizeEntry).filter(Boolean) : [];
  return { entries, sha: json.sha, branch, repo, token };
}

async function saveStore(store, message) {
  const content = encodeContent(JSON.stringify({ entries: store.entries }, null, 2) + '\n');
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

export async function onRequestGet(context) {
  try {
    const store = await getStore(context.env);
    return jsonResponse({ entries: store.entries });
  } catch (e) {
    return jsonResponse({ entries: [], error: e.message }, 500);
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

    if (action === 'add') {
      const user = cleanUser(body.user);
      const date = String(body.date || '').trim();
      if (!user) return jsonResponse({ error: 'User required' }, 400);
      if (!isValidDate(date)) return jsonResponse({ error: 'Valid date required (YYYY-MM-DD)' }, 400);
      const existing = store.entries.find(v => v.user === user && v.date === date);
      if (existing) return jsonResponse({ ok: true, entries: store.entries, entry: existing });
      const entry = { id: newId(), user, date };
      store.entries.push(entry);
      await saveStore(store, `Mark ${user} unavailable on ${date}`);
      return jsonResponse({ ok: true, entries: store.entries, entry });
    }

    if (action === 'remove') {
      const index = store.entries.findIndex(v => v && v.id === body.id);
      if (index === -1) return jsonResponse({ error: 'Entry not found' }, 404);
      const [removed] = store.entries.splice(index, 1);
      await saveStore(store, `Remove unavailability for ${removed.user} on ${removed.date}`);
      return jsonResponse({ ok: true, entries: store.entries });
    }

    return jsonResponse({ error: 'Unknown action' }, 400);
  } catch (e) {
    throw e;
  }
}

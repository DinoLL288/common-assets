function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
  });
}

function githubHeaders(token) {
  const headers = { 'Accept': 'application/vnd.github+json', 'User-Agent': 'cf-pages-calendar' };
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

function normalizeTime(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
  if (!m) return '';
  const h = Number(m[1]), min = Number(m[2]);
  if (h > 23 || min > 59) return '';
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

function cleanText(value, max) {
  return String(value || '').trim().slice(0, max);
}

const STORE_PATH = 'data/calendar.json';
const REPEATS = ['2days', '3days', '4days', 'weekly', 'fortnightly', 'monthly', 'yearly'];

function cleanRepeat(body, date) {
  const repeat = REPEATS.includes(body.repeat) ? body.repeat : '';
  let repeatUntil = repeat && isValidDate(body.repeatUntil) ? body.repeatUntil : '';
  if (repeatUntil && repeatUntil < date) repeatUntil = '';
  return { repeat, repeatUntil };
}

function normalizeEvent(ev) {
  if (!ev || typeof ev !== 'object') return null;
  const title = cleanText(ev.title, 120);
  const date = typeof ev.date === 'string' ? ev.date : '';
  if (!title || !isValidDate(date)) return null;
  return {
    id: typeof ev.id === 'string' && ev.id ? ev.id : newId(),
    title,
    date,
    startTime: normalizeTime(ev.startTime || ev.time),
    endTime: normalizeTime(ev.endTime),
    notes: cleanText(ev.notes, 200),
    addedBy: cleanText(ev.addedBy, 40),
    ...cleanRepeat(ev, date)
  };
}

async function getStore(env) {
  const repo = env.GITHUB_REPO;
  const token = env.GITHUB_TOKEN;
  const branch = env.GITHUB_BRANCH || 'main';
  if (!repo || !token) throw new Error('Missing GITHUB_REPO or GITHUB_TOKEN');
  const url = `https://api.github.com/repos/${repo}/contents/${STORE_PATH}?ref=${encodeURIComponent(branch)}`;
  const response = await fetch(url, { headers: githubHeaders(token) });
  if (response.status === 404) return { events: [], sha: null, branch, repo, token };
  if (!response.ok) throw new Error(`GitHub read failed (${response.status})`);
  const json = await response.json();
  let data;
  try { data = JSON.parse(decodeContent(json.content)); } catch { throw new Error(`Could not parse ${STORE_PATH}`); }
  const events = Array.isArray(data.events) ? data.events.map(normalizeEvent).filter(Boolean) : [];
  return { events, sha: json.sha, branch, repo, token };
}

async function saveStore(store, message) {
  const content = encodeContent(JSON.stringify({ events: store.events }, null, 2) + '\n');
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
    return jsonResponse({ events: store.events });
  } catch (e) {
    return jsonResponse({ events: [], error: e.message }, 500);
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
      const title = cleanText(body.title, 120);
      const date = String(body.date || '').trim();
      if (!title) return jsonResponse({ error: 'Title required' }, 400);
      if (!isValidDate(date)) return jsonResponse({ error: 'Valid date required (YYYY-MM-DD)' }, 400);
      const startTime = normalizeTime(body.startTime || body.time);
      const endTime = normalizeTime(body.endTime);
      if (startTime && endTime && endTime <= startTime) return jsonResponse({ error: 'End time must be after start time' }, 400);
      const event = { id: newId(), title, date, startTime, endTime, notes: cleanText(body.notes, 200), addedBy: cleanText(body.addedBy, 40), ...cleanRepeat(body, date) };
      store.events.push(event);
      await saveStore(store, `Add calendar event: ${title} (${date})`);
      return jsonResponse({ ok: true, events: store.events, event });
    }

    if (action === 'update') {
      const ev = store.events.find(v => v && v.id === body.id);
      if (!ev) return jsonResponse({ error: 'Event not found' }, 404);
      const title = cleanText(body.title, 120);
      const date = String(body.date || '').trim();
      if (!title) return jsonResponse({ error: 'Title required' }, 400);
      if (!isValidDate(date)) return jsonResponse({ error: 'Valid date required (YYYY-MM-DD)' }, 400);
      const startTime = normalizeTime(body.startTime || body.time);
      const endTime = normalizeTime(body.endTime);
      if (startTime && endTime && endTime <= startTime) return jsonResponse({ error: 'End time must be after start time' }, 400);
      ev.title = title;
      ev.date = date;
      ev.startTime = startTime;
      ev.endTime = endTime;
      ev.notes = cleanText(body.notes, 200);
      Object.assign(ev, cleanRepeat(body, date));
      await saveStore(store, `Update calendar event: ${title} (${date})`);
      return jsonResponse({ ok: true, events: store.events, event: ev });
    }

    if (action === 'remove') {
      const index = store.events.findIndex(v => v && v.id === body.id);
      if (index === -1) return jsonResponse({ error: 'Event not found' }, 404);
      const [removed] = store.events.splice(index, 1);
      await saveStore(store, `Remove calendar event: ${removed.title}`);
      return jsonResponse({ ok: true, events: store.events });
    }

    return jsonResponse({ error: 'Unknown action' }, 400);
  } catch (e) {
    throw e;
  }
}

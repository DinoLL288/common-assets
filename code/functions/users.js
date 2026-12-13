function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
  });
}

function githubHeaders(token) {
  const headers = { 'Accept': 'application/vnd.github+json', 'User-Agent': 'cf-pages-users' };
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

function cleanName(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').slice(0, 30);
}

const STORE_PATH = 'data/users.json';
const AVATARS = ['🦊','🐼','🐸','🦉','🐙','🦄','🐢','🦋','🌸','⭐','🍓','🍕','🎮','🎧','⚽','🚀','🌈','🔥','💎','🎸','🐱','🐶','🦁','🐨'];
const COLORS = ['#4aa8e0', '#f28bb4', '#9b7ede', '#5cb87a', '#f2994a', '#e05a5a', '#c9a24a', '#3fb8af'];
const THEMES = ['default', 'black-blue', 'black-white', 'custom'];
// Every colour a saved custom theme must carry (all plain 6-digit hex).
const THEME_COLOR_KEYS = [
  'bg', 'bgDeep', 'surface', 'surfaceSoft', 'ink', 'inkSoft', 'inkFaint',
  'line', 'lineStrong', 'accent', 'accentInk', 'accentSoft', 'onAccent',
  'danger', 'dangerSoft', 'ok', 'okSoft'
];

function cleanTheme(value) {
  if (!value || typeof value !== 'object') return null;
  const out = {};
  for (const key of THEME_COLOR_KEYS) {
    const color = value[key];
    if (typeof color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(color)) return null;
    out[key] = color.toLowerCase();
  }
  return out;
}
const DEFAULT_USERS = [
  { id: 'u1', name: 'Luke', avatar: '🦊', color: '#4aa8e0', theme: 'default' },
  { id: 'u2', name: 'Charlotte', avatar: '🌸', color: '#f28bb4', theme: 'default' },
  { id: 'u6', name: 'Isabella', avatar: '🦋', color: '#9b7ede', theme: 'default' },
  { id: 'u3', name: 'Alex', avatar: '🎮', color: '#5cb87a', theme: 'default' },
  { id: 'u4', name: 'Leo', avatar: '🦁', color: '#f2994a', theme: 'default' },
  { id: 'u5', name: 'William', avatar: '🚀', color: '#3fb8af', theme: 'default' },
  { id: 'u7', name: 'Landon', avatar: '🌊', color: '#4aa8e0', theme: 'default' },
  { id: 'u8', name: 'Oliver', avatar: '🎲', color: '#5cb87a', theme: 'default' },
  { id: 'u9', name: 'Austin', avatar: '🔥', color: '#f2994a', theme: 'default' }
];

function normalizeUser(value) {
  if (!value || typeof value !== 'object') return null;
  const id = typeof value.id === 'string' && value.id ? value.id : '';
  const name = cleanName(value.name);
  if (!id || !name) return null;
  let theme = THEMES.includes(value.theme) ? value.theme : 'default';
  const customTheme = cleanTheme(value.customTheme);
  // A custom theme with no valid palette falls back to the default look.
  if (theme === 'custom' && !customTheme) theme = 'default';
  const user = {
    id,
    name,
    avatar: AVATARS.includes(value.avatar) ? value.avatar : '⭐',
    color: COLORS.includes(value.color) ? value.color : COLORS[0],
    avatarImage: typeof value.avatarImage === 'string' && /^avatars\/u\d+\.jpg(\?v=\d+)?$/.test(value.avatarImage) ? value.avatarImage : '',
    theme
  };
  // Keep the palette even while a built-in theme is active, so switching
  // back to "Make your own" restores what they built.
  if (customTheme) user.customTheme = customTheme;
  return user;
}

async function getStore(env) {
  const repo = env.GITHUB_REPO;
  const token = env.GITHUB_TOKEN;
  const branch = env.GITHUB_BRANCH || 'main';
  if (!repo || !token) throw new Error('Missing GITHUB_REPO or GITHUB_TOKEN');
  const url = `https://api.github.com/repos/${repo}/contents/${STORE_PATH}?ref=${encodeURIComponent(branch)}`;
  const response = await fetch(url, { headers: githubHeaders(token) });
  if (response.status === 404) return { users: DEFAULT_USERS.map(u => ({ ...u })), sha: null, branch, repo, token };
  if (!response.ok) throw new Error(`GitHub read failed (${response.status})`);
  const json = await response.json();
  let data;
  try { data = JSON.parse(decodeContent(json.content)); } catch { throw new Error(`Could not parse ${STORE_PATH}`); }
  const users = Array.isArray(data.users) ? data.users.map(normalizeUser).filter(Boolean) : [];
  return { users: users.length ? users : DEFAULT_USERS.map(u => ({ ...u })), sha: json.sha, branch, repo, token };
}

async function saveStore(store, message) {
  const content = encodeContent(JSON.stringify({ users: store.users }, null, 2) + '\n');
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
    return jsonResponse({ users: store.users });
  } catch (e) {
    return jsonResponse({ users: [], error: e.message }, 500);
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

    if (action === 'rename') {
      const user = store.users.find(v => v && v.id === body.id);
      if (!user) return jsonResponse({ error: 'Account not found' }, 404);
      const name = cleanName(body.name);
      if (!name) return jsonResponse({ error: 'Name required' }, 400);
      user.name = name;
      await saveStore(store, `Rename account ${user.id} to ${name}`);
      return jsonResponse({ ok: true, users: store.users });
    }

    if (action === 'avatar') {
      const user = store.users.find(v => v && v.id === body.id);
      if (!user) return jsonResponse({ error: 'Account not found' }, 404);
      if (!AVATARS.includes(body.avatar)) return jsonResponse({ error: 'Pick a profile picture from the options' }, 400);
      if (!COLORS.includes(body.color)) return jsonResponse({ error: 'Pick a colour from the options' }, 400);
      user.avatar = body.avatar;
      user.color = body.color;
      await saveStore(store, `Change ${user.name}'s profile picture`);
      return jsonResponse({ ok: true, users: store.users });
    }

    if (action === 'avatar-image') {
      const user = store.users.find(v => v && v.id === body.id);
      if (!user) return jsonResponse({ error: 'Account not found' }, 404);
      const image = String(body.image || '');
      if (!/^[A-Za-z0-9+/=]+$/.test(image) || image.length > 700000) {
        return jsonResponse({ error: 'Image too big — try a smaller one' }, 400);
      }
      const path = `avatars/${user.id}.jpg`;
      const url = `https://api.github.com/repos/${store.repo}/contents/${path}`;
      const existing = await fetch(`${url}?ref=${encodeURIComponent(store.branch)}`, { headers: githubHeaders(store.token) });
      const putBody = { message: `Update ${user.name}'s profile picture`, content: image, branch: store.branch };
      if (existing.ok) {
        const existingJson = await existing.json().catch(() => ({}));
        if (existingJson.sha) putBody.sha = existingJson.sha;
      }
      const response = await fetch(url, {
        method: 'PUT',
        headers: { ...githubHeaders(store.token), 'content-type': 'application/json' },
        body: JSON.stringify(putBody)
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(json.message || 'GitHub API error');
      user.avatarImage = `${path}?v=${Date.now()}`;
      await saveStore(store, `Set ${user.name}'s profile picture`);
      return jsonResponse({ ok: true, users: store.users });
    }

    if (action === 'avatar-image-remove') {
      const user = store.users.find(v => v && v.id === body.id);
      if (!user) return jsonResponse({ error: 'Account not found' }, 404);
      user.avatarImage = '';
      await saveStore(store, `Remove ${user.name}'s profile picture`);
      return jsonResponse({ ok: true, users: store.users });
    }

    if (action === 'theme') {
      const user = store.users.find(v => v && v.id === body.id);
      if (!user) return jsonResponse({ error: 'Account not found' }, 404);
      if (!THEMES.includes(body.theme)) return jsonResponse({ error: 'Pick a theme from the options' }, 400);
      if (body.theme === 'custom') {
        const customTheme = cleanTheme(body.customTheme);
        if (!customTheme) return jsonResponse({ error: 'That custom theme is missing some colours' }, 400);
        user.customTheme = customTheme;
      }
      user.theme = body.theme;
      const actor = store.users.find(v => v && v.id === body.by);
      const by = actor && actor.id !== user.id ? ` (${actor.name})` : '';
      const message = body.theme === 'custom'
        ? `Set ${user.name}'s custom theme${by}`
        : `Set ${user.name}'s theme to ${body.theme}${by}`;
      await saveStore(store, message);
      return jsonResponse({ ok: true, users: store.users });
    }

    return jsonResponse({ error: 'Unknown action' }, 400);
  } catch (e) {
    throw e;
  }
}

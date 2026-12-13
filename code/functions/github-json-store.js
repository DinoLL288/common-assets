// Shared helper: read/write one JSON file in a GitHub repo through the
// contents API, with a retry when someone else saved first. This is the
// pattern both the Charlotte- site and The Mildly Unbalanced Group site
// use — no database, the repo itself is the store.
//
// Drop this next to your endpoint and import { getStore, saveStore }.
//
// Env vars the endpoint needs (Cloudflare Pages secrets):
//   GITHUB_REPO   e.g. DinoLL288/my-site
//   GITHUB_TOKEN  classic token, public_repo scope is enough for public repos
//   GITHUB_BRANCH e.g. main

export function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
  });
}

function githubHeaders(token) {
  const headers = { 'Accept': 'application/vnd.github+json', 'User-Agent': 'cf-pages' };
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

export function newId() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

// Reads data/<name>.json. Returns { data, sha, branch, repo, token }.
// data is {} when the file does not exist yet.
export async function getStore(env, name) {
  const repo = env.GITHUB_REPO;
  const token = env.GITHUB_TOKEN;
  const branch = env.GITHUB_BRANCH || 'main';
  if (!repo || !token) throw new Error('Missing GITHUB_REPO or GITHUB_TOKEN');
  const path = `data/${name}.json`;
  const url = `https://api.github.com/repos/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`;
  const response = await fetch(url, { headers: githubHeaders(token) });
  if (response.status === 404) return { data: {}, sha: null, branch, repo, token, path };
  if (!response.ok) throw new Error(`GitHub read failed (${response.status})`);
  const json = await response.json();
  let data;
  try { data = JSON.parse(decodeContent(json.content)); }
  catch { throw new Error(`Could not parse ${path}`); }
  return { data, sha: json.sha, branch, repo, token, path };
}

// Writes the store back. Throws "does not match" when someone else saved
// first — catch that and retry (see withRetry below).
export async function saveStore(store, message) {
  const content = encodeContent(JSON.stringify(store.data, null, 2) + '\n');
  const body = { message, content, branch: store.branch };
  if (store.sha) body.sha = store.sha;
  const response = await fetch(`https://api.github.com/repos/${store.repo}/contents/${store.path}`, {
    method: 'PUT',
    headers: { ...githubHeaders(store.token), 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(json.message || 'GitHub API error');
  return json.content?.sha || null;
}

// Run a POST handler with up to 3 tries. On a version clash it re-reads
// the latest file and re-applies the change, so the other person's save
// is kept instead of overwritten.
export async function withRetry(env, handler) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await handler(env);
    } catch (e) {
      if (!/does not match/i.test(e.message || '') || attempt === 2) throw e;
    }
  }
}

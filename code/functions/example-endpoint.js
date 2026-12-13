// Example endpoint built on github-json-store.js: a simple list with
// add / toggle / remove. Copy it, rename the store, change the shape.
//
// File: functions/api/my-list.js  ->  lives at /api/my-list

import { jsonResponse, getStore, saveStore, withRetry, newId } from './github-json-store.js';

function cleanText(value) {
  return String(value || '').trim().slice(0, 200);
}

export async function onRequestGet(context) {
  try {
    const store = await getStore(context.env, 'my-list');
    const items = Array.isArray(store.data.items) ? store.data.items : [];
    return jsonResponse({ items });
  } catch (e) {
    return jsonResponse({ items: [], error: e.message }, 500);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  let body;
  try { body = await request.json(); } catch { return jsonResponse({ error: 'Invalid JSON' }, 400); }
  try {
    return await withRetry(env, () => handlePost(env, body));
  } catch (e) {
    return jsonResponse({ error: e.message || 'Internal server error' }, 500);
  }
}

async function handlePost(env, body) {
  const store = await getStore(env, 'my-list');
  const items = Array.isArray(store.data.items) ? store.data.items : [];
  store.data = { items };
  const action = body.action || '';

  if (action === 'add') {
    const text = cleanText(body.text);
    if (!text) return jsonResponse({ error: 'Text required' }, 400);
    const item = { id: newId(), text, done: false, addedBy: String(body.addedBy || '').slice(0, 40) };
    items.push(item);
    await saveStore(store, `Add list item: ${text}`);
    return jsonResponse({ ok: true, items });
  }

  if (action === 'toggle') {
    const item = items.find(v => v && v.id === body.id);
    if (!item) return jsonResponse({ error: 'Item not found' }, 404);
    item.done = body.done === true;
    await saveStore(store, `${item.done ? 'Tick' : 'Untick'} list item: ${item.text}`);
    return jsonResponse({ ok: true, items });
  }

  if (action === 'remove') {
    const index = items.findIndex(v => v && v.id === body.id);
    if (index === -1) return jsonResponse({ error: 'Item not found' }, 404);
    const [removed] = items.splice(index, 1);
    await saveStore(store, `Remove list item: ${removed.text}`);
    return jsonResponse({ ok: true, items });
  }

  return jsonResponse({ error: 'Unknown action' }, 400);
}

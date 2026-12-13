// Calendar sync feed (.ics) — subscribe from Google Calendar / Apple Calendar.
// Protected by a private token: /api/calendar-feed.ics?token=<FEED_TOKEN>
// Site times are Australia/Perth wall times (UTC+08:00, no DST), so timed
// entries are converted to absolute UTC; date-only entries stay all-day.

function githubHeaders(token) {
  const headers = { 'Accept': 'application/vnd.github+json', 'User-Agent': 'cf-pages-calendar-feed' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

function decodeContent(content) {
  const binary = atob((content || '').replace(/\s/g, ''));
  const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

async function readJson(env, path, fallback) {
  const repo = env.GITHUB_REPO;
  const token = env.GITHUB_TOKEN;
  const branch = env.GITHUB_BRANCH || 'main';
  if (!repo || !token) return fallback;
  const url = `https://api.github.com/repos/${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`;
  const response = await fetch(url, { headers: githubHeaders(token) });
  if (!response.ok) return fallback;
  const json = await response.json().catch(() => null);
  if (!json || !json.content) return fallback;
  try { return JSON.parse(decodeContent(json.content)); } catch { return fallback; }
}

function escapeIcs(text) {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function isValidDate(value) {
  if (typeof value !== 'string') return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return dt.getUTCFullYear() === Number(m[1]) && dt.getUTCMonth() === Number(m[2]) - 1 && dt.getUTCDate() === Number(m[3]);
}

function normalizeTime(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value || '').trim());
  if (!m) return '';
  const h = Number(m[1]), min = Number(m[2]);
  if (h > 23 || min > 59) return '';
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

const PERTH_OFFSET_MIN = 8 * 60;

function toUtcIcs(date, time) {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, min] = time.split(':').map(Number);
  const utc = new Date(Date.UTC(y, mo - 1, d, h, min) - PERTH_OFFSET_MIN * 60000);
  return utc.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function addMinutesIcs(date, time, minutes) {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, min] = time.split(':').map(Number);
  const utc = new Date(Date.UTC(y, mo - 1, d, h, min + minutes) - PERTH_OFFSET_MIN * 60000);
  return utc.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function nextDay(date) {
  const [y, mo, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d + 1));
  return dt.toISOString().slice(0, 10).replace(/-/g, '');
}

function vevent(lines, { uid, stamp, title, date, startTime, endTime, description, repeat, repeatUntil }) {
  lines.push('BEGIN:VEVENT', `UID:${uid}@the-midely-unbalanced-group`, `DTSTAMP:${stamp}`);
  if (startTime) {
    lines.push(`DTSTART:${toUtcIcs(date, startTime)}`);
    lines.push(`DTEND:${endTime ? toUtcIcs(date, endTime) : addMinutesIcs(date, startTime, 60)}`);
  } else {
    lines.push(`DTSTART;VALUE=DATE:${date.replace(/-/g, '')}`);
    lines.push(`DTEND;VALUE=DATE:${nextDay(date)}`);
  }
  const RRULES = { '2days': 'FREQ=DAILY;INTERVAL=2', '3days': 'FREQ=DAILY;INTERVAL=3', '4days': 'FREQ=DAILY;INTERVAL=4', weekly: 'FREQ=WEEKLY', fortnightly: 'FREQ=WEEKLY;INTERVAL=2', monthly: 'FREQ=MONTHLY', yearly: 'FREQ=YEARLY' };
  if (RRULES[repeat]) {
    let rule = RRULES[repeat];
    if (isValidDate(repeatUntil)) rule += `;UNTIL=${startTime ? toUtcIcs(repeatUntil, '23:59') : repeatUntil.replace(/-/g, '')}`;
    lines.push(`RRULE:${rule}`);
  }
  lines.push(`SUMMARY:${escapeIcs(title)}`);
  if (description) lines.push(`DESCRIPTION:${escapeIcs(description)}`);
  lines.push('END:VEVENT');
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const token = new URL(request.url).searchParams.get('token') || '';
  if (!env.FEED_TOKEN || token !== env.FEED_TOKEN) {
    return new Response('Not found', { status: 404 });
  }

  const [calendar, todos, unavailability, usersData] = await Promise.all([
    readJson(env, 'data/calendar.json', { events: [] }),
    readJson(env, 'data/todo-list.json', { items: [] }),
    readJson(env, 'data/unavailability.json', { entries: [] }),
    readJson(env, 'data/users.json', { users: [] })
  ]);

  const names = {};
  for (const u of Array.isArray(usersData.users) ? usersData.users : []) {
    if (u && u.id) names[u.id] = u.name || u.id;
  }
  const nameOf = (id) => names[id] || id || '';

  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//The Mildly Unbalanced Group//Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:The Mildly Unbalanced Group',
    'X-WR-TIMEZONE:Australia/Perth',
    'REFRESH-INTERVAL;VALUE=DURATION:PT15M',
    'X-PUBLISHED-TTL:PT15M'
  ];

  for (const ev of Array.isArray(calendar.events) ? calendar.events : []) {
    if (!ev || !ev.title || !isValidDate(ev.date)) continue;
    vevent(lines, {
      uid: `event-${ev.id || ev.date + '-' + ev.title}`,
      stamp,
      title: ev.title,
      repeat: ev.repeat,
      repeatUntil: ev.repeatUntil,
      date: ev.date,
      startTime: normalizeTime(ev.startTime || ev.time),
      endTime: normalizeTime(ev.endTime),
      description: [ev.notes, ev.addedBy ? `Added by ${nameOf(ev.addedBy)}` : ''].filter(Boolean).join('\n')
    });
  }

  for (const todo of Array.isArray(todos.items) ? todos.items : []) {
    if (!todo || !todo.text || todo.done || !isValidDate(todo.date)) continue;
    vevent(lines, {
      uid: `todo-${todo.id || todo.date + '-' + todo.text}`,
      stamp,
      title: `✅ ${todo.text}`,
      date: todo.date,
      startTime: normalizeTime(todo.startTime),
      endTime: normalizeTime(todo.endTime),
      description: todo.addedBy ? `To-do added by ${nameOf(todo.addedBy)}` : 'To-do'
    });
  }

  for (const entry of Array.isArray(unavailability.entries) ? unavailability.entries : []) {
    if (!entry || !entry.user || !isValidDate(entry.date)) continue;
    vevent(lines, {
      uid: `unavail-${entry.id || entry.user + '-' + entry.date}`,
      stamp,
      title: `🚫 ${nameOf(entry.user)} unavailable`,
      date: entry.date,
      startTime: '',
      endTime: '',
      description: ''
    });
  }

  lines.push('END:VCALENDAR');

  return new Response(lines.join('\r\n') + '\r\n', {
    headers: {
      'content-type': 'text/calendar; charset=utf-8',
      'cache-control': 'private, no-store',
      'content-disposition': 'inline; filename="mildly-unbalanced.ics"',
      'x-content-type-options': 'nosniff'
    }
  });
}

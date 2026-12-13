// Recent activity for the group, read from the repo's commit history —
// every save on the site commits to GitHub, so the history is the log.
export async function onRequestGet(context) {
  const { env } = context;
  const repo = env.GITHUB_REPO;
  const token = env.GITHUB_TOKEN;
  if (!repo || !token) {
    return new Response(JSON.stringify({ entries: [], error: 'Activity not set up yet' }), {
      status: 500, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
    });
  }
  const url = `https://api.github.com/repos/${repo}/commits?per_page=40`;
  const response = await fetch(url, {
    headers: { 'Accept': 'application/vnd.github+json', 'User-Agent': 'cf-pages-activity', 'Authorization': `Bearer ${token}` }
  });
  if (!response.ok) {
    return new Response(JSON.stringify({ entries: [], error: `GitHub history failed (${response.status})` }), {
      status: 500, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
    });
  }
  const commits = await response.json();
  // Only things people did on the site — not behind-the-scenes fixes.
  const SITE_ACTIONS = /^(Place sticker|Move sticker|Remove sticker|Clear stickers|Add imported sticker image|Add imported sticker|Add calendar event|Update calendar event|Remove calendar event|Add bucket list item|Remove bucket list item|Tick bucket list item|Untick bucket list item|Add to-do item|Add suggestion|Accept suggestion|Dismiss suggestion|Reopen suggestion|Build suggestion|Remove suggestion|Remove to-do item|Tick to-do item|Untick to-do item|Set .*'?s (profile picture|theme)|Change .*'?s profile picture|Remove .*'?s profile picture|Rename account|Mark .* unavailable|Remove unavailability)/;
  const entries = (Array.isArray(commits) ? commits : [])
    .filter(c => SITE_ACTIONS.test(String((c.commit && c.commit.message) || '').split('\n')[0]))
    .map(c => ({
    sha: (c.sha || '').slice(0, 7),
    message: String((c.commit && c.commit.message) || '').split('\n')[0].slice(0, 200),
    author: (c.author && c.author.login) || (c.commit && c.commit.author && c.commit.author.name) || 'someone',
    date: (c.commit && c.commit.author && c.commit.author.date) || ''
  }));
  return new Response(JSON.stringify({ entries }), {
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
  });
}

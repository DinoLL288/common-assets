# Common assets

Shared bits I reuse across my sites and accounts — one place to keep them
instead of copying them into every repo.

## What's in here

| Folder | What's in it |
| --- | --- |
| `stickers/` | Image stickers anyone can drop onto a site (the imported ones from the group site, to start with) |
| `avatars/` | Profile pictures (Luke's, Iz's, Alex's, Leo's, and a secret one) |
| `themes/` | Saved custom themes (one JSON file per theme — Luke's, Iz's and Alex's real ones from the group site) |
| `code/js/` | Reusable browser code — `dialog.js` is the custom popup (alert/confirm/prompt/choice) used on both sites |
| `code/functions/` | Reusable Cloudflare Pages Functions code — the GitHub-JSON store helper and a copy-paste list endpoint |

## Code

The pattern behind both sites: no database, the repo itself is the store.
Lists and calendars live as JSON files in `data/`, and Cloudflare Pages
Functions read and write them through the GitHub contents API.

- `code/functions/github-json-store.js` — `getStore` / `saveStore` /
  `withRetry`. Read a `data/<name>.json` file, write it back, and retry
  automatically when someone else saved first so nobody's change is lost.
  Needs `GITHUB_REPO`, `GITHUB_TOKEN` and `GITHUB_BRANCH` as Cloudflare
  secrets. Import it from any endpoint.
- `code/functions/example-endpoint.js` — a whole list endpoint (add /
  toggle / remove) built on the helper. Copy it, rename the store, change
  the item shape, and it works.
- `code/js/dialog.js` — the custom popup both sites use instead of
  `window.prompt`. Include it with `<script src="dialog.js"></script>`,
  then call `siteDialog.alert/confirm/prompt/choice(...)`.
- `code/js/stickers.js` — the whole sticker overlay: floating palette,
  drag to move, resize, bin to delete, imported image stickers, and
  🧘 Calm mode (keeps a random 35% visible).
- `code/js/site-helpers.js` — the tiny bits every page needs: `$`, `esc`,
  the `api` fetch wrapper, and `formatWhen` ("5m ago").
- `code/js/roster-scan.js` + `roster-scan-ui.js` — the work roster
  scanner: reads a roster screenshot in the browser and pulls the shifts
  out of it for the calendar. Everything happens on the device — the
  screenshot is never uploaded or saved anywhere (`roster-scan.test.mjs`
  is its test).
- `code/functions/activity.js` — the "who did what" feed: reads the
  repo's commit history and keeps only things people did on the site.
- `code/functions/calendar-feed.js` — the private .ics calendar feed
  (events + dated to-dos + unavailability, Perth times to UTC).
- `code/functions/users.js` — the no-password accounts system: 9 tap-to-
  sign-in accounts with profile pictures, renames and per-account themes.
- `code/functions/calendar.js` — the shared calendar: events with start
  and end times, repeats (every 2/3/4 days, weekly, fortnightly, monthly,
  yearly), and who added each event.
- `code/functions/unavailability.js` — per-person unavailable days, shown
  as 🚫 chips on the calendar.
- `code/functions/stickers.js` — the sticker back end: place, move and
  remove stickers anywhere on any page, clear a page, and import image
  stickers (saved to `stickers/`, with the background cut out in the
  browser first — see `code/js/stickers.js`).

## Using a file

Grab the raw link from the file's page on GitHub, or use jsDelivr:

```
https://cdn.jsdelivr.net/gh/DinoLL288/common-assets@main/stickers/<file>.png
```

## Adding something

Drop the file into the right folder and commit it. Keep names short and
lowercase with dashes, and don't upload anything private.

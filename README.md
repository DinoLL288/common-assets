# Common assets

Shared bits I reuse across my sites and accounts — one place to keep them
instead of copying them into every repo.

## What's in here

| Folder | What's in it |
| --- | --- |
| `stickers/` | Image stickers anyone can drop onto a site (the imported ones from the group site, to start with) |
| `avatars/` | Profile pictures (empty for now — add yours) |
| `themes/` | Saved custom themes (one JSON file per theme — `example.json` shows the shape) |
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

## Using a file

Grab the raw link from the file's page on GitHub, or use jsDelivr:

```
https://cdn.jsdelivr.net/gh/DinoLL288/common-assets@main/stickers/<file>.png
```

## Adding something

Drop the file into the right folder and commit it. Keep names short and
lowercase with dashes, and don't upload anything private.

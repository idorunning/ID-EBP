# The live infographic: `/site-data`

`/site-data` is the ID-EBP infographic, drawn from live figures. Each section opens a deeper page (`/site-data/<name>`, listed in `VIEWS` in `public/site-data.js`) where every bar and mark filters the figures down to the records or episodes themselves.

| Part | File |
|---|---|
| Pages, filters and record lists | `public/site-data.js` |
| Counting, themes, kinds and regions | `public/site-data-model.js` |
| Drawings | `public/site-data-charts.js`, `public/site-data.css` |
| Figures and record lists | `supabase/migrations/20261226150000_site_data_page.sql`, `20261226160000_site_data_current_translations.sql` |

## How it stays live

- `private.refresh_site_data()` runs at 35 minutes past each hour and stores one ready-made copy. `/api/explore/site-data` serves it.
- The copy holds counts and codes only. It must never hold titles, links or record ids, because the full record list may not be redistributed.
- The headline total comes from `/api/research/stats`, the same count as the homepage, and refreshes every minute. The charts can differ from it slightly for up to an hour.
- Each refresh also saves that day's totals in `site_data_history`. The 2027 plan chart draws its solid line from them.
- `/api/explore/site-records` returns 12 records at a time and shows only what research search already shows.

## Changing it

- Themes are matched in two places, in the same order: `THEMES` in the model file and `site_data_theme_tags()` in the database.
- The 2027 plan figures and the example Korean record are typed in by hand. The plan figures are plans, not results.
- The site's security policy blocks inline styles in HTML. Set styles in the stylesheet or from script.
- `public/app.js` must not redraw the page in the background on these addresses, or the charts are wiped.

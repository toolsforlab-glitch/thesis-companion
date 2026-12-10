# Thesis companion: AI and knowledge management in manufacturing

Interactive companion to a PhD systematic literature review (91 studies).

- **Site:** https://toolsforlab-glitch.github.io/thesis-companion/ (GitHub Pages, served from `docs/`)
- **Question box:** a Cloudflare Worker (`worker/`) that lets Claude answer through fixed analyses of the corpus and a search over chapter 2 and appendices A to J. The Anthropic API key is a Worker secret; it is never in this repository or in the page.

## Layout

| Path | What it is |
| --- | --- |
| `docs/index.html`, `docs/lib/` | The page and the three method figures (built by `build_static.R` with ggiraph) |
| `docs/assets/app.js`, `style.css` | Tables, record lists, Explore charts (Vega-Lite), filters, chat |
| `docs/data/*.json` | Studies, author countries, PRISMA record lists, settings |
| `src/index.template.html` | Page template filled in by `build_static.R` |
| `worker/src/index.js` | Worker: Claude tool loop, analyses, thesis search, daily cap, CORS |
| `worker/build-data.mjs` | Builds `worker/src/data.js` (studies + thesis passages + search index) |

## Update

From the app folder (`03. Thesis Companion App`):

1. `Rscript build_static.R` (rebuilds `web/docs` and the worker data)
2. Commit and push `web/` (the site updates in about a minute)
3. If the data or the worker changed: `cd web/worker` then `npx wrangler deploy`

Only bibliographic fields, classifications and final screening outcomes are published.

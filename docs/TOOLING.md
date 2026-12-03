# Tooling and services: options that need the owner's decision

The development tools available locally cover most needs: Python, Node, Playwright for visual
checks and accessibility scans, GitHub Actions CI, and free public data APIs. The options below
could speed up development or enable larger features. **None of them has been set up.** Each
needs an account, a token or a deployment decision, so each is the owner's call. Costs were
checked against public pricing pages as of late 2026; confirm them before signing up.

| Option | What it would unlock for AccessMap | Cost / account | Recommendation |
|---|---|---|---|
| **Vercel Hobby** (already prepared: `web/vercel.json`) | Public URL and a preview deployment for every push to the branch | Free with a personal account. Non-commercial use, which suits the CC BY-NC-SA Amsterdam data | **Yes, when you want a public link.** Start with a preview deployment of `feature/accessmap-v2`, not production |
| **Cloudflare Pages + R2** | Alternative static host. R2's free tier (~10 GB) could hold PMTiles for city-scale coverage | Free tiers; needs a Cloudflare account | Only if regions grow to whole cities |
| **Protomaps PMTiles + tippecanoe** | Vector tiles for whole cities (instead of per-region JSON), served statically with HTTP range requests | Open source, no account. tippecanoe needs WSL or Docker on Windows | Worth it once more than ~10 regions or citywide layers are wanted |
| **GitHub Student Developer Pack** | Free tiers of many services (e.g. Codespaces hours, cloud credits) | Free with student verification | Useful for Codespaces (a reproducible Linux dev box for tippecanoe or GDAL); avoid cloud credits that convert to paid usage |
| **GitHub Actions scheduled workflow** | Weekly refresh of OSM, Project Sidewalk and city data, opening a pull request with the diff | Free for public repositories | Good next step; needs a decision on whether automation may open PRs |
| **Mapillary API** | Street-level photos next to each feature, so users can see a kerb or ramp themselves | Free token; Mapillary account required | High value for trust; needs your account and token |
| **Lighthouse** | Performance, accessibility, SEO and best-practice scores | Free; blocked in this environment's auto mode | Allow the command once, or run `npx lighthouse <url>` yourself |
| **MCP servers** (e.g. GitHub, Playwright) | GitHub MCP: read CI logs and annotations directly (CI logs currently need authentication). Playwright MCP: interactive browsing | GitHub MCP needs a personal access token; Playwright MCP is local and free | GitHub MCP with a read-only, repository-scoped token would make CI debugging faster |

Not recommended: paid geocoders or map tiles (the free OpenFreeMap and Nominatim setup works
within their policies), and hosted databases or servers. The app is static by design (see
ARCHITECTURE.md).

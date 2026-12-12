<!-- @cribl/apps:managed:begin -->
@AGENTS.md

## Claude Code — Capra pages

You do not have Capra memorized. Before any UI/page work:
1. WebFetch <https://capra.cribl.io/llms.txt>
2. Follow the absolute Page Templates URL from that index (WebFetch it).
3. Follow the absolute URL for the chosen template page.

Do not implement a page from generic React/frontend patterns. If the template is unclear, ask.

If WebFetch is unavailable, fall back to `curl -fsSL <url>` via Bash for the same fetches.
<!-- @cribl/apps:managed:end -->

# APPNAME

A Cribl Search App (Vite + React + TypeScript) that runs inside
Cribl Search as a sandboxed iframe. Ship target: Cribl Cloud.
Local dev via `npm run dev`; package for upload with
`npm run package`; deploy to staging with `npm run deploy`.

## Developing

Follow the imported AGENTS.md and the framework's docs/skill.md for
Search-specific KQL, scheduling, provisioning and UI conventions.

The skeleton is built to the Cribl App blueprint (fast default views from
scheduled searches, honest panel states, no hardcoded dataset, one
`/configuration` page). "This app's structure" in `AGENTS.md` maps where each
piece lives; build into that shape rather than around it.

When building a feature, check `AGENTS.md` for the API surface
and `docs/skill.md` for known pitfalls. If you have the Cribl
MCP server running (see below), use it to inspect live APIs and
run test queries before writing client code.

## Cribl MCP

`.mcp.json` at the repo root tells Claude Code how to reach the
Cribl MCP server. It launches the `mcp-remote` bridge against
`http://127.0.0.1:3030/mcp`. The server itself runs in Docker.

`scripts/cribl-mcp.sh` manages the container:

```bash
scripts/cribl-mcp.sh start    # pull image (if needed), run container
scripts/cribl-mcp.sh stop     # stop + remove container
scripts/cribl-mcp.sh status   # show running state
scripts/cribl-mcp.sh logs     # follow container logs
```

The container reads `CRIBL_BASE_URL`, `CRIBL_CLIENT_ID`, and
`CRIBL_CLIENT_SECRET` from `.env`. Optional `CRIBL_MCP_API_KEY`
gates access to the server itself. To replicate on a fresh
machine: install Docker, populate `.env`, run
`scripts/cribl-mcp.sh start`, open this repo in Claude Code, and
the `mcp__cribl__*` tools become available.

## Deploying to staging

`npm run deploy` uses the pinned framework tooling to verify, build,
inspect, upload, preinstall-check, and install/upgrade the exact pack
without force. If your app ships `scripts/provision.ts`, the shared
tool runs it automatically after install — same code path as
`npm run provision` standalone.

```bash
npm run deploy           # full pipeline
npm run provision        # reconcile scheduled searches only
npm run provision -- --dry  # show plan without applying
```

The provisioner prints each action:

```
▶ Reconciling provisioned resources …
✓  + create yourapp__metric_catalog
✓  ~ update yourapp__service_summary
✓  · noop   yourapp__home_panel
```

## Cutting a release

Releases are triggered by pushing a `vX.Y.Z` tag — see
`.github/workflows/release.yml`. CI and release use the same pinned
framework action for source verification, supply-chain policy,
official CLI packaging, archive inspection, and release evidence.
The release workflow upgrades a validation workspace with that exact
candidate, attests it, and creates the GitHub Release.

**A lint failure on the tagged commit means no GitHub Release
gets published** and recovery requires either force-retagging or
bumping to a patch release. Catch failures locally before tagging.

**Required pre-tag checks** — run on the commit you're about to
tag, in a clean working tree:

```bash
npm run lint          # must pass — what the workflow gates on
npm test              # unit tests (src/**/__tests__/)
npx tsc -b            # type-check (solution-style root: --noEmit checks nothing)
npm run test:local    # mocked-API Playwright resilience specs (tests-local/)
version=$(node -p "require('./package.json').version")
npm run package -- --version "$version"
```

If any step fails, do not tag. Fix on `master` first.

**Tagging steps**:

1. Confirm CI is green on the commit you intend to tag.
2. Bump `package.json` `version` to the target `X.Y.Z`.
3. Commit as `chore: release X.Y.Z` with a body that lists the
   PRs / threads in the release.
4. Annotated tag: `git tag -a vX.Y.Z -m "vX.Y.Z"`.
5. `git push origin master vX.Y.Z`.
6. Confirm the release workflow succeeded:
   `gh run list --workflow=Release --limit 1` and
   `gh release view vX.Y.Z`.

The workflow verifies the `vX.Y.Z` tag matches `package.json`
version on the first step — keep them in sync.

## Cribl KQL caveats

- **`(?i)` inline regex flag crashes** in complex pipelines
  (summarize + extend + nested negation). Use character-class
  alternation `[Cc]onsume[d]?` instead.
- **`foldkeys`** operator exists but the output `key`/`value`
  columns don't support type filtering. Use `_raw` regex parsing
  for field-name discovery instead.
- **Route conflicts**: never put "settings" in a route — the Cribl
  host shell intercepts it. The settings page is `/configuration`
  (`src/routes/paths.ts`).
- **`summarize → summarize max(iff(...))`** crashes on real data
  (works on synthetic rows, fails on rows from a prior
  summarize). Split into separate searches joined via lookups.

See the framework `docs/skill.md` for the full list.

## PR conventions

- One purpose per PR. Bundling docs with the minimal code change
  that motivates them is fine; bundling unrelated refactors is
  not.
- Commit messages explain the *why*, not just the *what*. See
  `git log --oneline` for the house style.
- Include a `Co-Authored-By:` trailer when Claude collaborated on
  the commit.

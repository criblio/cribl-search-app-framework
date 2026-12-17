# Cribl app tooling

## Single read grant

Pass `--only-get-policy /m/default_search/search/saved` to both
`cribl-app-inspect` and `cribl-app-deploy` to require exactly that GET
policy. The path must be literal. The deploy command checks the archive
and the server preinstall response. A dry run only checks the archive.
This option conflicts with `--require-no-policies`. Review collection
visibility with administrators before sharing the app.

If the server filters collection results by child access, review the
additional exposure before adding `--include-get-children`. With that
explicit flag, both checks require exactly GET on the literal path and
GET on the same path followed by `/*`. No other grants are accepted.

## Multiple read grants

Pass the same quoted list to inspect and deploy, for example
`--only-get-paths '/m/default_search/search/saved,/m/default_search/search/saved/*,/m/default_search/search/datasets/*'`.
Each entry is a literal path with an optional trailing `/*`. A collection
and its children are separate grants. Both checks require the exact set in
any order. Review the scope of each wildcard before deployment. The example
allows reads across all datasets. Omit the single-path flags in this mode.

## Embedded agents

The inspector accepts an optional `config/agents/<id>/policies.yml` beside
`agent.md` and `agent.yml`. It checks the grant structure, explicit methods
and product paths. Review the individual agent grants separately. The
`--only-get-paths` option constrains the app-level policy file. It does
not restrict what an agent can do in a write-enabled session.

### Checking mixed API grants

Use `--only-grants 'GET+POST:/m/default_search/search/saved,GET:/m/default_search/search/saved/*'`
with both `cribl-app-inspect` and `cribl-app-deploy` to check the archive
and the Leader's preinstall result. Specify each path once. Join its HTTP
methods with `+`. Only a trailing `/*` may match children. Additional
grants, duplicate entries and missing methods fail the check. This option
is mutually exclusive with the other policy guards.

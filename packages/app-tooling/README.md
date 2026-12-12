# Cribl app tooling

## Single read grant

Pass `--only-get-policy /m/default_search/search/saved` to both
`cribl-app-inspect` and `cribl-app-deploy` to require exactly that GET
policy. The path must be literal. The deploy command checks the archive
and the server preinstall response. A dry run only checks the archive.
This option conflicts with `--require-no-policies`. Review collection
visibility with administrators before sharing the app.

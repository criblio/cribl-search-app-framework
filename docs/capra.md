# Capra components and browser tests

Use Capra directly for standard controls. Check the [Core changelog](https://capra.cribl.io/llms/history-changelogs-capra-core--docs.txt) and [Theme changelog](https://capra.cribl.io/llms/history-changelogs-capra-theme--docs.txt) before adding a wrapper.

The UI in `@criblio/app-utils` 0.13 requires `@capra/core` ^1.24.1. Follow the imports in [the starter](../skeleton/src/main.tsx) for Theme 2, fonts, icons, components and framework styles. API-only consumers can omit Core.

- Use Conversation, Bubble, AgentPrompt, EmptyState and RecommendedAction for chat. The investigator still coordinates streaming, cancellation, approvals and transcript export.
- ResultTable adapts arbitrary Search rows for Capra Table. Both investigator and metrics previews use it. Keep this module free of CSS imports so esm.sh can bundle the two entry points independently.
- Use TextField, PasswordField and Alert for setup. The setup flow still verifies the service and saves its configuration. Saving a token requests encrypted KV storage. Existing tokens need to be saved again to change their storage.
- Keep the interactive charts and drill-down tables where the app needs Search-specific interactions.

Run from the repository root with Node 24.

```sh
npm ci
npm run build
npx playwright install chromium --only-shell
npm run test:ui
```

Playwright builds a Vite fixture against the compiled public exports and exercises desktop light and phone-width dark layouts. API responses are simulated. Rebuild the packages after changing their source.

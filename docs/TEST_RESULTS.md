# v0.3.3 Verification Summary — 2026-12-06

- **ESLint**: `npm run lint` passed with 0 errors and 0 warnings.
- **Vitest**: All unit and integration test suites passed (including Iranian presets fixtures, SQL exporter, Google Sheets matrix/TSV, local AI analyzer, DNR headers, Telegram/Bale notifications, and Shadow DOM extraction).
- **Build & Packaging**: Strict TypeScript (`tsc --noEmit`), Vite + esbuild production build, `npm run package`, and `npm run verify:package` verified SHA-256 checksums, ZIP CRCs, normalized `/` entry paths on Windows, and `BUILD_MANIFEST.json`.
- **Playwright E2E + Windows Chrome MV3 Native Acceptance**: `npx playwright test` (including `native.spec.ts` installing the real unpacked Chrome extension with `host_permissions === []`, `declarativeNetRequestWithHostAccess` rule verification, service worker termination recovery, virtual scroll containers, numbered SPA pagination, `autoPages` multi-page traversal, open Shadow DOM + same-origin iframe extraction, and RTL/LTR UI flows) passed cleanly on desktop Chromium/Chrome.

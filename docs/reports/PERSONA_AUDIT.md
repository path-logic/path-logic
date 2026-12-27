# Phase 2 Holistic 8-Persona Audit — `path-logic`

> **Audit Scope:** Empirical, read-only engineering audit across all 8 specialist personas (`staff-engineer`, `fe-engineer`, `be-engineer`, `ci-engineer`, `qa-engineer`, `bug-triage-engineer`, `secops-engineer`, `tech-writer`). All file references are strictly repo-relative. Zero secrets, API keys, or MCP Bearer tokens are included in this report.

---

## 1. Executive Scorecard

### Project Metadata

| Field                   | Observed Value                                                                                                                                                                                                                                             |
| :---------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Repository**          | `path-logic` (`v0.1.0`, local-first personal finance SPA; `workspaces: ["app", "e2e"]`)                                                                                                                                                                    |
| **Codebase Size**       | `566` files in `app/src/` (`454` TS: `164` prod, `115` `*.spec.ts`, `88` `*.stories.ts`, `86` `*.stories.spec.ts`; `69` HTML; `42` CSS); `71,911` prod LOC (`122,478` total LOC in `app/src/`)                                                             |
| **Core Stack**          | Angular `~21.0.0` (locked `21.0.9`, zoneless CD, `77/77` `OnPush`), TypeScript `^5.9.3` (locked `5.9.3`), PrimeNG `21.0.4` + `@primeuix/themes` `^2.0.3`, Tailwind CSS `^3.0.2`, TanStack Query/Table/Virtual, `sql.js` `^1.14.1` (WASM SQLite)            |
| **Key Libraries**       | `firebase` `^12.10.0`, `chart.js` `^4.5.1`, `mermaid` `^12.2.0`, `marked` `^18.1.1`, `dompurify` `^3.4.17` (locked `3.4.17`), `posthog-js` `^1.369.4`, `@bug-smasher/web-sdk` (vendored `file:./vendor/bug-smasher-web-sdk`)                               |
| **Tooling**             | Storybook `^10.4.6` (`@storybook/builder-vite`), Vitest `^4.0.18`, Playwright `^1.36.0` (locked `1.58.2`), ESLint `^9.0.0`, Prettier `~3.6.2` (`prettier-plugin-organize-imports`), DeepSource (`.deepsource.toml`)                                        |
| **`ports.json` Ports**  | `frontend`: `4308` / AI `4608` (`https://127.0.0.1`) · `storybook`: `4401` / AI `4701` (`http://127.0.0.1`) · `e2e`: `4500` / AI `4800` (`https://127.0.0.1`) · `backend`: none                                                                            |
| **Deploy Target**       | Firebase Hosting (`.firebaserc`: `main` → `path-logic` + `pathlogic-storybook`, `develop` → `path-logic-staging` + `path-logic-storybook-staging`; `dev` alias `path-logic-dev-93185`)                                                                     |
| **Git Status & Hooks**  | Branch `develop` tracking `origin/develop` at `72f6177`; **`21` dirty worktree entries** (pre-existing edits/deletions in `.agent/`, `.agents/`, `docs/`, `app/src/app/core/parsers/MNYParser.spec.ts`); `core.hooksPath = .githooks`                      |
| **Verification Health** | `node scripts/verify-ports.mjs`: **PASS** (`17 app(s) across 9 repo(s), 30 unique port(s)`) · `npm run typecheck`: **PASS** (`0` errors) · `npx eslint .` (read-only): **0 errors, 26 warnings** (Playwright rules) · `npm audit --omit=dev`: **27 vulns** |

### Persona Grading Summary

| Persona               | Grade               | 1-Line Verdict                                                                                                                                                                         |
| :-------------------- | :------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `staff-engineer`      | **Needs Attention** | Pure `core/` domain is exemplary (only 1 Angular import), but `app/package.json` is empty, TS configs retain Next.js/dangling aliases, and several files exceed 1,000–3,100 lines.     |
| `fe-engineer`         | **Action Required** | Strong zoneless/Signals/OnPush foundation, undermined by ~182+ legacy Angular patterns, focus-ring stripping, Mermaid dark-mode mismatch, hardcoded `6006` URL, and 1.5 MB chunk.      |
| `be-engineer`         | **N/A**             | Pure client-side local-first SPA with zero backend API, SSR, MCP server, or Rust crate; dev-only `/api/log` proxy and client-side WASM SQLite boundaries verified clean.               |
| `ci-engineer`         | **Action Required** | Native `.githooks`, `ports.json`, and WIF in `deploy.yml` are solid, but `preview.yml` uses a static SA key against prod, `code-quality.yml` hardcodes `6006`, and hygiene gaps exist. |
| `qa-engineer`         | **Action Required** | Storybook `preview.ts` and `test-runner.ts` both disable `color-contrast` and 4–8 axe rules; `playwright.config.ts` disables TLS globally and lacks `768px`/dark-theme coverage.       |
| `bug-triage-engineer` | **Needs Attention** | Dual-env MCP reports 0 open bugs (1 resolved on hosted, 0 on local) and lazy privacy-safe WASM bridge, but `allowedOrigins` on both backends omit `4308`/`4608`/`4500`/`4800`.         |
| `secops-engineer`     | **Action Required** | Strong AES-256-GCM PBKDF2-310k crypto and `sessionStorage`/encrypted-SQLite hygiene, but 2 Critical + 13 High prod CVEs, broken prod font CSP, missing COOP, and minor DOM sinks.      |
| `tech-writer`         | **Action Required** | Missing root `README.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, and `LICENSE`; 71 stale `nx`/`Vercel`/`husky`/`4200`/`6006` refs; `AUDIT_RESULTS.md` describes a defunct Next.js stack.   |

### Actionable Backlog Totals

| Severity |    Count |
| :------- | -------: |
| `P0`     |      `4` |
| `P1`     |     `11` |
| `P2`     |      `6` |
| `P3`     |      `4` |
| **All**  | **`25`** |

---

## 2. Per-Persona Assessment Sections

### `staff-engineer` — Needs Attention

**Strengths**

- **Clean Hexagonal Domain Core (`app/src/app/core/`)**: Out of `30` non-test TypeScript files under `app/src/app/core/`, `29` have zero imports from `@angular/*`, `primeng`, `firebase`, `posthog-js`, `@bug-smasher/web-sdk`, `@tanstack/*`, or browser storage globals.
- **Deterministic Math & Parsing**: `app/src/app/core/utils/arithmetic.ts:1-100` uses a dependency-free recursive-descent parser with zero `eval()` or `Function()` calls; financial amounts use integer cents and `Money.ts` / `invariants.ts`.
- **Single-Responsibility Route Guards**: `app/src/app/app.routes.ts:22-25` applies `authGuard` once at the parent route level, and `app/src/app/guards/dev-only.guard.ts:23-31` cleanly isolates dev routes behind `DEV_ONLY_GUARD_ENV`.

**Gaps & Risks**

- **Single Boundary Leak in `core/`**: `app/src/app/core/errors/global-error-handler.ts:1-2` imports `@angular/core` (`ErrorHandler`, `inject`, `Injectable`) and `LoggerService` from `../../services/logger/logger.service` inside `core/`. Move it to `app/src/app/services/` or `app/src/app/infrastructure/`.
- **Broken Workspace Manifest & Stale TS Configs**: Root `package.json:5-8` declares `"workspaces": ["app", "e2e"]`, yet `app/package.json:1` is `{}` (empty object, tracked in git). `tsconfig.base.json:30-31` maps `@feature-flags` to non-existent `app/src/app/feature-flags/`, and root `tsconfig.json:14-18,41` retains defunct Next.js settings (`"plugins": [{ "name": "next" }]`, `next-env.d.ts`, `.next/types/**/*.ts`).
- **Oversized Monolithic Files (Tech Debt & Maintainability)**:
    - `app/src/app/components/export-import/mny-migration-dialog/mny-migration-dialog.component.html`: **`3,132` lines** (`.ts`: **`1,512` lines**)
    - `app/src/app/core/parsers/MNYParser.ts`: **`2,788` lines**
    - `app/src/app/lib/storage/SQLiteAdapter.ts`: **`2,139` lines**
    - `app/src/app/services/import-export/account-augmentation.service.ts`: **`1,681` lines**
    - `app/src/app/pages/settings/dev/mny-inspector/mny-inspector.component.html`: **`1,548` lines** (`.ts`: **`929` lines**)
    - `app/src/app/services/import-export/mny-migration.service.ts`: **`1,158` lines**
    - `app/src/app/services/import-export/ai-mny-enhancer.service.ts`: **`1,119` lines**
    - `app/src/app/pages/recurring/recurring-dashboard.component.html`: **`1,104` lines**
    - `app/src/app/lib/sync/MergeEngine.ts`: **`1,075` lines**
- **Worktree Hygiene**: `21` dirty files were present prior to this audit (including `app/src/app/core/parsers/MNYParser.spec.ts` and deleted `.agent/` rules), and untracked local artifacts (`0-trace.*`, `test.trace`, `debug-storybook.log`, `e2e/chrome-extracted/`, `e2e/lib/`) clutter the root.

---

### `fe-engineer` — Action Required

**Strengths**

- **Modern Angular 21 Runtime Baseline (Target Upgrade: Angular 22)**: Currently on Angular `21.0.9` with zoneless change detection (`provideZonelessChangeDetection()` in `app/src/app/app.config.ts:78`), **`77/77`** `@Component` classes use `ChangeDetectionStrategy.OnPush`, **`0`** `NgModule`s, **`0`** `*ngIf`/`*ngFor`/`*ngSwitch`, **`0`** constructor DI (`239` `inject()` calls across `85` files), **`500`** `@if`, **`133`** `@for`, **`373`** `signal()`, **`304`** `computed()`, **`77`** `input()`/`input.required()`, **`28`** `output()`, **`15`** `model()`. Target upgrade baseline is **Angular `22` (`~22.3.x`, matching `bug-smasher` and `gravitation`)** — tracked in `AUD-001`.
- **Global Reduced Motion**: `app/src/styles/_animations.css:265-273` includes `@media (prefers-reduced-motion: reduce)` resetting animation/transition durations and scroll behavior globally.
- **Lazy Optional SDKs & Dynamic Mermaid**: `@bug-smasher/web-sdk` is dynamically imported in `app/src/app/services/bug-smasher/bug-smasher.service.ts:116`, and `mermaid` is dynamically imported in `app/src/app/services/mermaid/mermaid.service.ts:96`.

**Broad Angular Deprecation & Legacy-Pattern Sweep (`app/src/`) — `AUD-005`**

Empirical scan across `app/src/` (`164` prod TS, `69` HTML, plus `spec`/`story` files):

| Pattern                                |     Count | Files | Sample Locations                                                                                                                                                                                                               | Modern Replacement                                      |
| :------------------------------------- | --------: | ----: | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------ |
| Redundant `standalone: true` (prod)    |      `77` |  `77` | `app/src/app/components/accounts/account-edit-form/account-edit-form.component.ts:53`, `app/src/app/components/ui/skeleton/skeleton.component.ts:7`                                                                            | Omit (`standalone` is default in Angular 19+/21+)       |
| Redundant `standalone: true` (spec/st) |      `17` |  `17` | `app/src/app/app.component.stories.ts`, `app/src/app/components/combo-stories/app-shell.combo.stories.ts`                                                                                                                      | Omit                                                    |
| `@Input()` decorator                   |      `20` |   `5` | `calculator-input.component.ts:48-56` (`9`), `brand-logo.component.ts:88-112` (`4`), `split-editor.component.ts:74-76` (`3`), `recurring-form.component.ts:43,55` (`2`), `corruption-recovery-dialog.component.ts:16-17` (`2`) | `input()` / `input.required()` / `model()`              |
| `@Output()` decorator                  |       `8` |   `6` | `recurring-form.component.ts:51-53` (`3`), `corruption-recovery-dialog.component.ts:18`, `export-dialog.component.ts:43`, `import-dialog.component.ts:61`, `split-editor.component.ts:77`, `calculator-input.component.ts:74`  | `output()`                                              |
| `new EventEmitter()`                   |       `8` |   `6` | Same `6` files as `@Output()` above                                                                                                                                                                                            | `output()`                                              |
| `@HostListener()` decorator            |      `14` |  `10` | `account-ledger.component.ts:346,354,366` (`3`), `header.component.ts:83,96` (`2`), `sidebar-nav.component.ts:159,168` (`2`), `command-palette.component.ts:216`                                                               | `@Component({ host: { ... } })`                         |
| `[ngClass]` directive binding          |      `37` |   `6` | `recurring-dashboard.component.html:32,53,74,95,167` (`17`), `mny-migration-dialog.component.html:274,391,403,556,610` (`12`), `split-transaction-page.component.html:40,50,58,140` (`4`)                                      | Native `[class]` / `[class.foo]` bindings               |
| `[ngStyle]` directive binding          |       `1` |   `1` | `app/src/app/components/ui/skeleton/skeleton.component.ts:10`                                                                                                                                                                  | Native `[style]` bindings                               |
| **Core Sweep Total**                   | **`182`** |     — | Matches the ~184 deprecated Angular pattern estimate                                                                                                                                                                           | —                                                       |
| _Additional Cleanup_ `CommonModule`    |      `52` |  `52` | `account-edit-form.component.ts:1,54`, `skeleton.component.ts:1,8` (plus `7` refs in `3` story files)                                                                                                                          | Import only specific pipes/directives needed            |
| _Additional Cleanup_ `RouterModule`    |       `6` |   `3` | `account-form.component.ts`, `payee-form.component.ts`, `recurring-schedule-form.component.ts` (`import` + `imports: []` refs)                                                                                                 | `RouterLink`, `RouterLinkActive` standalone directives  |
| _Additional Cleanup_ Legacy Deps/Setup |       `3` |   `3` | `package.json:68` (`@angular/animations`, `0` imports in `app/src/`), `app/.storybook/preview.ts:8` (`provideAnimationsAsync`), `test-setup.ts:3-6` (`@angular/platform-browser-dynamic`)                                      | Remove unused `@angular/animations`; migrate test-setup |

**Production `any` Usages (`AUD-006`) vs. Full `581`/`582` Sweep**

- Total `: any` (`29`), `as any` (`269`), and `Array<any>` (`283`) across `app/src/` = **`581` occurrences** (`3` prod, `114` `*.spec.ts`, `91` `*.stories.ts`, `373` `*.stories.spec.ts`), plus `1` generic type arg `ColumnDef<ITransaction, any>` (`transaction-table.component.ts:90`) = **`582` total**.
- **Production files (`3` `eslint-disable` suppressions, `4` total `any` usages)**:
    - `app/src/app/services/feature-flag/feature-flag.service.ts:156` (`window as any`, `event: any`)
    - `app/src/app/services/posthog/posthog.service.ts:22` (`as any` proxy return)
    - `app/src/app/components/ledger/transaction-table/transaction-table.component.ts:89-90` (`ColumnDef<ITransaction, any>`)
- The remaining **`578`** test/story usages are tracked separately as `AUD-016` (`P2`) under `qa-engineer`.

**Theming, Design Tokens & Dark-Mode Bug (`AUD-008`, `AUD-020`)**

- `ThemeService` (`app/src/app/services/theme/theme.service.ts:13-102`) defaults to `'system'`, persists to `localStorage`, listens to `prefers-color-scheme`, and sets `data-theme="light" | "dark"` on `<html>`. However:
    1. **Broken Mermaid Dark Mode**: `app/src/app/services/mermaid/mermaid.service.ts:99,118` checks `document.documentElement.classList.contains('dark')`, which `ThemeService` never sets — Mermaid diagrams therefore stay in light mode when Path Logic is in dark mode.
    2. **Theme Flash (FOUC)**: `ThemeService.resolvedTheme` initializes to `'dark'` (`theme.service.ts:36`) and `app/src/index.html` lacks an inline pre-paint script to apply `data-theme` before Angular boots.
    3. **Hardcoded Palette Hex Values**: **`295`** hardcoded hex colors exist across component HTML/TS templates, plus hardcoded hex surfaces (`#ffffff`, `#1e293b`, `#334155`, `#e2e8f0`, `#0f172a`, `#f8fafc`) in `app/src/styles/_dialog-overrides.css:250-310`.

**WCAG 2.2 AA Accessibility Evaluation**

| Criterion                                            | Status              | Empirical Evidence                                                                                                                                                                                                                                                                                                                                                                |
| :--------------------------------------------------- | :------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Contrast (SC 1.4.3 / 1.4.11)**                     | **Fail/Risk**       | Storybook `preview.ts:384` and `test-runner.ts:27` disable `color-contrast`! `header.component.html:47` uses `text-red-400` on light headers, and multiple buttons/labels rely on `text-surface-400`/`500` on `surface-0`/`50`. Must audit with axe `color-contrast` enabled.                                                                                                     |
| **Target Size (SC 2.5.8, >= 24×24 CSS px)**          | **Needs Check**     | Header primary controls are sized `w-[44px] h-[44px]`/`min-h-[44px]` (good), but **`28`** small `w-4 h-4`/`w-5 h-5` classes appear in templates (e.g., `account-edit-form.component.html:484,610`, `mny-migration-dialog.component.html:82,122`) and need hitbox checks.                                                                                                          |
| **Focus Visible / Not Obscured (SC 2.4.7 / 2.4.11)** | **Fail**            | `app/src/styles.css:214,225,294,330-356,376-392,404-414` applies `outline: none !important` (and `box-shadow: none !important` on `.p-dialog-header-close:focus-visible`, `.pl-toggle-loan-types-btn:focus-visible`, `.split-editor-table button:focus-visible`). **`0`** `scroll-margin-*`/`scroll-padding-*` rules exist; sticky header + banners can obscure focused controls. |
| **Dragging Alternatives (SC 2.5.7)**                 | **Pass (N/A)**      | `0` `cdkDrag` or `draggable=` attributes found in `app/src/`.                                                                                                                                                                                                                                                                                                                     |
| **Consistent Help (SC 3.2.6)**                       | **Needs Attention** | No consistent global help/docs trigger exists across `sidebar-nav` and mobile `header`/`footer` (`app-shell.component.html`).                                                                                                                                                                                                                                                     |
| **Accessible Authentication (SC 3.3.8)**             | **Pass**            | `vault-passphrase-dialog.component.html:124-126,230` sets `autocomplete="new-password"`/`"current-password"`, offers show/hide toggles, does **not** block paste (`0` `(paste)`/`onpaste` blockers), and sign-in uses Google OAuth (`signInWithPopup`).                                                                                                                           |
| **Skip Link, Landmarks & ARIA**                      | **Needs Attention** | No skip-to-main-content link in `app-shell.component.html:26-49`; `header.component.html:88-93` has duplicate `[attr.aria-label]` + static `aria-label="Toggle theme"`. (`190` `aria-label`, `10` `aria-live`, `0` clickable `<div>`/`<span>`/`<li>` — strong baseline!)                                                                                                          |
| **Reduced Motion**                                   | **Pass**            | Global `@media (prefers-reduced-motion: reduce)` rule in `app/src/styles/_animations.css:265-273`.                                                                                                                                                                                                                                                                                |

**Core Web Vitals, Bundle Budgets & Proxy Hygiene**

- **Production Bundle (`dist/app/browser`, `11 MB` total)**: Initial `main-3WSA5K5W.js` is **`153 KB`**, `styles-3GMUAH5P.css` is **`162 KB`**, `sql-wasm.wasm` is **`645 KB`** (prefetched via `app/ngsw-config.json:15-21`), well under the `1.5mb` warning / `2mb` error initial budget in `angular.json:45-48`. However, lazy chunks include **`chunk-6PBQ2XOD.js` (`1,495,664` bytes / ~1.5 MB)**, `chunk-6FW5FN4I.js` (`700 KB`), `chunk-IOPNYDCY.js` (`634 KB`), and `chunk-YDEMLD2U.js` (`565 KB`) — likely `mermaid` / `elkjs` / `cytoscape`.
- **Fonts & CLS**: `app/src/index.html:12-21` loads `Outfit` and `Inter` from Google Fonts, but production CSP in `firebase.json:33` blocks both `fonts.googleapis.com` and `fonts.gstatic.com`, forcing font fallback and potential CLS/FOUT.
- **Hardcoded Legacy Dev Port (`AUD-009`)**: `app/src/app/pages/settings/settings-page.component.ts:153` hardcodes `'http://localhost:6006'` instead of `4401`/`4701` from `ports.json`.
- **Proxy Hygiene**: `app/proxy.conf.ts:11-13,75-81` dynamically reads `AI_PORT_MODE`, `AGENT`, `PORT` (`4308`/`4608`), and optional `BE_PORT` cleanly.

---

### `be-engineer` — N/A

No server-side backend (Fastify, NestJS, Express SSR, Streamable HTTP/stdio MCP server, or Rust/WASM crate) exists in `path-logic`. This is a pure client-side, local-first Angular SPA persisting to browser IndexedDB (`sql.js` prebuilt WASM binary) and encrypted Google Drive `appDataFolder`.

**Boundary Observations**

- **Dev-Only Log Proxy (`app/proxy.conf.ts:28-72`)**: Intercepts `POST /api/log` locally in `ng serve` and writes to `stdout`/`stderr` (`enableRemoteLogging: true` is restricted solely to `app/src/environments/environment.ts:8`, disabled in prod/staging/e2e).
- **Client-Side SQL (`app/src/app/lib/sync/MergeEngine.ts:435,444`)**: Uses template literals for table/column identifiers (`SELECT ${colList} FROM ${tableName} WHERE ${pkColumn} = ?`). Verified empirically that all callers supply hardcoded static column/table constants (`CATEGORY_COLUMNS`, `ACCOUNT_COLUMNS`, etc.) and bind all row values via `?` placeholders — **not** SQL injection today, though identifiers should remain strictly allowlisted.
- **Outbound BYOK LLM Fetches (`app/src/app/services/llm/llm.service.ts:34-55`)**: Uses `AbortController` timeouts (`30_000` ms) directly from browser to Gemini/Anthropic/OpenAI; no server proxy exists.
- **Port Allocation**: `ports.json` appropriately omits a `backend` (`5000–5099`) entry.

---

### `ci-engineer` — Action Required

**Strengths**

- **Native Git Hooks & Port Governance**: `.githooks/pre-commit:1-6` runs `lint-staged` and `node scripts/verify-ports.mjs`; `git config core.hooksPath` is set to `.githooks`; root `package.json:21` wires `prepare` to install `core.hooksPath .githooks`; `node scripts/verify-ports.mjs` passes across `9` repos / `30` unique ports.
- **Keyless WIF in `deploy.yml`**: `.github/workflows/deploy.yml:36-40,71-76` grants `id-token: write` only on the `deploy` job and authenticates via `google-github-actions/auth@v2` Workload Identity Federation (`path-logic` on `main`, `path-logic-staging` on `develop`).
- **Build-Time Runtime Config Injection**: `deploy.yml:51-56` runs `scripts/write-bug-smasher-config.mjs` cleanly using GitHub `vars.*`/`secrets.BUG_SMASHER_INGEST_KEY` and writes `app/public/bug-smasher-config.json` with `0o600` mode (gitignored).

**Gaps & Risks**

- **`preview.yml` Uses Legacy Static Key Against Prod (`AUD-002`)**: `.github/workflows/preview.yml:1-32` authenticates with static `secrets.FIREBASE_SERVICE_ACCOUNT`, targets **production** `projectId: path-logic` on PRs, pins `FirebaseExtended/action-hosting-deploy@v0`, and lacks `permissions:`, `concurrency:`, and `timeout-minutes:`.
- **`code-quality.yml` Hardcodes Port `6006` & Unpinned `@master` (`AUD-011`)**: `.github/workflows/code-quality.yml:48-49` starts `python3 -m http.server 6006`, uses `deepsourcelabs/test-coverage-action@master` (mutable branch ref at line 55), omits `permissions:`, `concurrency:`, and `timeout-minutes:`, and omits `node scripts/verify-ports.mjs`.
- **`deploy.yml` & `Makefile` Gaps (`AUD-011`)**:
    - `deploy.yml` lacks `concurrency:` (`cancel-in-progress: false` for rollouts), `timeout-minutes:`, `verify-ports.mjs`, `--non-interactive` flags, pinned `firebase-tools` version, and post-deploy HTTP smoke checks.
    - Both `code-quality.yml` and `deploy.yml` run full quality jobs redundantly on push to `main`/`develop`, and both use `npm ci --force` (`Makefile:54`, `deploy.yml:20,48`, `preview.yml:20`) masking peer-dependency conflicts.
    - `Makefile:109` (`deploy:`) runs `npx firebase deploy --only hosting` without `--project` or `--non-interactive` (risking accidental default prod deploy).
    - Standard `Makefile` target aliases (`verify-ports`, `deploy-dev`, `status`, `stop`) are absent (`Makefile` uses `check-ports` and `deploy`).
- **Workspace & Root Hygiene (`AUD-015`)**: `app/package.json` is `{}` (tracked in git); root contains tracked `migrations.json` and `posthog-setup-report.md`, plus untracked debris (`0-trace.*`, `test.trace`, `debug-storybook.log`, `e2e/chrome-extracted/`, `e2e/lib/`).
- **No Dockerfile / Cloud Run Config**: Not applicable for static Firebase Hosting SPA.

---

### `qa-engineer` — Action Required

**Strengths**

- **High Story Pairing Rate**: `86` of `88` `*.stories.ts` files already have paired headless `*.stories.spec.ts` files!
- **Accessibility Test in Bug Smasher E2E**: `e2e/src/bug-smasher.spec.ts:89-96` runs `@axe-core/playwright` (`withTags(['wcag2a', 'wcag2aa'])`) against `bug-smasher-widget` and fails on `critical`/`serious` violations with zero disabled `color-contrast`.
- **Clean Typecheck & AI Port Support**: `npm run typecheck` passes (`0` errors), and `e2e/playwright.config.ts:14-17,33-34` honors `AI_PORT_MODE`/`AGENT=1` (`4500`/`4800`) and emits `json` reporter output when `AGENT` is set.

**Gaps & Risks**

- **Disabled Axe Rules Including `color-contrast` (`AUD-003`, P0)**:
    - `app/.storybook/preview.ts:378-386` disables **`5`** axe rules: `aria-dialog-name`, `aria-input-field-name`, `aria-required-children`, `button-name`, **`color-contrast`**.
    - `app/.storybook/test-runner.ts:20-31` disables **`9`** axe rules: `aria-allowed-attr`, `aria-dialog-name`, `aria-input-field-name`, `aria-progressbar-name`, `aria-required-children`, `aria-valid-attr-value`, `button-name`, **`color-contrast`**, `scrollable-region-focusable`.
- **Playwright Config TLS & Coverage Gaps (`AUD-012`)**:
    - `e2e/playwright.config.ts:12` sets `process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = '0'` globally across the entire Node runner process even though `ignoreHTTPSErrors: true` is already set on Playwright context & `webServer`.
    - **Missing `768px` Tablet Viewport**: `projects` (`e2e/playwright.config.ts:60-108`) test `Desktop Chrome`, `393px`, `412px`, `448px`, and `1080×1920`, omitting standard `768px` tablet width.
    - **Missing Light/Dark Theme Matrix**: `0` E2E specs verify dark mode or `prefers-color-scheme` behavior.
    - `webServer.env` (`e2e/playwright.config.ts:56-58`) does not pass `AGENT`/`AI_PORT_MODE` through.
    - `package.json:33` pins `@playwright/test` as `^1.36.0` (lockfile resolves `1.58.2`).
- **Strict Typing in Specs & Stories (`AUD-016`, P2)**: **`578`** `: any`/`as any`/`Array<any>` usages across `124` test/story files (`114` `*.spec.ts`, `91` `*.stories.ts`, `373` `*.stories.spec.ts`), enabled by `eslint.config.mjs:115-124` turning off `@typescript-eslint/no-explicit-any` for test/story files. Top offenders:
    - `app/src/app/pages/settings/dev/auth/dev-auth.component.spec.ts:33-37,214-252` (`16` hits)
    - `app/src/app/pages/account-detail/account-detail.stories.spec.ts:118-296` (`14` hits)
    - `app/src/app/pages/recurring/recurring-dashboard.stories.spec.ts:47-96` (`12` hits)
    - `app/src/app/components/onboarding/new-account-dialog/new-account-dialog.component.spec.ts:46-94` (`11` hits)
    - `app/src/app/app.component.stories.spec.ts:44-48` (`8` `Array<any>` hits)
- **2 Unpaired Stories & 26 ESLint Playwright Warnings (`AUD-017`, P2)**:
    - Missing `*.stories.spec.ts` pairs for:
        1. `app/src/app/components/ledger/account-augmentation-banner/account-augmentation-banner.component.stories.ts`
        2. `app/src/app/pages/settings/dev/mny-inspector/mny-inspector.stories.ts`
    - **`7` `page.waitForTimeout()` calls** (plus conditional assertions, `{ force: true }`, and `.skip()` flagged by ESLint's `26` warnings):
        - `e2e/src/pages/app-shell.page.ts:44` (`600ms`)
        - `e2e/src/attribute-bindings.spec.ts:15` (`1000ms`)
        - `e2e/src/resolver-inputs.spec.ts:22,38` (`1000ms`, `2000ms`)
        - `e2e/src/helpers/test-utils.ts:18` (`600ms`)
        - `e2e/src/overlay-behavior.spec.ts:8,79` (`1000ms`, `600ms`)

---

### `bug-triage-engineer` — Needs Attention

**SDK & Telemetry Integration**

- **Lazy, Zero-Overhead Integration**: `app/src/app/services/bug-smasher/bug-smasher.service.ts:116` dynamically imports `@bug-smasher/web-sdk` (vendored at `vendor/bug-smasher-web-sdk/`), syncs `ThemeService` preferences (`light`/`dark`/`system` → `WidgetTheme`), and handles failure gracefully without blocking startup.
- **Privacy-Safe WASM Bridge**: `createSqlWasmBridge()` (`bug-smasher.service.ts:155-174`) registers `sql-wasm` (`1.14.1`) reporting **only** operational flags and aggregate counts (`dbInitialized`, `dbRevision`, `isDirty`, `syncStatus`, `accountCount`, `categoryCount`, `transactionCount`, `scheduleCount`, `conflictCount`) — zero PII, balances, payees, or memos.
- **Runtime Config Hygiene**: `app/public/bug-smasher-config.json` is gitignored (`.gitignore:62`), generated with `0o600` permissions by `scripts/write-bug-smasher-config.mjs`, and validated locally (`enabled: true`, `endpoint: "https://bug-smasher-ce9fb.web.app"`, `projectId: "proj_47248b0e42404658"`, ingest key present — **not echoed**).
- **Diagnostics**: `GlobalErrorHandler` (`app/src/app/core/errors/global-error-handler.ts`) forwards uncaught errors to `LoggerService` (dev-only `/api/log` proxy), and PostHog is initialized with `capture_exceptions: true` when `environment.posthogKey` is present (`app/src/app/app.component.ts:176-182`).

**Dual-Environment Bug Smasher MCP Intake**

| Backend              | Reachability | Project ID              | Total Bugs | Open Bugs | Resolved / Closed | Notes                                                                                                                                                         |
| :------------------- | :----------- | :---------------------- | ---------: | --------: | ----------------: | :------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `bug-smasher` (host) | **Online**   | `proj_47248b0e42404658` |        `1` |       `0` |               `1` | `[hosted:bug_491ad743a0c5494f]` "Remove husky githook package" (`resolved`, `p3`, `medium`, `2026-12-26T09:56:16.000Z`, `0` artifacts, `hasWasmError: false`) |
| `bug-smasher-local`  | **Online**   | `proj_bc37e3ded94e4089` |        `0` |       `0` |               `0` | Clean queue (`targets: ["Web App", "Simulation Engine", "UI / Controls"]`).                                                                                   |

**Origin Drift Finding (`AUD-010`, P1)**

- **Hosted `proj_47248b0e42404658` `allowedOrigins`**: Contains `path-logic.web.app`, `path-logic.firebaseapp.com`, `path-logic-staging.web.app`, `path-logic-staging.firebaseapp.com`, plus legacy `4200` and `4201` — **missing** `ports.json` ports `4308`, `4608`, `4500`, `4800`!
- **Local `proj_bc37e3ded94e4089` `allowedOrigins`**: Contains `4200`, `4300`, `4600`, `5173`, `4173` — **missing** `ports.json` ports `4308`, `4608`, `4500`, `4800`!
- Local widget submissions from `npm run dev` (`4308` / AI `4608`) or E2E (`4500` / AI `4800`) against either live backend will be rejected by origin allowlist checks until updated.

---

### `secops-engineer` — Action Required

**Strengths**

- **Zero-Knowledge Vault Crypto**: `app/src/app/lib/crypto/encryption.ts:1-205` implements AES-256-GCM with `PLV2` magic bytes + version byte, random 128-bit salt, random 96-bit IV, PBKDF2-HMAC-SHA256 (`310,000` iterations), and non-extractable Web Crypto `CryptoKey`.
- **OAuth & BYOK Secret Hygiene**: `app/src/app/services/auth/auth.service.ts:264-308` stores Google OAuth Drive tokens strictly in memory + `sessionStorage` with a `55`-minute TTL (actively purging legacy `localStorage` keys). `app/src/app/services/user-settings-store/user-settings.store.ts:19-39` restricts `geminiApiKey`/`openaiApiKey`/`anthropicApiKey`/`aiApiKey` strictly to memory + AES-256-GCM encrypted SQLite `user_settings`.
- **URL & File Hygiene**: `app/src/app/pages/payees/payees-page.component.html:211-218` sanitizes external links via `getSanitizedWebsiteUrl(payee.website)` and sets `rel="noopener noreferrer"`. Zero `.env`, `.env.local`, `bug-smasher-config.json`, or `app/ssl/localhost.key` files are tracked in git (verified via `git ls-files`). `MermaidService` sets `securityLevel: 'strict'` (`app/src/app/services/mermaid/mermaid.service.ts:98`).

**Confirmed Findings & True/False-Positive Triage**

- **Production Dependency Vulnerabilities (`AUD-001`, P0 — True Positive)**: `npm audit --omit=dev` reports **`27` vulnerabilities (`2` critical, `13` high, `12` moderate)**:
    - **Critical (`2`)**: `protobufjs` (`<=7.6.5`, transitive — code injection & DoS), `websocket-driver` (`<=0.8.2`, transitive — compression resource limit bypass & length header corruption).
    - **High (`13`)**: `dompurify` (`3.4.17` direct — `SAFE_FOR_TEMPLATES` bypass, fixed in `>=3.5.0`); `@angular/*` (`21.0.9` direct across `animations`, `common`, `compiler`, `core`, `forms`, `platform-browser`, `platform-browser-dynamic`, `router`, `service-worker` — XSS in i18n & two-way binding sanitization bypass, `formatDate` OOM DoS, and `@angular/service-worker` sensitive header leakage on cross-origin redirects; fixed in `21.2.28`, non-semver-major); transitive `@grpc/grpc-js` (`<=1.13.5`), `es-toolkit` (`>=1.26.0 <1.53.1`), `parse5` (`7.0.0 - 8.1.0`).
    - **Moderate (`12`)**: `@opentelemetry/*` (8 packages), `@protobufjs/utf8`, `fflate`, `posthog-js`, `uuid`.
- **HTTP Security Headers & CSP (`AUD-004`, P0 — True Positive)**:
    - `firebase.json:33` CSP omits `https://fonts.googleapis.com` (`style-src`) and `https://fonts.gstatic.com` (`font-src`), breaking Google Fonts loaded by `app/src/index.html:12-21`.
    - `connect-src` allows `https://bug-smasher-ce9fb.web.app` but omits `https://storage.googleapis.com`; if Bug Smasher issues direct GCS signed `uploadUrl` grants, browser screenshot uploads will be blocked by CSP.
    - `style-src 'self' 'unsafe-inline'` weakens style injection defense (plan migration to hashes/nonces where feasible with PrimeNG).
    - Missing `Cross-Origin-Opener-Policy: same-origin-allow-popups` (compatible with Firebase `signInWithPopup`).
    - `storybook` and `storybook-staging` hosting targets (`firebase.json:90-100`) declare **zero** security or cache headers.
- **Client-Side DOM, Window & Environment Sinks (`AUD-013`, P1)**:
    - `app/src/app/services/ai-assistant-export/ai-assistant-export.service.ts:246-253`: `window.open('', '_blank')` + `printWindow.document.write(fullHtml)` without nulling `printWindow.opener = null` (tabnabbing risk).
    - `app/src/app/components/ui/markdown-viewer/markdown-viewer.component.ts:344`: static literal `title.innerHTML = ...` (low exploitability, prefer `createElement('i')` + `textContent`).
    - `app/src/app/components/ui/markdown-viewer/markdown-viewer.component.ts:318`: Mermaid SVG parsed directly into DOM via `DOMParser` without a defense-in-depth `DOMPurify.sanitize(..., { USE_PROFILES: { svg: true } })` pass.
    - `app/src/app/pages/settings/style-guide/style-guide.component.html:110`: `target="_blank"` missing `rel="noopener noreferrer"`.
    - `app/src/environments/environment.e2e.ts:13-20`: Points at **production** Firebase project `path-logic` rather than `path-logic-dev-93185`.
- **SQL Template Interpolation (`MergeEngine.ts:435,444`) — False Positive**: Table/column names derive strictly from module-level `const` column lists, and values use `?` parameterized bindings.
- **Client-Public Config Keys (`environment*.ts`) — Informational / Expected**: Firebase Web API keys and PostHog `phc_*` project tokens are public client identifiers by design (not echoed here). Ensure Firebase Auth domain restrictions and API key referrer restrictions remain enforced in GCP Console.
- **BFF HttpOnly Cookies — N/A**: Client-only SPA without a BFF backend; `sessionStorage` OAuth token storage is mitigated by short TTL and sign-out purging, making XSS prevention (`AUD-001`, `AUD-004`, `AUD-013`) critical.

---

### `tech-writer` — Action Required

**Gaps & Drift**

- **Missing Root Community & Onboarding Docs (`AUD-014`, `AUD-025`)**: `README.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, and `LICENSE` do **not** exist at the repository root.
- **71 Stale References Across `53` Scanned Markdown Files (`AUD-021`)**: References persist to removed `nx` commands, `Vercel` hosting, `husky`, and legacy ports (`4200`, `6006`, `localhost:3000`):
    - `docs/reports/AUDIT_RESULTS.md:1-51` — entirely obsolete (audits `next/`, `packages/core`, `apps/web/src/lib/crypto/encryption.ts`).
    - `docs/architecture/monorepo.md:71,166-179,253` — documents `Vercel`, `npx nx serve web`, and non-existent `deploy-app.yml`.
    - `docs/architecture/technical-deep-dive.md:26-67,142` — prescribes `Vercel` and `nx affected`.
    - `docs/architecture/accessibility-standards.md:280-281` — cites `nx lint web` / `nx lint @path-logic/core`.
    - `docs/architecture/angular-application-architecture.md:403` — retains `Vercel automatic` comparison drift.
    - `docs/infrastructure/firebase-setup-guide.md:220,270-277`, `docs/infrastructure/vercel-full-setup.md`, `docs/reports/vercel-deployment-guide.md:23` (`localhost:3000`), `docs/reports/why-vercel.md`.
- **Broken Local Link & Dead UI Doc Link**:
    - `.agent/rules/system-architecture.md` → broken relative link `docs/architecture/monorepo.md`.
    - `app/src/app/pages/settings/style-guide/style-guide.component.html:109` → `/logo-showcase.html` missing from `app/public/` (actual file lives at `docs/brand-identity/logo-showcase.html`).
- **Misplaced Report & Machine-Local Path**:
    - `posthog-setup-report.md` sits at the repository root (tracked in git) instead of `docs/reports/`.
    - Untracked `debug-storybook.log:2` contains a machine-local user path (delete/ignore per `AUD-015`).

---

## 3. Prioritized Actionable Backlog (`P0` → `P1` → `P2` → `P3`)

### P0 — Critical / Release & Security Blockers (4 items)

#### `AUD-001` — Upgrade to Angular 22 and patch 27 production npm vulnerabilities

- **Severity:** `P0` | **Owner:** `secops-engineer`
- **Files:** `package.json:68-97`, `package-lock.json`
- **Remediation:** Upgrade to **Angular `~22.3.4`** (`@angular/*`, `@angular/build`, TypeScript `~6.0.3`, plus vetted compatible PrimeNG / Storybook / Vitest versions matching `bug-smasher` and `gravitation` — run `scan_dependencies` before changing versions) to resolve all `@angular/*` `21.0.9` CVEs while advancing the runtime baseline to Angular 22. Simultaneously upgrade `dompurify` to `>=3.5.0` and resolve transitive `protobufjs`, `websocket-driver`, `@grpc/grpc-js`, `es-toolkit`, and `parse5` vulnerabilities (`2` critical, `13` high, `12` moderate). Only fall back to Angular `~21.2.28` if PrimeNG hits a hard, unresolvable peer/runtime incompatibility (documented explicitly in a PR note and ADR).
- **Acceptance Criteria:** App runs on Angular `22.3.x` (or documented `21.2.28` fallback if PrimeNG blocks 22); zero critical and zero high vulnerabilities in `npm audit --omit=dev`; build, typecheck, and test suites pass.
- **Verification:** `npm audit --omit=dev && npm run typecheck && npm run test && npm run build`

#### `AUD-002` — Migrate `preview.yml` to keyless OIDC/WIF targeting staging

- **Severity:** `P0` | **Owner:** `ci-engineer`
- **Files:** `.github/workflows/preview.yml:1-32`
- **Remediation:** Replace static `secrets.FIREBASE_SERVICE_ACCOUNT` with keyless OIDC/WIF (`id-token: write` + `google-github-actions/auth@v2`), target `path-logic-staging` (not prod `path-logic`), add `permissions:`, `concurrency:`, `timeout-minutes: 15`, and pin action versions.
- **Acceptance Criteria:** Zero static SA secrets in workflow; PR preview deploys cleanly to staging channel with minimal permissions.
- **Verification:** `grep -n "FIREBASE_SERVICE_ACCOUNT" .github/workflows/preview.yml`

#### `AUD-003` — Re-enable `color-contrast` and all disabled axe rules in Storybook

- **Severity:** `P0` | **Owner:** `qa-engineer`
- **Files:** `app/.storybook/preview.ts:378-386`, `app/.storybook/test-runner.ts:20-31`
- **Remediation:** Re-enable `color-contrast` and all disabled axe rules (`aria-dialog-name`, `aria-input-field-name`, `aria-required-children`, `button-name`, `aria-allowed-attr`, `aria-progressbar-name`, `aria-valid-attr-value`, `scrollable-region-focusable`). Fix surfaced component violations with `fe-engineer` (including pre-existing failing `test-storybook` suites blocking PR #4).
- **Acceptance Criteria:** Zero disabled axe rules in both files; `test-storybook` passes across stories with `color-contrast` active.
- **Verification:** `npm run build-storybook && npm run test-storybook`

#### `AUD-004` — Fix production CSP, add COOP, and secure Storybook Hosting targets

- **Severity:** `P0` | **Owner:** `secops-engineer`
- **Files:** `firebase.json:10-101`, `app/src/index.html:12-21`
- **Remediation:** Fix prod CSP: add `https://fonts.googleapis.com` (`style-src`) and `https://fonts.gstatic.com` (`font-src`), verify/add `https://storage.googleapis.com` (`connect-src`) for Bug Smasher GCS uploads, add `Cross-Origin-Opener-Policy: same-origin-allow-popups`, plan removal of `'unsafe-inline'` in `style-src`, and add security/cache headers to `storybook` & `storybook-staging`.
- **Acceptance Criteria:** Zero CSP console errors for Google Fonts or Bug Smasher uploads in headless Chrome; headers verified on all targets.
- **Verification:** `node -e "const c=require('./firebase.json'); console.log(c.hosting.map(h=>({t:h.target,h:!!h.headers})))"`

### P1 — High Priority (11 items)

#### `AUD-005` — Execute Angular deprecation & legacy-pattern sweep (~182 core hits + cleanup)

- **Severity:** `P1` | **Owner:** `fe-engineer`
- **Files:** `app/src/app/components/ui/calculator-input/calculator-input.component.ts:48-74`, `app/src/app/components/ui/brand-logo/brand-logo.component.ts:88-112`, `app/src/app/components/ui/skeleton/skeleton.component.ts:10`, `app/src/app/pages/recurring/recurring-dashboard.component.html:32-1026`, `app/src/app/components/export-import/mny-migration-dialog/mny-migration-dialog.component.html:274-2855`, `app/.storybook/preview.ts:8`, `package.json:68`, `test-setup.ts:3-6`
- **Remediation:** Remove `standalone: true` (`77` prod + `17` spec/story), migrate `@Input()` (`20`) → `input()`/`model()`, `@Output()`/`new EventEmitter` (`8`/`8`) → `output()`, `@HostListener()` (`14`) → `host: {}`, `[ngClass]` (`37`) / `[ngStyle]` (`1`) → native `[class]`/`[style]`; prune unused `@angular/animations`, `CommonModule` (`52`), `RouterModule` (`3`), `provideAnimationsAsync`, and `@angular/platform-browser-dynamic`.
- **Acceptance Criteria:** Zero `@Input()`/`@Output()`/`EventEmitter`/`@HostListener()`/`[ngClass]`/`[ngStyle]`/`standalone: true` in `app/src/`; build & tests green (consistent with Angular 22 standards).
- **Verification:** `grep -rnE "standalone:\s*true|@Input\(|@Output\(|new EventEmitter|@HostListener\(|\[ngClass\]|\[ngStyle\]" app/src/ | wc -l`

#### `AUD-006` — Eliminate all 4 production `any` usages

- **Severity:** `P1` | **Owner:** `fe-engineer`
- **Files:** `app/src/app/services/feature-flag/feature-flag.service.ts:155-156`, `app/src/app/services/posthog/posthog.service.ts:21-22`, `app/src/app/components/ledger/transaction-table/transaction-table.component.ts:89-90`
- **Remediation:** Eliminate all **`4` production `any` usages** (`3` `eslint-disable no-explicit-any` suppressions): type `CookieStore` event interface, return a typed no-op facade in `PostHogService`, and replace `ColumnDef<ITransaction, any>` with `ColumnDef<ITransaction, unknown>` or union cell types.
- **Acceptance Criteria:** Zero `any` and zero `eslint-disable.*no-explicit-any` in prod TS under `app/src/`.
- **Verification:** `grep -rn "no-explicit-any" app/src/ && npm run typecheck`

#### `AUD-007` — Fix WCAG 2.2 AA focus rings, skip link, scroll padding, and target sizes

- **Severity:** `P1` | **Owner:** `fe-engineer`
- **Files:** `app/src/styles.css:214,225,294,330-356,376-392,404-414`, `app/src/app/components/layout/app-shell/app-shell.component.html:26-49`, `app/src/app/components/layout/header/header.component.html:88-93`, `app/src/app/components/accounts/account-edit-form/account-edit-form.component.html:484,610`
- **Remediation:** Restore visible `:focus-visible` outlines (remove `outline: none !important` stripping on close/toggle/split-editor buttons), add skip-to-main-content link + `id="main-content"`, add `scroll-padding-top` / `scroll-margin-top` (SC 2.4.11), delete duplicate static `aria-label="Toggle theme"`, and verify/enlarge `28` small icon controls to `>= 24×24px` (SC 2.5.8).
- **Acceptance Criteria:** Keyboard traversal shows unobstructed `:focus-visible` rings; skip link focuses `<main>`; zero duplicate ARIA attrs; targets `>= 24×24px`.
- **Verification:** `npx eslint app/src/ && grep -rn "scroll-padding" app/src/styles.css`

#### `AUD-008` — Fix Mermaid dark-mode mismatch and add pre-paint theme script

- **Severity:** `P1` | **Owner:** `fe-engineer`
- **Files:** `app/src/app/services/mermaid/mermaid.service.ts:99,118`, `app/src/app/services/theme/theme.service.ts:36,101`, `app/src/index.html:1-25`
- **Remediation:** Fix Mermaid dark-mode mismatch (`mermaid.service.ts` checks `.dark` class while `ThemeService` sets `data-theme="dark"`): read `document.documentElement.getAttribute('data-theme') === 'dark'` (or inject `ThemeService`). Add inline pre-paint script in `app/src/index.html` to set `data-theme` before first paint (eliminates FOUC for light-mode OS users).
- **Acceptance Criteria:** Mermaid renders dark palette in dark mode and light palette in light mode; zero first-paint theme flash under light/dark OS emulation.
- **Verification:** `npx vitest run mermaid.service.spec.ts theme.service.spec.ts`

#### `AUD-009` — Replace hardcoded Storybook URL (`6006`) and fix logo-showcase link

- **Severity:** `P1` | **Owner:** `fe-engineer`
- **Files:** `app/src/app/pages/settings/settings-page.component.ts:153`, `app/src/app/pages/settings/style-guide/style-guide.component.html:109-111`
- **Remediation:** Replace hardcoded legacy Storybook URL `'http://localhost:6006'` with `environment` config aligned to `ports.json` (`4401` / AI `4701`). Copy or serve `docs/brand-identity/logo-showcase.html` (or update link target) and add `rel="noopener noreferrer"`.
- **Acceptance Criteria:** Zero hardcoded `6006` in `app/src/`; style-guide showcase link resolves without 404.
- **Verification:** `grep -rn "6006" app/src/ && ls -la app/public/logo-showcase.html`

#### `AUD-010` — Align Bug Smasher `allowedOrigins` on both hosted and local projects

- **Severity:** `P1` | **Owner:** `bug-triage-engineer`
- **Files:** External MCP config: hosted `proj_47248b0e42404658` & local `proj_bc37e3ded94e4089`
- **Remediation:** Update `widgetConfig.allowedOrigins` on **both** hosted and local Bug Smasher `Path Logic` projects to include `ports.json` origins (`http`/`https` `localhost` & `127.0.0.1` for `4308`, `4608`, `4500`, `4800`) and remove stale `4200`/`4201` entries. Verify upload CORS + CSP (`AUD-004`).
- **Acceptance Criteria:** Widget submits cleanly from `https://127.0.0.1:4308`, `4608`, `4500`, and `4800` on both environments.
- **Verification:** Query `list_projects` on `bug-smasher` & `bug-smasher-local` and verify `allowedOrigins`

#### `AUD-011` — Harden GitHub Actions workflows and `Makefile` deploy flags

- **Severity:** `P1` | **Owner:** `ci-engineer`
- **Files:** `.github/workflows/code-quality.yml:1-61`, `.github/workflows/deploy.yml:1-104`, `Makefile:54,109`
- **Remediation:** Add `permissions:`, `concurrency:` (`cancel-in-progress: true` on PR, `false` on deploy), and `timeout-minutes:`; replace hardcoded `6006` (`code-quality.yml:48-49`) with `4701`; pin `deepsourcelabs/test-coverage-action@master` and global `firebase-tools`; add `node scripts/verify-ports.mjs` CI gate; pass `--non-interactive` and explicit `--project` in `deploy.yml`/`Makefile:109`; replace `npm ci --force` with clean `npm ci`; add post-deploy HTTP smoke check; deduplicate quality job across workflows.
- **Acceptance Criteria:** All workflows declare `permissions`/`concurrency`/`timeout-minutes`, pass port check, deploy non-interactively, and run smoke probes.
- **Verification:** `grep -rnE "6006|@master|npm ci --force" .github/workflows/ Makefile`

#### `AUD-012` — Harden Playwright TLS handling, add `768px` viewport and theme matrix

- **Severity:** `P1` | **Owner:** `qa-engineer`
- **Files:** `e2e/playwright.config.ts:12,56-108`, `package.json:33`
- **Remediation:** Remove global `process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = '0'` (rely on Playwright `ignoreHTTPSErrors: true`); add `768px` tablet project and light/dark theme E2E assertions; forward `AGENT`/`AI_PORT_MODE` into `webServer.env`; tighten `@playwright/test` range in `package.json` from `^1.36.0` to `^1.58.2`.
- **Acceptance Criteria:** Headless E2E passes on `AGENT=1` AI port `4800` across `390px`/`768px`/`1280px+` in light & dark themes without global TLS disable.
- **Verification:** `AGENT=1 npm run e2e -- e2e/src/bug-smasher.spec.ts`

#### `AUD-013` — Harden `window.open`, DOM/SVG sinks, and `environment.e2e.ts`

- **Severity:** `P1` | **Owner:** `secops-engineer`
- **Files:** `app/src/app/services/ai-assistant-export/ai-assistant-export.service.ts:246-253`, `app/src/app/components/ui/markdown-viewer/markdown-viewer.component.ts:318,344`, `app/src/app/pages/settings/style-guide/style-guide.component.html:110`, `app/src/environments/environment.e2e.ts:13-20`
- **Remediation:** Null `printWindow.opener = null` after `window.open('', '_blank')` (or use sandboxed iframe/Blob URL); replace `title.innerHTML` with DOM element creation; sanitize Mermaid SVG via `DOMPurify.sanitize(..., { USE_PROFILES: { svg: true } })`; add `rel="noopener noreferrer"` in `style-guide.component.html:110`; repoint `environment.e2e.ts` from prod `path-logic` Firebase config to `path-logic-dev-93185`.
- **Acceptance Criteria:** Zero unnullified `window.open`, raw `innerHTML`, or unsanitized SVG DOM insertions; E2E env targets dev project only.
- **Verification:** `grep -rnE "innerHTML|window\.open" app/src/app/ && npm run test`

#### `AUD-014` — Author canonical root `README.md`

- **Severity:** `P1` | **Owner:** `tech-writer`
- **Files:** `README.md` (new)
- **Remediation:** Author canonical root `README.md` documenting local-first architecture (`Angular 22`, `sql.js` WASM, AES-256-GCM Drive sync), real layout (`app/`, `e2e/`, `scripts/`, `vendor/`), `ports.json` ports (`4308`/`4608`, `4401`/`4701`, `4500`/`4800`), `Makefile` targets, `.githooks` setup, Firebase Hosting targets, and Bug Smasher config generation.
- **Acceptance Criteria:** `README.md` exists at repo root, every command/path/port verified against repo files, Prettier-clean.
- **Verification:** `npx prettier --check README.md && test -f README.md`

#### `AUD-015` — Fix empty `app/package.json` and remove obsolete/untracked debris

- **Severity:** `P1` | **Owner:** `ci-engineer`
- **Files:** `app/package.json:1`, `migrations.json`, `.gitignore`
- **Remediation:** Fix empty `{}` `app/package.json` (either populate valid workspace metadata or remove `"app"` from root `workspaces`); delete tracked obsolete `migrations.json`; remove untracked local debris (`debug-storybook.log` containing a machine-local path, `0-trace.*`, `test.trace`). Document optional local Chrome extraction outside repo or keep gitignored.
- **Acceptance Criteria:** `app/package.json` is valid or removed from `workspaces`; zero machine-local paths in repo files.
- **Verification:** `node -e "const p=require('./app/package.json'); console.log(Object.keys(p))" && (grep -rn "/home/" debug-storybook.log docs/ app/ 2>/dev/null || true)`

### P2 — Medium Priority (6 items)

#### `AUD-016` — Complete test & Storybook `any` strict-typing sweep (578 hits)

- **Severity:** `P2` | **Owner:** `qa-engineer`
- **Files:** `app/src/app/pages/settings/dev/auth/dev-auth.component.spec.ts:33-37,214-252`, `app/src/app/pages/account-detail/account-detail.stories.spec.ts:118-296`, `app/src/app/pages/recurring/recurring-dashboard.stories.spec.ts:47-96`, `app/src/app/components/onboarding/new-account-dialog/new-account-dialog.component.spec.ts:46-94`, `app/src/app/app.component.stories.spec.ts:44-48`, `eslint.config.mjs:115-124`
- **Remediation:** Eliminate all **`578` test/story hits across `124` files** (`114` `*.spec.ts`, `91` `*.stories.ts`, `373` `*.stories.spec.ts`) — paired with `AUD-006` (`4` prod hits), resolves all `581` `: any`/`as any`/`Array<any>` + `1` generic `any`. Add typed mock/signal builders in `app/src/app/testing/` and re-enable `@typescript-eslint/no-explicit-any` for tests/stories.
- **Acceptance Criteria:** Zero `: any` / `as any` / `Array<any>` in `app/src/`; ESLint enforces `no-explicit-any` across specs and stories.
- **Verification:** `grep -rnE ":\s*any\b|\bas\s+any\b|Array<\s*any\s*>" app/src/ | wc -l && npx eslint .`

#### `AUD-017` — Pair remaining 2 stories and clear 26 ESLint Playwright warnings

- **Severity:** `P2` | **Owner:** `qa-engineer`
- **Files:** `app/src/app/components/ledger/account-augmentation-banner/account-augmentation-banner.component.stories.ts`, `app/src/app/pages/settings/dev/mny-inspector/mny-inspector.stories.ts`, `e2e/src/pages/app-shell.page.ts:44`, `e2e/src/attribute-bindings.spec.ts:15`, `e2e/src/resolver-inputs.spec.ts:22,38`, `e2e/src/helpers/test-utils.ts:18`, `e2e/src/overlay-behavior.spec.ts:8,79`
- **Remediation:** Add paired headless `*.stories.spec.ts` files for the `2` unpaired stories (`86/88` → `88/88`). Replace all `7` `page.waitForTimeout()` calls and resolve the `26` ESLint Playwright warnings (`no-conditional-in-test`, `no-conditional-expect`, `no-force-option`, `no-skipped-test`).
- **Acceptance Criteria:** `88/88` stories paired with `*.stories.spec.ts`; `npx eslint .` reports `0` warnings and `0` errors.
- **Verification:** `npx eslint e2e/src/ && npm run test`

#### `AUD-018` — Isolate `core/` from Angular and remove stale TS config aliases

- **Severity:** `P2` | **Owner:** `staff-engineer`
- **Files:** `app/src/app/core/errors/global-error-handler.ts:1-2`, `tsconfig.base.json:30-31`, `tsconfig.json:14-18,41`
- **Remediation:** Move `GlobalErrorHandler` out of `app/src/app/core/` (into `app/src/app/services/` or `infrastructure/`) so `core/` stays `100%` framework-free (`30/30`). Remove dangling `@feature-flags` alias in `tsconfig.base.json` and stale Next.js config in root `tsconfig.json`.
- **Acceptance Criteria:** Zero `@angular/*` imports in `app/src/app/core/`; zero Next.js or missing-path aliases in TS configs.
- **Verification:** `grep -rn "@angular/" app/src/app/core/ ; npm run typecheck`

#### `AUD-019` — Decompose oversized monolithic components and services

- **Severity:** `P2` | **Owner:** `staff-engineer`
- **Files:** `app/src/app/components/export-import/mny-migration-dialog/mny-migration-dialog.component.html` (`3,132` lines), `app/src/app/core/parsers/MNYParser.ts` (`2,788` lines), `app/src/app/lib/storage/SQLiteAdapter.ts` (`2,139` lines), `app/src/app/services/import-export/account-augmentation.service.ts` (`1,681` lines), `app/src/app/pages/settings/dev/mny-inspector/mny-inspector.component.html` (`1,548` lines), `app/src/app/lib/sync/MergeEngine.ts` (`1,075` lines)
- **Remediation:** Incrementally decompose oversized components, templates, and services into focused sub-components and domain modules (e.g., per-step wizard sub-components for `mny-migration-dialog`, per-entity merge strategies for `MergeEngine.ts`).
- **Acceptance Criteria:** Each extracted unit < `500` lines with preserved unit/story/E2E coverage and no behavior change.
- **Verification:** `wc -l app/src/app/components/export-import/mny-migration-dialog/mny-migration-dialog.component.html && npm run test`

#### `AUD-020` — Split oversized lazy chunks and tokenize 295 hex literals

- **Severity:** `P2` | **Owner:** `fe-engineer`
- **Files:** `angular.json:45-55`, `app/src/styles/_dialog-overrides.css:250-310`, `app/src/app/components/` (`295` hex literals)
- **Remediation:** Analyze and split oversized lazy chunks (`chunk-6PBQ2XOD.js` `1.5 MB`, `chunk-6FW5FN4I.js` `700 KB`, `chunk-IOPNYDCY.js` `634 KB`) via bundle visualizer / lazy routes for `mermaid`+`elkjs`+`cytoscape`. Replace hardcoded hex values in `_dialog-overrides.css` and component templates with semantic `--pl-*` tokens.
- **Acceptance Criteria:** Largest lazy chunk reduced significantly or justified via budget entry; `_dialog-overrides.css` uses `--pl-*` tokens only.
- **Verification:** `npm run build && ls -lhS dist/app/browser/*.js | head -n 5`

#### `AUD-021` — Rewrite or archive 71 stale doc references and broken links

- **Severity:** `P2` | **Owner:** `tech-writer`
- **Files:** `docs/reports/AUDIT_RESULTS.md:1-51`, `docs/architecture/monorepo.md:71,166-179,253`, `docs/architecture/technical-deep-dive.md:26-67,142`, `docs/architecture/accessibility-standards.md:280-281`, `docs/architecture/angular-application-architecture.md:403`, `.agent/rules/system-architecture.md`, `docs/infrastructure/vercel-full-setup.md`, `docs/reports/vercel-deployment-guide.md:23`, `docs/reports/why-vercel.md`
- **Remediation:** Rewrite or archive the `71` stale `nx`/`Vercel`/`husky`/`4200`/`6006`/`localhost:3000` references, replace `docs/reports/AUDIT_RESULTS.md` (defunct Next.js audit) with pointer to `PERSONA_AUDIT.md`, and fix broken link in `.agent/rules/system-architecture.md` → `docs/architecture/monorepo.md`.
- **Acceptance Criteria:** Zero broken relative links and zero misleading `nx`/`Vercel`/`husky`/`4200`/`6006` instructions across active docs.
- **Verification:** `npx prettier --check "docs/**/*.md"`

### P3 — Low Priority (4 items)

#### `AUD-022` — Adopt `linkedSignal`/`toSignal`/`resource` and TypeScript `enum`s

- **Severity:** `P3` | **Owner:** `fe-engineer`
- **Files:** `app/src/app/services/theme/theme.service.ts:4-5`, `app/src/app/components/ui/brand-logo/brand-logo.component.ts:83-86`, `app/src/app/pages/payees/form/payee-form.component.ts:97,112`
- **Remediation:** Adopt `linkedSignal()` / `toSignal()` / `resource()` where beneficial to simplify the `12` `.subscribe()` calls and `39` `effect()` blocks; convert option string unions (`ThemePreference`, `BrandLogoSize`, etc.) to `enum`s per global standards.
- **Acceptance Criteria:** Cleaner reactive state with fewer manual subscriptions; option types use explicit TypeScript `enum`s.
- **Verification:** `npm run typecheck && npm run test`

#### `AUD-023` — Add consistent Help trigger (WCAG SC 3.2.6) and verify form attrs

- **Severity:** `P3` | **Owner:** `fe-engineer`
- **Files:** `app/src/app/components/layout/sidebar-nav/sidebar-nav.component.html`, `app/src/app/components/layout/header/header.component.html`
- **Remediation:** Add a consistent Help/Docs trigger in the same relative order across desktop sidebar and mobile header/footer (WCAG 2.2 AA SC 3.2.6) and verify `autocomplete` / `aria-describedby` across remaining non-vault forms.
- **Acceptance Criteria:** Help trigger appears consistently across desktop & mobile views; form controls pass a11y smoke checks.
- **Verification:** `npm run build-storybook && npm run test-storybook`

#### `AUD-024` — Split read-only `npm run lint`, add Makefile aliases, and declutter root

- **Severity:** `P3` | **Owner:** `ci-engineer`
- **Files:** `package.json:14`, `Makefile:59,109`, `posthog-setup-report.md`
- **Remediation:** Split `npm run lint` (read-only `eslint .`) from `npm run lint:fix` (`eslint . --fix`) so agents/scripts never mutate inadvertently; add `verify-ports` / `deploy-dev` Makefile aliases; move `posthog-setup-report.md` into `docs/reports/`.
- **Acceptance Criteria:** `npm run lint` is read-only; Makefile supports `verify-ports` & `deploy-dev`; root markdown decluttered.
- **Verification:** `npm run lint && make -n verify-ports`

#### `AUD-025` — Add root `CONTRIBUTING.md`, `CHANGELOG.md`, and `LICENSE`

- **Severity:** `P3` | **Owner:** `tech-writer`
- **Files:** `CONTRIBUTING.md` (new), `CHANGELOG.md` (new), `LICENSE` (new)
- **Remediation:** Add `CONTRIBUTING.md` (PR-first workflow, verification gate, hook/port setup linking to `README.md`), `CHANGELOG.md`, and explicit `LICENSE` matching repo intent.
- **Acceptance Criteria:** Files exist at root, reference real `Makefile`/CI workflows without duplicating global rules, Prettier-clean.
- **Verification:** `npx prettier --check CONTRIBUTING.md CHANGELOG.md`

---

## 4. How to Act on This Report

Paste the prompt below into an agent session opened directly in `path-logic` to execute **all** `P0`–`P3` items (`AUD-001` through `AUD-025`, including the Angular 22 upgrade) across four sequenced PR waves:

```text
Work through ALL P* items (AUD-001 through AUD-025) in docs/reports/PERSONA_AUDIT.md across four sequenced PR waves on descriptive topic branches targeting develop (never push directly to develop or main; promote develop -> main with --merge once staging deploys are green):

- Wave 1 (P0 blockers):
  - AUD-001 (secops-engineer): upgrade to Angular ~22.3.4 (+ TypeScript ~6.0.3 and vetted compatible PrimeNG/Storybook/Vitest), dompurify >=3.5.0, and remediate protobufjs / websocket-driver / @grpc/grpc-js (run scan_dependencies before changing versions; verify npm audit --omit=dev; fall back to ~21.2.28 only on a hard unresolvable PrimeNG blocker).
  - AUD-002 (ci-engineer): verify preview.yml uses keyless WIF targeting path-logic-staging with explicit permissions, concurrency, and timeout-minutes.
  - AUD-003 (qa-engineer): re-enable color-contrast and all disabled axe rules in app/.storybook/preview.ts and app/.storybook/test-runner.ts, fixing surfaced UI contrast/ARIA violations (including the pre-existing failing test-storybook suites blocking PR #4).
  - AUD-004 (secops-engineer): fix firebase.json CSP (Google Fonts, Bug Smasher GCS upload origin if direct-signed), add COOP same-origin-allow-popups, and add security/cache headers to storybook targets.

- Wave 2 (P1 high priority): AUD-005 through AUD-015 (182 Angular deprecation sweep + prune CommonModule/RouterModule/@angular/animations, 4 prod `any` removals, WCAG 2.2 AA focus/skip-link/scroll-padding/target-size fixes, Mermaid dark-mode + pre-paint script, remove hardcoded 6006 + logo-showcase link, Bug Smasher allowedOrigins on both hosted & local projects, CI/Makefile hardening, Playwright TLS/768px/dark-theme fixes, DOM/window.open/Mermaid SVG/environment.e2e.ts hardening, root README.md, app/package.json + repo hygiene).

- Wave 3 (P2 medium priority): AUD-016 through AUD-021 (578 test/story `any` sweep + re-enable no-explicit-any, pair remaining 2 stories + clear 7 waitForTimeout & 26 ESLint Playwright warnings, move GlobalErrorHandler out of core/ + clean TS configs, decompose 1k-3.1k LOC monoliths, split 1.5 MB lazy chunk + tokenize 295 hex literals, rewrite/archive 71 stale doc refs & broken links).

- Wave 4 (P3 low priority): AUD-022 through AUD-025 (linkedSignal/toSignal/resource + enum polish, consistent Help trigger SC 3.2.6, read-only npm run lint + Makefile aliases + move posthog-setup-report.md, root CONTRIBUTING.md/CHANGELOG.md/LICENSE).

After each PR slice, run:
- node scripts/verify-ports.mjs
- npm run typecheck
- npx eslint . (read-only)
- npm run test
- npm run format-check
- npm run build
Watch PR checks and analyzer comments to green before merging to develop and verifying the staging deploy, then promote develop -> main (--merge) and verify https://path-logic.web.app/.
```

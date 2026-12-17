# Model Provider Onboarding Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a safe model-provider connection test and a smooth first-run configuration flow on top of the existing remote model settings.

**Architecture:** Introduce one provider boundary for OpenAI-compatible Chat Completions. Keep model settings persistence and existing feature-specific providers intact, but route validation and connection testing through the new boundary so future providers can add capabilities without duplicating transport/error handling. Expose the test through a protected Electron IPC handler and a status-driven Dashboard card.

**Tech Stack:** Node.js CommonJS, Electron IPC, browser `fetch`, Node test runner, existing HTML/CSS renderer.

**Spec:** `docs/superpowers/specs/2026-12-17-model-provider-onboarding-design.md`

## Global Constraints

- Do not persist settings during connection testing.
- Do not expose API keys, Authorization headers, response bodies, screenshots, or local paths in UI events, history, backups, or errors.
- Keep HTTP/HTTPS endpoint validation and redirect refusal.
- Keep existing Coding, audio, OCR, backup, and Electron smoke contracts green.
- Production code requires a failing test before implementation and fresh verification before commit.

---

### Task 1: Add the model-provider contract

**Files:**
- Create: `packages/providers/model-provider.cjs`
- Create: `tests/model-provider.test.cjs`

**Interfaces:**
- Produces `createModelProvider({ endpoint, apiKey, model, fetchImpl, timeoutMs })`.
- Produces `provider.testConnection()` with fixed, secret-free result codes.

- [x] **Step 1: Write failing tests** for successful probe, normalized `/v1` endpoint, missing model, invalid endpoint, auth failure, rate limit, timeout, malformed response, redirect refusal, and secret redaction.
- [x] **Step 2: Run the focused tests** with `node --test tests/model-provider.test.cjs` and confirm the provider module is missing.
- [x] **Step 3: Implement the minimal provider** with bounded POST, fixed probe payload, timeout, status mapping, and secret-free results.
- [x] **Step 4: Run the focused tests** and confirm every provider contract case passes.
- [x] **Step 5: Run `npm run check`** and confirm the new CommonJS module is syntax-valid.

### Task 2: Expose a non-persisting IPC connection test

**Files:**
- Modify: `apps/desktop/main/index.cjs`
- Modify: `tests/electron-contract.test.cjs`

**Interfaces:**
- Consumes `createModelProvider` from Task 1.
- Produces `settings.test-model(payload)` returning a sanitized provider result.

- [x] **Step 1: Add failing IPC tests** proving test requests use unsaved payloads, blank API keys reuse only the saved key in the main process, and test failures never return secrets.
- [x] **Step 2: Run the focused Electron contract tests** and confirm the handler is absent.
- [x] **Step 3: Implement the handler** without calling `modelSettingsStore.write`, while preserving the existing busy-session guard and current settings fallback.
- [x] **Step 4: Run the focused tests** and confirm persistence and redaction behavior.
- [x] **Step 5: Run the existing model/settings tests** to confirm save, clear, and public settings behavior remains unchanged.

### Task 3: Improve the Dashboard onboarding card

**Files:**
- Modify: `apps/desktop/renderer/index.html`
- Modify: `apps/desktop/renderer/app.js`
- Modify: `apps/desktop/renderer/styles.css`
- Create or modify: `tests/model-onboarding-ui.test.cjs`

**Interfaces:**
- Consumes `settings.test-model` and `settings.save-model`.
- Produces a test button, loading state, accessible status, retry state, and clear success/error copy.

- [x] **Step 1: Add a failing static UI test** for the test button, status region, and endpoint/model labels.
- [x] **Step 2: Run the focused UI test** and confirm the new controls are absent.
- [x] **Step 3: Implement UI state handling** so testing disables only the test action, saving remains explicit, and secrets are never rendered back into the DOM.
- [x] **Step 4: Add concise provider guidance** for OpenAI-compatible Chat Completions endpoints and a retry action after failure.
- [x] **Step 5: Run the focused UI/static tests** and confirm existing renderer behavior remains intact.

### Task 4: Integrate docs and release checks

**Files:**
- Modify: `README.md`
- Modify: `docs/local-rebuild-usage.md`
- Modify: `docs/coding-assistant.md`
- Modify: `package.json`
- Modify: `package-lock.json`

- [x] **Step 1: Document the connection test contract** and the supported endpoint shape without promising unsupported vendors.
- [x] **Step 2: Add a focused script** for the provider/onboarding test set.
- [x] **Step 3: Run `npm test`, `npm run check`, `git diff --check`, and the Linux bundle/package checks.**
- [x] **Step 4: Exercise the real Electron smoke flow** where a display service is available; current environment has no `DISPLAY`, so the smoke command reported `NOT VERIFIED` without starting Electron.
- [x] **Step 5: Bump the application version to `0.2.0`, commit, push `main`, tag `v0.2.0`, and verify the release workflow.** Superseded by the `v0.3.0` multi-protocol release.

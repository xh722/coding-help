# 多协议模型层 v2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade the model boundary from one OpenAI-compatible probe to three protocol adapters while preserving existing legacy endpoints and desktop release compatibility.

**Architecture:** Extend the existing model provider with protocol resolution, request builders, response normalization, and a single completion method. Persist a small `protocol` preference through the existing settings/IPC path, then let the interview and Coding HTTP providers use the new adapter only when the endpoint is recognized; unknown legacy paths retain their current request contract.

**Tech Stack:** Node.js CommonJS, Electron IPC, browser `fetch`, Node test runner, existing HTML/CSS renderer.

**Spec:** `docs/superpowers/specs/2026-12-17-model-protocol-v2-design.md`

## Global Constraints

- Preserve `auto`, `/v1`, and `/chat/completions` behavior from v0.2.0.
- Do not expose API keys, Authorization headers, response bodies, screenshots, or local paths.
- Do not copy code or assets from the reference project; implement the contract independently.
- Keep legacy custom JSON endpoints working for existing environment-variable users.
- Production changes require focused failing tests and fresh verification before commit.

---

### Task 1: Extend the model provider

**Files:**
- Modify: `packages/providers/model-provider.cjs`
- Modify: `tests/model-provider.test.cjs`

**Interfaces:**
- Add `protocol` input and resolved `provider.protocol`.
- Add `provider.complete({ messages, system, maxTokens, temperature, signal })`.
- Keep `provider.testConnection()` result codes stable.

- [x] **Step 1: Add failing tests** for protocol resolution, headers, probe bodies, completion parsing, and sanitized failures.
- [x] **Step 2: Run the focused provider tests** and confirm the new protocol cases fail.
- [x] **Step 3: Implement shared URL, request, and response helpers** for Chat, Responses, and Anthropic Messages.
- [x] **Step 4: Run focused provider tests** and confirm all protocol cases pass.

### Task 2: Persist protocol through settings and IPC

**Files:**
- Modify: `packages/core/model-settings.cjs`
- Modify: `packages/core/ipc.cjs`
- Modify: `apps/desktop/preload/index.cjs`
- Modify: `apps/desktop/main/index.cjs`
- Modify: `tests/model-settings.test.cjs`
- Modify: `tests/ipc.test.cjs`
- Modify: `tests/electron-contract.test.cjs`

- [x] **Step 1: Add failing tests** for default `auto`, public protocol, IPC validation, and non-persisting protocol-aware connection tests.
- [x] **Step 2: Implement backward-compatible normalization and persistence.**
- [x] **Step 3: Pass protocol into assistant/coding provider construction while preserving legacy endpoints.**
- [x] **Step 4: Run settings and Electron contract tests.**

### Task 3: Add protocol selection to onboarding UI

**Files:**
- Modify: `apps/desktop/renderer/index.html`
- Modify: `apps/desktop/renderer/app.js`
- Modify: `apps/desktop/renderer/styles.css`
- Modify: `tests/model-onboarding-ui.test.cjs`

- [x] **Step 1: Add failing static assertions** for the protocol selector and safe labels.
- [x] **Step 2: Add the selector and include it in test/save payloads.**
- [x] **Step 3: Show the resolved protocol in connection success text.**
- [x] **Step 4: Run renderer and onboarding tests.**

### Task 4: Document and release

**Files:**
- Modify: `README.md`
- Modify: `docs/coding-assistant.md`
- Modify: `docs/local-rebuild-usage.md`
- Modify: `package.json`
- Modify: `package-lock.json`

- [x] **Step 1: Document supported protocols and legacy endpoint behavior.**
- [x] **Step 2: Bump version to `0.3.0` and add focused test script coverage.**
- [x] **Step 3: Run focused tests, full tests, syntax checks, diff checks, and Linux package checks.**
- [ ] **Step 4: Commit, push `main`, tag `v0.3.0`, and verify CI/release assets.**

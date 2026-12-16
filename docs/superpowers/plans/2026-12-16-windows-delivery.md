# Windows Delivery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the verified Windows portable bundle into a diagnosable, installable release artifact without weakening the existing security and source-integrity gates.

**Architecture:** Keep the portable bundle as the single source payload. Generate an Inno Setup script from that bundle, compile a Windows installer on the GitHub Windows runner, and publish the installer alongside the ZIP. Harden the packaged Electron smoke with stage-aware diagnostics so CI failures identify the failing boundary instead of timing out silently.

**Tech Stack:** Node.js CommonJS build/check scripts, Electron 39, Playwright Electron API, Inno Setup 6 on the GitHub Windows runner, Node test runner, GitHub Actions.

**Spec:** `docs/ROADMAP.md`

## Global Constraints

- Do not include original InterviewCoder binaries, native agents, API keys, or user data in any release artifact.
- Keep `resources/app` as the only application payload and preserve the existing SHA-256 bundle manifest.
- Installer shortcuts must launch the embedded Electron runtime with the embedded app path.
- CI must build and exercise the installer on a real Windows runner; Linux must remain green independently.
- Production changes require a failing test before implementation and fresh verification before commit or release claims.

### Task 1: Make packaged Windows smoke diagnosable

**Files:**
- Modify: `tools/electron-windows-smoke.cjs`
- Create: `tests/electron-windows-smoke.test.cjs`

**Interfaces:**
- `formatDiagnostics(state)` returns a stable, secret-free diagnostic string for smoke failures.
- `runSmoke(options)` executes the Windows smoke flow and accepts injected Electron launcher/timeouts for unit testing.

- [x] Write a failing test proving diagnostics include the current phase, URL, auth badge, OCR status, page errors, and captured process output.
- [x] Run the focused test and confirm it fails because the diagnostic helper is absent.
- [x] Implement stage tracking, page/console/request/crash listeners, process stdout/stderr capture, and a cleanup-safe failure reporter.
- [x] Run the focused test and the existing smoke/static tests.

### Task 2: Generate and validate a Windows installer

**Files:**
- Create: `tools/build-windows-installer.cjs`
- Create: `tools/check-windows-installer.cjs`
- Create: `tests/windows-installer.test.cjs`
- Modify: `package.json`

**Interfaces:**
- `renderInstallerScript({ bundle, outputDir, version })` returns a complete Inno Setup script.
- `buildInstaller(bundle, output, options)` compiles the script with `ISCC.exe` and writes an installer manifest.
- `checkWindowsInstaller(installer, manifest, expectedRevision)` validates the installer and its source bundle relationship.

- [x] Write failing tests for Inno Setup shortcuts, uninstall metadata, source payload, manifest generation, and revision mismatch rejection.
- [x] Run the focused tests and confirm the missing builder/checker behavior fails.
- [x] Implement the script renderer, compiler discovery/injection, installer manifest, and checker.
- [x] Add `build:windows-installer` and `check:windows-installer` scripts.
- [x] Run focused tests and the complete Node test suite.

### Task 3: Wire Windows CI and documentation

**Files:**
- Modify: `.github/workflows/release.yml`
- Modify: `README.md`
- Modify: `docs/ROADMAP.md`
- Modify: `docs/local-rebuild-usage.md`

**Interfaces:**
- Windows CI installs Inno Setup, builds/checks the installer, installs it silently into a temporary directory, runs the packaged smoke from the installed files, uninstalls it, and publishes the setup executable plus manifest.

- [x] Add Windows installer build, install/uninstall smoke, and release asset staging.
- [x] Update download instructions and remaining roadmap status without claiming unsigned artifacts are signed.
- [x] Run syntax checks, tests, Linux package checks, and all available local bundle checks.

### Task 4: Version, commit, and publish

**Files:**
- Modify: `package.json`
- Modify: `package-lock.json`

- [x] Bump the application version to `0.1.10` after bundling the desktop runtime's required tool modules.
- [x] Re-run release-facing checks and inspect the complete diff.
- [ ] Commit the changes, push `main`, create tag `v0.1.10`, and push the tag.

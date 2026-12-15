#!/usr/bin/env python3
"""Provision and verify an explicitly requested local faster-whisper runtime.

The command is intentionally opt-in for mutation and model downloads. A plain
run only checks the active Python environment and never creates a virtualenv,
installs packages, or contacts a model host.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any, Callable


REPOSITORY_ROOT = Path(__file__).parents[1]
DEFAULT_VENV = REPOSITORY_ROOT / ".runtime" / "asr-venv"
DEFAULT_REQUIREMENTS = REPOSITORY_ROOT / "services" / "local-asr" / "requirements.txt"
DEFAULT_PREFLIGHT = REPOSITORY_ROOT / "tools" / "asr_runtime_preflight.py"
DEFAULT_SERVER = REPOSITORY_ROOT / "services" / "local-asr" / "faster_whisper_server.py"
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 43123
DEFAULT_COMMAND_TIMEOUT_SECONDS = 180
DEFAULT_PIP_TIMEOUT_SECONDS = 30


class SetupError(ValueError):
    """A fixed, safe setup error suitable for CLI output."""


def python_executable(venv: Path, *, platform: str = sys.platform) -> Path:
    if platform == "win32":
        return venv / "Scripts" / "python.exe"
    return venv / "bin" / "python"


def _validate_loopback_host(host: str) -> str:
    if host not in {"127.0.0.1", "localhost", "::1"}:
        raise SetupError("ASR setup only permits a loopback host")
    return "127.0.0.1" if host == "localhost" else host


def _validate_port(port: int) -> int:
    if isinstance(port, bool) or not isinstance(port, int) or not 1 <= port <= 65535:
        raise SetupError("ASR setup port is invalid")
    return port


def build_server_command(
    selected_python: Path,
    *,
    model: str,
    port: int = DEFAULT_PORT,
    host: str = DEFAULT_HOST,
    server_path: Path = DEFAULT_SERVER,
    download_root: Path | None = None,
    allow_model_download: bool = False,
    device: str = "cpu",
    compute_type: str = "int8",
    cpu_threads: int = 4,
) -> list[str]:
    if not isinstance(model, str) or not model.strip():
        raise SetupError("ASR model is required")
    if not isinstance(device, str) or not device.strip() or not isinstance(compute_type, str) or not compute_type.strip():
        raise SetupError("ASR runtime configuration is invalid")
    if isinstance(cpu_threads, bool) or not isinstance(cpu_threads, int) or cpu_threads < 1:
        raise SetupError("ASR CPU thread count is invalid")
    command = [
        str(selected_python),
        str(server_path),
        "--host",
        _validate_loopback_host(host),
        "--port",
        str(_validate_port(port)),
        "--model",
        model,
        "--device",
        device,
        "--compute-type",
        compute_type,
        "--cpu-threads",
        str(cpu_threads),
    ]
    if download_root is not None:
        command.extend(("--download-root", str(download_root)))
    if allow_model_download:
        command.append("--allow-model-download")
    return command


def _completed_ok(completed: Any) -> bool:
    return getattr(completed, "returncode", 1) == 0


def _run(
    command: list[str],
    *,
    runner: Callable[..., Any],
    cwd: Path | None = None,
    timeout_seconds: int = DEFAULT_COMMAND_TIMEOUT_SECONDS,
) -> Any:
    try:
        return runner(
            command,
            cwd=str(cwd) if cwd else None,
            capture_output=True,
            text=True,
            check=False,
            timeout=timeout_seconds,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None


def _preflight_result(completed: Any) -> dict[str, Any]:
    stdout = getattr(completed, "stdout", "") if completed is not None else ""
    if isinstance(stdout, str):
        try:
            payload = json.loads(stdout)
        except (TypeError, ValueError):
            payload = None
        if isinstance(payload, dict) and isinstance(payload.get("ok"), bool) and isinstance(payload.get("code"), str):
            return {
                "ok": payload["ok"],
                "code": payload["code"],
                "message": payload.get("message") if isinstance(payload.get("message"), str) else "",
            }
    return {"ok": False, "code": "ASR_PREFLIGHT_FAILED", "message": "ASR runtime preflight failed."}


def _result(
    *,
    ok: bool,
    code: str,
    message: str,
    selected_python: Path,
    python_source: str,
    server_command: list[str] | None = None,
    actions: list[str] | None = None,
    host: str = DEFAULT_HOST,
    port: int = DEFAULT_PORT,
) -> dict[str, Any]:
    result: dict[str, Any] = {
        "ok": ok,
        "code": code,
        "message": message,
        "python": {"source": python_source, "executable": str(selected_python)},
        "actions": list(actions or []),
    }
    if server_command is not None:
        result["server"] = {"host": host, "port": port, "command": server_command}
    return result


def setup_runtime(
    *,
    model: str | None,
    venv: Path = DEFAULT_VENV,
    install: bool = False,
    allow_model_download: bool = False,
    command_runner: Callable[..., Any] = subprocess.run,
    current_python: Path = Path(sys.executable),
    requirements_path: Path = DEFAULT_REQUIREMENTS,
    preflight_path: Path = DEFAULT_PREFLIGHT,
    server_path: Path = DEFAULT_SERVER,
    model_cache: Path | None = None,
    host: str = DEFAULT_HOST,
    port: int = DEFAULT_PORT,
    device: str = "cpu",
    compute_type: str = "int8",
    cpu_threads: int = 4,
) -> dict[str, Any]:
    if not isinstance(model, str) or not model.strip():
        return _result(
            ok=False,
            code="ASR_MODEL_MISSING",
            message="a model path or named model is required",
            selected_python=current_python,
            python_source="current",
        )
    try:
        _validate_loopback_host(host)
        _validate_port(port)
    except SetupError as error:
        return _result(ok=False, code="ASR_SETUP_INVALID", message=str(error), selected_python=current_python, python_source="current")

    venv = Path(venv).expanduser()
    venv_python = python_executable(venv)
    model_cache = Path(model_cache).expanduser() if model_cache is not None else venv.parent / "models"
    actions: list[str] = []
    selected_python = current_python
    python_source = "current"

    if install:
        if not venv_python.exists():
            created = _run([str(current_python), "-m", "venv", str(venv)], runner=command_runner, cwd=REPOSITORY_ROOT)
            if not _completed_ok(created):
                return _result(
                    ok=False,
                    code="ASR_SETUP_FAILED",
                    message="unable to create the ASR virtual environment",
                    selected_python=venv_python,
                    python_source="venv",
                    actions=actions,
                    host=host,
                    port=port,
                )
            actions.append("created virtual environment")
        selected_python = venv_python
        python_source = "venv"
        installed = _run(
            [
                str(selected_python),
                "-m",
                "pip",
                "install",
                "--disable-pip-version-check",
                "--no-input",
                "--timeout",
                str(DEFAULT_PIP_TIMEOUT_SECONDS),
                "--retries",
                "1",
                "-r",
                str(requirements_path),
            ],
            runner=command_runner,
            cwd=REPOSITORY_ROOT,
            timeout_seconds=DEFAULT_COMMAND_TIMEOUT_SECONDS,
        )
        if not _completed_ok(installed):
            return _result(
                ok=False,
                code="ASR_SETUP_FAILED",
                message="unable to install the ASR runtime",
                selected_python=selected_python,
                python_source=python_source,
                actions=actions,
                host=host,
                port=port,
            )
        actions.append("installed faster-whisper runtime")
    elif venv_python.exists():
        selected_python = venv_python
        python_source = "venv"

    preflight_command = [str(selected_python), str(preflight_path), "--model", model, "--download-root", str(model_cache), "--json"]
    if allow_model_download:
        preflight_command.append("--allow-model-download")
    preflight = _run(preflight_command, runner=command_runner, cwd=REPOSITORY_ROOT)
    checked = _preflight_result(preflight)
    if not checked["ok"]:
        return _result(
            ok=False,
            code=checked["code"],
            message=checked["message"] or "ASR runtime is not ready.",
            selected_python=selected_python,
            python_source=python_source,
            actions=actions,
            host=host,
            port=port,
        )

    try:
        server_command = build_server_command(
            selected_python,
            model=model,
            port=port,
            host=host,
            server_path=server_path,
            download_root=model_cache,
            allow_model_download=allow_model_download,
            device=device,
            compute_type=compute_type,
            cpu_threads=cpu_threads,
        )
    except SetupError as error:
        return _result(
            ok=False,
            code="ASR_SETUP_INVALID",
            message=str(error),
            selected_python=selected_python,
            python_source=python_source,
            actions=actions,
        )
    actions.append("verified faster-whisper runtime and model")
    return _result(
        ok=True,
        code="ASR_SETUP_READY",
        message="faster-whisper runtime and model are ready",
        selected_python=selected_python,
        python_source=python_source,
        server_command=server_command,
        actions=actions,
        host=host,
        port=port,
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Check or explicitly provision the local faster-whisper runtime.")
    parser.add_argument("--model", default=os.environ.get("WHISPER_MODEL"), help="local model directory or named model")
    parser.add_argument("--venv", default=os.environ.get("CODING_HELP_ASR_VENV", str(DEFAULT_VENV)))
    parser.add_argument("--install", action="store_true", help="create the venv and install the pinned runtime")
    parser.add_argument("--allow-model-download", action="store_true", help="allow a named model to download during verification")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--json", action="store_true", dest="json_output", help="print a machine-readable JSON report")
    args = parser.parse_args(argv)
    result = setup_runtime(
        model=args.model,
        venv=Path(args.venv),
        install=args.install,
        allow_model_download=args.allow_model_download,
        port=args.port,
    )
    if args.json_output:
        print(json.dumps(result, ensure_ascii=False, sort_keys=True))
    elif result["ok"]:
        print(f"ASR setup verified: {result['message']}")
        print("Start command:")
        print(" ".join(result["server"]["command"]))
    else:
        print(f"NOT VERIFIED: {result['message']}")
        if not args.install:
            print("Re-run with --install to provision the pinned local runtime, or configure an existing environment.")
    return 0 if result["ok"] else 2


if __name__ == "__main__":
    raise SystemExit(main())

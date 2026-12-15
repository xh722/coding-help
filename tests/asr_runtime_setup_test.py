import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).parents[1] / "tools"))
import asr_runtime_setup as setup  # noqa: E402


class AsrRuntimeSetupTests(unittest.TestCase):
    def test_python_executable_uses_platform_specific_path(self):
        self.assertEqual(
            setup.python_executable(Path("/tmp/asr-venv"), platform="linux"),
            Path("/tmp/asr-venv/bin/python"),
        )
        self.assertEqual(
            setup.python_executable(Path("C:/asr-venv"), platform="win32"),
            Path("C:/asr-venv/Scripts/python.exe"),
        )

    def test_build_server_command_is_loopback_only_and_uses_selected_python(self):
        command = setup.build_server_command(
            Path("/tmp/asr-venv/bin/python"),
            model="/models/whisper",
            port=43210,
            server_path=Path("/repo/services/local-asr/faster_whisper_server.py"),
            download_root=Path("/tmp/asr-model-cache"),
        )
        self.assertEqual(command[:4], ["/tmp/asr-venv/bin/python", "/repo/services/local-asr/faster_whisper_server.py", "--host", "127.0.0.1"])
        self.assertIn("43210", command)
        self.assertIn("/models/whisper", command)
        self.assertNotIn("0.0.0.0", command)
        self.assertNotIn("--allow-model-download", command)

    def test_setup_reports_the_requested_server_port(self):
        def runner(command, **_kwargs):
            return SimpleNamespace(
                returncode=0,
                stdout=json.dumps({"ok": True, "code": "ASR_READY", "message": "faster-whisper model loaded"}),
                stderr="",
            )

        result = setup.setup_runtime(
            model="tiny",
            venv=Path("/tmp/no-setup-venv"),
            command_runner=runner,
            current_python=Path("/usr/bin/python3"),
            preflight_path=Path("/repo/tools/asr_runtime_preflight.py"),
            server_path=Path("/repo/services/local-asr/faster_whisper_server.py"),
            port=43210,
        )

        self.assertTrue(result["ok"])
        self.assertEqual(result["server"]["port"], 43210)
        self.assertIn("43210", result["server"]["command"])

    def test_check_uses_current_python_without_mutation(self):
        calls = []

        def runner(command, **_kwargs):
            calls.append(command)
            return SimpleNamespace(
                returncode=0,
                stdout=json.dumps({"ok": True, "code": "ASR_READY", "message": "faster-whisper model loaded"}),
                stderr="",
            )

        with tempfile.TemporaryDirectory() as directory:
            result = setup.setup_runtime(
                model="/models/whisper",
                venv=Path(directory) / "missing-venv",
                install=False,
                command_runner=runner,
                current_python=Path("/usr/bin/python3"),
                preflight_path=Path("/repo/tools/asr_runtime_preflight.py"),
                server_path=Path("/repo/services/local-asr/faster_whisper_server.py"),
            )

        self.assertTrue(result["ok"])
        self.assertEqual(result["code"], "ASR_SETUP_READY")
        self.assertEqual(result["python"]["source"], "current")
        self.assertEqual(calls[0][0], "/usr/bin/python3")
        self.assertIn("--json", calls[0])
        self.assertNotIn("-m", calls[0])
        self.assertIn("--download-root", result["server"]["command"])

    def test_install_creates_venv_installs_requirements_and_allows_named_model_download(self):
        calls = []

        def runner(command, **_kwargs):
            calls.append(command)
            if any("asr_runtime_preflight.py" in item for item in command):
                return SimpleNamespace(
                    returncode=0,
                    stdout=json.dumps({"ok": True, "code": "ASR_READY", "message": "faster-whisper model loaded"}),
                    stderr="",
                )
            return SimpleNamespace(returncode=0, stdout="", stderr="")

        with tempfile.TemporaryDirectory() as directory:
            venv = Path(directory) / "asr-venv"
            result = setup.setup_runtime(
                model="tiny",
                venv=venv,
                install=True,
                allow_model_download=True,
                command_runner=runner,
                current_python=Path("/usr/bin/python3"),
                requirements_path=Path("/repo/services/local-asr/requirements.txt"),
                preflight_path=Path("/repo/tools/asr_runtime_preflight.py"),
                server_path=Path("/repo/services/local-asr/faster_whisper_server.py"),
            )

        self.assertTrue(result["ok"])
        self.assertEqual(result["python"]["source"], "venv")
        self.assertEqual(calls[0][:3], ["/usr/bin/python3", "-m", "venv"])
        self.assertEqual(calls[1][1:4], ["-m", "pip", "install"])
        self.assertIn("--timeout", calls[1])
        self.assertIn("--retries", calls[1])
        self.assertIn("--allow-model-download", calls[2])
        self.assertIn("--model", calls[2])
        self.assertIn("tiny", calls[2])
        self.assertIn("--allow-model-download", result["server"]["command"])

    def test_failure_does_not_expose_subprocess_output(self):
        def runner(_command, **_kwargs):
            return SimpleNamespace(returncode=1, stdout="", stderr="/private/model token=secret")

        with tempfile.TemporaryDirectory() as directory:
            result = setup.setup_runtime(
                model="tiny",
                venv=Path(directory) / "asr-venv",
                install=True,
                command_runner=runner,
                current_python=Path("/usr/bin/python3"),
            )

        self.assertFalse(result["ok"])
        self.assertEqual(result["code"], "ASR_SETUP_FAILED")
        self.assertNotIn("/private/model", json.dumps(result))
        self.assertNotIn("secret", json.dumps(result))


if __name__ == "__main__":
    unittest.main()

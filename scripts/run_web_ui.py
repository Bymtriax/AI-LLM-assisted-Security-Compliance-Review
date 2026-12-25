"""Run the local API and static web UI together."""

import os
import subprocess
import sys
import time
import webbrowser
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
UI_URL = "http://127.0.0.1:5173"
UI_DIR = ROOT / "src" / "web_ui"


def main() -> int:
    processes: list[subprocess.Popen[bytes]] = []
    try:
        api_env = os.environ.copy()
        api_env["WEB_API_ALLOWED_ORIGINS"] = UI_URL
        processes.append(
            subprocess.Popen(
                [sys.executable, str(ROOT / "scripts" / "run_web_api.py")],
                cwd=ROOT,
                env=api_env,
            )
        )
        ui_server_code = (
            "import functools, http.server; "
            "http.server.SimpleHTTPRequestHandler.extensions_map.update({'.mjs': 'text/javascript', '.js': 'text/javascript'}); "
            f"handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory={str(UI_DIR)!r}); "
            "http.server.ThreadingHTTPServer(('127.0.0.1', 5173), handler).serve_forever()"
        )
        processes.append(
            subprocess.Popen(
                [sys.executable, "-c", ui_server_code],
                cwd=ROOT,
            )
        )
        print(f"Open {UI_URL} after both servers start. Press Ctrl+C to stop.", flush=True)
        time.sleep(1.5)
        if all(process.poll() is None for process in processes):
            webbrowser.open(UI_URL)
        while all(process.poll() is None for process in processes):
            time.sleep(0.5)
        print("A server stopped; closing the other one.", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 0
    except OSError as exc:
        print(f"Could not start servers: {exc}", file=sys.stderr)
        return 1
    finally:
        for process in processes:
            if process.poll() is None:
                process.terminate()
        for process in processes:
            process.wait()


if __name__ == "__main__":
    raise SystemExit(main())

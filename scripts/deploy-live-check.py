"""Early, read-only public check. Final release acceptance is a separate step."""
from concurrent.futures import ThreadPoolExecutor
import json
import subprocess
import sys
import time


def fetch(url):
    return subprocess.check_output(["curl", "-fsS", "--max-time", "8", "--connect-timeout", "3",
                                    "-H", "Cache-Control: no-cache", url], timeout=10)


def verified(build, read=fetch):
    urls = ("https://estio.co/api/health", "https://estio.co/api/version", "https://substo.com/sign-in")
    with ThreadPoolExecutor(max_workers=3) as pool:
        health, version, signin = pool.map(read, urls)
    return bool(build and json.loads(health).get("status") == "ok" and
                json.loads(version).get("buildId") == build and build.encode() in signin)


if __name__ == "__main__":
    build = sys.argv[1]
    if not verified(build):
        sys.exit("Public responses do not confirm the published build yet")
    print(f"PUBLIC_BUILD_VERIFIED build={build} epoch={int(time.time())} "
          "estio.co substo.com (service and retirement checks pending)", flush=True)

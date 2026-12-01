"""發佈前資安檢查（資安規範第 6 節）：能自動檢查的項目一次跑完，最後列出要手動確認的項目。

用法：python scripts/security_check.py      全部通過回傳 0
"""
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_vendor  # noqa: E402

KEY = re.compile(r"sk-ant-[A-Za-z0-9_-]{20,}")
TEXT_EXT = {".js", ".mjs", ".py", ".html", ".css", ".md", ".txt", ".json", ".bat", ".yml", ".yaml", ".toml", ".cfg", ".ini"}

# 允許的 innerHTML：右邊只能是工具自己產生、已跳脫的 HTML（資安規範 3.2）
INNER_OK = [
    re.compile(r"innerHTML = toHtml\("),
    re.compile(r"innerHTML = p \? toHtml\("),
    re.compile(r"innerHTML = toPrintHtml\("),
    re.compile(r"innerHTML = TOOLBAR_HTML;"),
    re.compile(r"innerHTML = '';"),
    re.compile(r"\$\('\.annColors'\)\.innerHTML = Object\.entries\(COLORS\)"),
]

MANUAL = [
    "用 start.bat 開啟工具，按 F12 看 Console：沒有 CSP 違規訊息（含語音辨識時）。",
    "開一份備份檔與同步資料夾裡的 json，確認沒有 sk-ant- 開頭的金鑰。",
]


def tracked_files(root: Path = ROOT) -> list[Path]:
    try:
        out = subprocess.run(["git", "ls-files"], cwd=root, capture_output=True, text=True, encoding="utf-8", check=True).stdout
        return [root / line for line in out.splitlines() if line]
    except (OSError, subprocess.CalledProcessError):
        return [p for p in root.rglob("*") if p.is_file() and ".git" not in p.parts and ".venv" not in p.parts]


def find_keys(files: list[Path]) -> list[str]:
    hits = []
    for f in files:
        if f.suffix.lower() not in TEXT_EXT or not f.exists() or "vendor" in f.parts:
            continue
        for i, line in enumerate(f.read_text(encoding="utf-8", errors="ignore").splitlines(), 1):
            if KEY.search(line):
                hits.append(f"{f.name}:{i}")
    return hits


def bad_inner_html(js_dir: Path) -> list[str]:
    out = []
    for f in sorted(js_dir.glob("*.js")):
        for i, line in enumerate(f.read_text(encoding="utf-8").splitlines(), 1):
            if "innerHTML" not in line or line.strip().startswith("//"):
                continue
            if not any(p.search(line) for p in INNER_OK):
                out.append(f"{f.name}:{i}: {line.strip()[:80]}")
    return out


def csp_problems(index_html: str) -> list[str]:
    m = re.search(r'http-equiv="Content-Security-Policy" content="([^"]+)"', index_html)
    if not m:
        return ["index.html 沒有 CSP"]
    csp = m.group(1)
    probs = []
    if "'unsafe-eval'" in csp:
        probs.append("CSP 含 'unsafe-eval'")
    script = re.search(r"script-src ([^;]+)", csp)
    if not script or "'unsafe-inline'" in script.group(1):
        probs.append("CSP 的 script-src 缺少或允許行內腳本")
    for host in ("jsdelivr", "unpkg", "anthropic"):
        if host in csp:
            probs.append(f"CSP 不應開放 {host}")
    if "object-src 'none'" not in csp:
        probs.append("CSP 缺少 object-src 'none'")
    if re.search(r"\son[a-z]+=", index_html):
        probs.append("index.html 有行內事件屬性（onclick= 等）")
    return probs


def unpinned(requirements: str) -> list[str]:
    out = []
    for line in requirements.splitlines():
        line = line.split("#", 1)[0].strip()
        if line and "==" not in line:
            out.append(line)
    return out


def server_problems(serve_py: str) -> list[str]:
    return [] if re.search(r'^HOST = "127\.0\.0\.1"$', serve_py, re.M) else ["serve.py 沒有只綁定 127.0.0.1"]


def gitignore_missing(gitignore: str) -> list[str]:
    need = ["transcriber/output/", ".venv/", "*.srt", "*備份*.json"]
    lines = {l.strip() for l in gitignore.splitlines()}
    return [n for n in need if n not in lines]


def run() -> list[tuple[str, list[str]]]:
    read = lambda p: (ROOT / p).read_text(encoding="utf-8")  # noqa: E731
    return [
        ("沒有 API 金鑰（sk-ant-）", find_keys(tracked_files())),
        ("innerHTML 只用已跳脫的內容", bad_inner_html(ROOT / "app" / "js")),
        ("CSP 仍在且沒有放寬", csp_problems(read("app/index.html"))),
        ("app/vendor/ 檔案與雜湊一致", check_vendor.check()),
        ("requirements.txt 鎖定版本", unpinned(read("transcriber/requirements.txt"))),
        ("start.bat 伺服器只綁定 127.0.0.1", server_problems(read("scripts/serve.py"))),
        (".gitignore 涵蓋輸出、環境、字幕、備份", gitignore_missing(read(".gitignore"))),
    ]


def main() -> int:
    failed = 0
    for name, problems in run():
        print(("✓ " if not problems else "✗ ") + name)
        for p in problems:
            print("    - " + p)
        failed += bool(problems)
    print("\n請手動確認：")
    for m in MANUAL:
        print("  □ " + m)
    print(f"\n自動檢查：{'全部通過' if not failed else f'{failed} 項未通過'}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())

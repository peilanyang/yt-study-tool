"""檢查 app/vendor/ 的第三方程式庫沒被改動（資安規範 3.3）。

用法：
    python scripts/check_vendor.py           檢查，全部一致回傳 0
    python scripts/check_vendor.py --update  重新計算並寫入 SHA384SUMS（只在核准升級後使用）

SHA384SUMS 每行格式：「<SHA-384 十六進位>  <相對於 app/vendor/ 的路徑>」。
"""
import hashlib
import sys
from pathlib import Path

VENDOR = Path(__file__).resolve().parent.parent / "app" / "vendor"
SUMS = VENDOR / "SHA384SUMS"
SKIP = {"SHA384SUMS"}


def sha384(path: Path) -> str:
    h = hashlib.sha384()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def vendor_files(root: Path = VENDOR) -> list[str]:
    """vendor 資料夾裡全部檔案（相對路徑，用 / 分隔，排序）"""
    return sorted(p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file() and p.name not in SKIP)


def parse_sums(text: str) -> dict[str, str]:
    out = {}
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        digest, _, name = line.partition("  ")
        if len(digest) != 96 or not name:
            raise ValueError(f"SHA384SUMS 格式錯誤：{line[:60]}")
        out[name] = digest.lower()
    return out


def check(root: Path = VENDOR) -> list[str]:
    """回傳問題清單；空清單代表全部一致"""
    sums_path = root / "SHA384SUMS"
    if not sums_path.exists():
        return ["找不到 SHA384SUMS"]
    expected = parse_sums(sums_path.read_text(encoding="utf-8"))
    actual = vendor_files(root)
    problems = []
    for name in actual:
        if name not in expected:
            problems.append(f"多出未登記的檔案：{name}")
        elif sha384(root / name) != expected[name]:
            problems.append(f"內容被改動：{name}")
    for name in expected:
        if name not in actual:
            problems.append(f"少了檔案：{name}")
    return problems


def update(root: Path = VENDOR) -> None:
    lines = [f"{sha384(root / n)}  {n}" for n in vendor_files(root)]
    (root / "SHA384SUMS").write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")


def main(argv: list[str]) -> int:
    if "--update" in argv:
        update()
        print("已更新 SHA384SUMS")
        return 0
    problems = check()
    if problems:
        print("vendor 檢查失敗：")
        for p in problems:
            print("  - " + p)
        return 1
    print(f"vendor 檢查通過（{len(vendor_files())} 個檔案）")
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main(sys.argv[1:]))

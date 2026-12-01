import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import check_vendor as cv  # noqa: E402
import security_check as sc  # noqa: E402


def test_find_keys(tmp_path):
    good = tmp_path / "a.js"
    good.write_text("const k = 'sk-ant-short';\n", encoding="utf-8")
    bad = tmp_path / "b.md"
    bad.write_text("x\nsk-ant-" + "A" * 30 + "\n", encoding="utf-8")
    assert sc.find_keys([good, bad]) == ["b.md:2"]


def test_bad_inner_html(tmp_path):
    (tmp_path / "ok.js").write_text("el.innerHTML = toHtml(t, f);\n// el.innerHTML = x\n", encoding="utf-8")
    (tmp_path / "bad.js").write_text("el.innerHTML = userText;\n", encoding="utf-8")
    assert sc.bad_inner_html(tmp_path) == ["bad.js:1: el.innerHTML = userText;"]


def test_csp_problems():
    ok = '<meta http-equiv="Content-Security-Policy" content="default-src \'self\'; script-src \'self\'; object-src \'none\'">'
    assert sc.csp_problems(ok) == []
    assert sc.csp_problems("<html>") == ["index.html 沒有 CSP"]
    loose = ok.replace("script-src 'self'", "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net")
    probs = sc.csp_problems(loose + '<button onclick="x()">')
    assert any("行內腳本" in p for p in probs)
    assert any("jsdelivr" in p for p in probs)
    assert any("行內事件" in p for p in probs)


def test_unpinned_server_gitignore():
    assert sc.unpinned("a==1.0\n# c\nb>=2\n\nc  # x\n") == ["b>=2", "c"]
    assert sc.server_problems('HOST = "127.0.0.1"\n') == []
    assert sc.server_problems('HOST = "0.0.0.0"\n') != []
    assert sc.gitignore_missing("transcriber/output/\n.venv/\n*.srt\n*備份*.json\n") == []
    assert sc.gitignore_missing(".venv/\n") == ["transcriber/output/", "*.srt", "*備份*.json"]


def test_check_vendor(tmp_path):
    (tmp_path / "lib").mkdir()
    (tmp_path / "lib" / "a.js").write_text("x", encoding="utf-8")
    assert cv.check(tmp_path) == ["找不到 SHA384SUMS"]
    cv.update(tmp_path)
    assert cv.check(tmp_path) == []
    (tmp_path / "lib" / "a.js").write_text("y", encoding="utf-8")
    (tmp_path / "new.js").write_text("z", encoding="utf-8")
    probs = cv.check(tmp_path)
    assert "內容被改動：lib/a.js" in probs
    assert "多出未登記的檔案：new.js" in probs


def test_project_passes_automatic_checks():
    """目前的專案本身要通過全部自動檢查"""
    for name, problems in sc.run():
        assert problems == [], (name, problems)

# 給 Claude 的專案規則

YouTube 教學影片學習工具。全程繁體中文（台灣用語）。開新對話先讀 `docs/HANDOFF.md`。

## 開工檢查（每個新對話第一件事）

- [ ] 讀 `docs/HANDOFF.md`，確認「最後更新」日期與 `git log` 最新 commit 是否對得上；對不上就先補 HANDOFF。
- [ ] 比對線上文件正本（Claude Docs，網址見 HANDOFF 第 3 節）與 `docs/*.md`：線上有、本機沒有的修改，先匯出到本機再開工。
- [ ] `git status` 乾淨、在正確的分支上。

## 工作流程（文件驅動）

1. 任何功能變更：先改線上文件正本（需求規格／架構／專案管理任務表），必要時改 Mockup。
2. 使用者確認後才寫程式；每個任務一條 `feature/<任務編號>-<名稱>` 分支。
3. 寫完 → 單元測試 → 請使用者在 Windows 實測 → 通過才合併到 main。

## 完成定義（任務收工前逐項打勾，缺一項就不算完成）

收工時把這份清單逐項貼在回覆裡，標 ✅ 或 ❌（❌ 要寫原因）。

- [ ] **程式**：單元測試全過：`node --test tests/js/*.test.mjs`、`python -m pytest tests/py`
- [ ] **新功能有測試**：新增或修改的純函式有對應測試
- [ ] **使用者實測**：使用者已在 Windows 實測並回報 OK（沒實測就寫「待實測」，不可說完成）
- [ ] **線上文件正本**：需求規格、架構等若因實作而改變，已更新
- [ ] **專案管理任務表**：該任務狀態已改（線上正本）
- [ ] **匯出到本機**：有改到的分頁已匯出到 `docs/*.md` 與 `docs/word/*.docx`
- [ ] **CHANGELOG.md**：「未發佈」區已記錄
- [ ] **docs/HANDOFF.md**：最後更新日期、目前進度、下一步、新學到的事已更新
- [ ] **Git**：以上檔案與程式在同一條分支一起 commit；合併到 main 並 push（使用者同意後）

## 匯出文件的方法

- 線上正本分頁 file id 見 HANDOFF 第 7 節。
- 首選：Claude Docs `export`（`format: docx`、`pictures: fit`）→ 解 base64 存到 `docs/word/` → `pandoc -t gfm --extract-media` 轉 Markdown；圖片資料夾用英文名（`docs/images/01-requirements` 等）。
- 本機若沒有 pandoc：不可用 Docs 的 Markdown 匯出整份覆蓋 `docs/*.md`（圖會變成文字佔位）；改為只修補有變動的段落，並在回覆中說明。

## Git

- commit 作者：`peilanyang <peilanyang@users.noreply.github.com>`
- pre-commit 金鑰掃描：`git config core.hooksPath scripts/hooks`
- `.bat` 只能用 ASCII（pre-commit 會擋）。
- Commit 訊息用 Conventional Commits（`feat:`、`fix:`、`docs:`）。

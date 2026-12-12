# 專案交接檔（給下一個 Claude 對話）

最後更新：2026-12-12（台北時間）

開新對話時請先讀完這份檔案，再接著工作。專案根目錄的 `CLAUDE.md` 有「開工檢查」與「完成定義」清單（2026-11-28 建立），每個任務收工前逐項打勾。

## 1. 專案一句話

YouTube 教學影片學習工具：貼網址 → 取得逐字稿（標點、分段、講者、時間）→ 邊看邊截圖、記筆記、標註 → 整篇文章可編輯 → 匯出 Word / PDF。使用者是個人學習者，Windows 電腦、無獨立顯示卡，影片多為 15–30 分鐘中英文。

## 2. 目前進度

- 階段：**2 開發**。關卡 G1（文件定稿）已於 2026-11-26 通過。
- 仍待使用者確認：
  - 需求規格第 9 節 NFR-02、NFR-07 的「建議值」（可在驗收時依實測調整）。
  - （已解決 2026-11-28）播放速度以程式為準：0.5 / 0.75 / 1 / 1.5 / 2；線上正本早已改好，本機 `docs/01-需求規格.md` 與 Word 已重新同步（同時補上 F13 章節、A18）。
  - （2026-11-28）`docs/` 五份文件已全部與線上正本比對同步：02 補資料模型的 para / authorChapters / chapters；04 任務表補 T14、T15，T10 改「進行中」；05 無差異。03 有一句線上寫法較怪，已改成本機的通順版本，線上與本機一致。
- Git：完成。GitHub 公開儲存庫 https://github.com/peilanyang/yt-study-tool ；使用者專案資料夾已是它的本機複本（main 追蹤 origin/main）。
- 程式碼：T04 完成並合併到 main（2026-11-26，使用者 Windows 實測通過）。T05（Windows 小程式）已完成並合併（2026-11-28，使用者在 Windows 實測：中文無字幕影片語音轉文字、自動帶入、匯入後點時間跳轉皆 OK）。T14（章節）已完成並合併（2026-11-28，使用者以真實 Claude 回覆驗收 OK）。T15（F12 整篇文章）已完成並合併到 main（2026-11-29，使用者 Windows 實測通過）。T07 截圖標註、T16 文字格式、T08 Word/PDF 匯出：已完成並合併到 main（2026-11-30，使用者 Windows 實測通過）。T13 雲端同步：已完成（2026-11-30，使用者 Windows 實測通過：Chrome + Edge 指向同一個 OneDrive 資料夾），分支 `feature/t13-sync`，經使用者同意後合併到 main。T06 瀏覽器內語音辨識與 T09 資安措施：已完成並合併到 main（2026-12-03，使用者 Windows 實測通過；分支 `feature/t06-t09`，2026-12-01 起），單元測試與瀏覽器操作檢查通過（WASM：英文、中文、6.6 分鐘兩區塊、取消、錯誤檔案）；2026-12-03 用一部 16 分鐘中文影片的音檔在瀏覽器窗格（CPU）跑完 4 個區塊，費時約 12 分鐘、頁面最多延遲 0.12 秒（A4 通過）；使用者電腦用內顯 WebGPU 辨識 3 分鐘中文成功。快速模式中文同音字多、繁簡混雜，靠 F2 整理修正。辨識完成後在區塊內預覽前 6 行；辨識程式無法啟動時提示確認 start.bat 還開著。

T06/T09 決定（2026-12-01）：辨識程式庫放專案內 `app/vendor/`（ADR-10；Worker 的動態載入不支援 SRI），用 `scripts/check_vendor.py` 驗雜湊，`.gitattributes` 設 `app/vendor/** -text` 避免換行被轉換；v2 不做 API 一鍵整理；簡轉繁交給 F2 整理提示詞。學到的事：Transformers.js 不會自動偵測語言（沒指定就當英文），所以介面只給英文 / 中文、依標題預設；Worker 不套用頁面 `<meta>` CSP，要靠伺服器回應標頭（serve.py 對 `/js/asr-worker.js` 送出）；頁面不能開跨來源隔離（會擋 YouTube 嵌入），WASM 只能單執行緒，5 分鐘音訊在 CPU 上約 2–3 分鐘；模型檔從 huggingface.co 轉址到 `*.hf.co`。pytest 在這台的沙箱要加 `--basetemp` 指到 scratchpad，否則 tmp_path 權限錯誤。

T13 決定（2026-11-30）：同步合併用三份比對（`js/syncMerge.js` 純函式；`kv` 的 `syncBase` 存上次同步的指紋），不用刪除記號；衝突的舊版存資料夾 conflicts/。測試技巧：`navigator.storage.getDirectory()`（瀏覽器私有檔案系統）的資料夾控制代碼可存進 `kv` 的 `syncDir`，不用開選擇視窗就能測同步。

T07/T08/T16 決定（2026-11-29）：Word 檔用自製產生器（`js/docx.js`，ZIP stored + WordprocessingML），不用 docx 套件（ADR-9）；文字格式存成 `fmt` 範圍清單，文字本身仍是純文字；標註存 `ann` 圖形清單、原圖存 IndexedDB `shotsOrig`。另存 PDF 要選 Chrome 的「另存為 PDF」（Microsoft Print to PDF 會丟掉連結），頁首頁尾在「其他設定」取消。測試時注意：瀏覽器面板沒有焦點時，程式呼叫 `el.blur()` 不會觸發 focusout，要用真的點擊測。

T15 實測學到的事（2026-11-29）：YouTube AI 自動配音會讓 yt-dlp 回報的 language 變成配音語言、自動字幕（en-orig）也來自配音；原始語言要看音軌 format_note 含 original 的那條。Claude 回覆偶爾在文字裡用沒跳脫的英文雙引號，已自動修正。

T05 實測學到的事：.bat 只能用 ASCII（pre-commit 會擋）；av 鎖 18（19 與 faster-whisper 1.2.1 不相容）；本機伺服器送 no-cache；模型第一次下載約 1.6GB、慢網路要 30 分鐘以上。
- 使用者實測回饋已處理：8000 埠被佔用改 8765（scripts/serve.py）、大畫面/全螢幕改善畫質、速度改 0.5/0.75/1/1.5/2、點影片後快捷鍵可用。
- 已知：很多中文影片沒有 YouTube 字幕（字幕燒在畫面上），只能靠 T05 語音轉文字。
- v1 舊版工具：`legacy/yt-study-v1.html`（單一 HTML，可用但不再擴充）。

## 3. 重要連結與位置

| 項目 | 位置 |
| --- | --- |
| 專案資料夾 | `C:\Users\USER\Desktop\Claude\影片教學工具` |
| 文件集正本（Claude Docs，5 個分頁） | https://claude.ai/artifact/Mq82x1bgUWHZjfcG62ucqp |
| 文件匯出版 | `docs/*.md`（圖在 `docs/images/`）、`docs/word/*.docx` |
| UI Mockup（Design 畫布，6 個畫面） | https://claude.ai/artifact/9eoHq6FavFacooKHupqHFh |
| GitHub | https://github.com/peilanyang/yt-study-tool （公開）；GitHub Pages **尚未開啟**（2026-11-28 檢查 https://peilanyang.github.io/yt-study-tool/ 回 404） |
| 目前開啟方式 | 專案資料夾的 `start.bat` → 本機伺服器 8765 埠（`scripts/serve.py`） |

文件集分頁：需求規格、系統架構與品質規範、資安規範、專案管理、Git 版本管理規範。

## 4. 已確認的決定（摘要，完整見需求規格第 11 節）

- 逐字稿：**半自動、免費**。Windows 小程式先用 yt-dlp 抓 YouTube 字幕，沒有才用 faster-whisper 轉語音；再「複製提示詞」貼到 Claude 對話整理，結果貼回工具。不做 API 全自動（API 金鑰為選用）。
- 貼網址時二選一：「產生逐字稿」或「只看影片」；只看影片的之後可隨時補產生。
- 貼網址時不偵測有無字幕（2026-12-12 改規格拿掉，A15 取消）：按「產生逐字稿」後小程式自動先抓字幕、沒有才轉語音。
- 逐字稿保留原文，按「翻譯成中文」才翻譯（同樣用複製提示詞）。
- 「整篇文章」：依主題自動分段、每段有時間；**可編輯**（改字、刪除、合併/切分段落、插入「我的補充」），另存一份不動原始逐字稿。
- 截圖：每張附筆記框，截圖後立即可輸入；「截圖後暫停影片」預設勾選。
- 截圖標註：方框、圈圈、線條、箭頭、文字、標號；5 色、3 種粗細；不做馬賽克。
- 播放速度：0.5 / 0.75 / 1 / 1.5 / 2 倍（2026-11-26 改：0.25 倍聽不清楚）。
- 播放清單：新增 / 刪除 / 改名清單與影片；內建不可刪除的「未分類」預設清單。
- 頁籤順序：逐字稿、截圖、筆記。
- 雲端同步：透過 OneDrive / Google 雲端硬碟**資料夾**（File System Access API），多台 Windows 電腦；不需雲端帳號設定。
- 使用者 2 人各用各的電腦，內容不共享，工具不做登入。
- 文件正本 = 線上 Claude Docs；每次修改後重新匯出到 `docs/`。

## 5. 使用者的工作偏好

- 全程繁體中文（台灣用語）。
- **文件驅動開發**：任何變更先改文件、使用者確認後才寫程式；照專案管理第 5 節的變更流程。
- 文件**盡量用圖**（架構圖、流程圖）。
- 先出 Mockup 給使用者確認再開發。
- 所有產出放在專案資料夾。

## 6. 下一步

0. T17 用 Claude Code 自動整理（F15，分支 `feature/t17-claude-code-organize`，從 `feature/t11-acceptance` 分出，2026-12-05）：程式與單元測試完成（JS 111 項通過），使用者 2026-12-12 Windows 實測通過（A20 已打勾），待使用者同意後合併。實作：`app/js/organizeJob.js`（工作檔／結果檔純函式）、`outputdir.js` 加寫工作檔（要 readwrite 權限）、`scripts/organize_job.mjs`（list / start / check / finish）、`.claude/skills/organize/SKILL.md`（`/organize`）。已用 TED 影片 arj7oStGLkU 實跑：Claude Code 端兩份 42 段通過檢查；瀏覽器窗格用私有檔案系統代替 output 資料夾（並暫時把 `window.showDirectoryPicker` 設成空函式，窗格沒有這個 API 會隱藏自動區塊），按鈕寫出工作檔、放入結果檔後 3 秒內自動帶入 42 段與 6 個章節。合併順序：先 T11 分支、再 T17。
   - 之後再談（使用者 2026-12-05 表示認同、稍後討論）：C「API 一鍵整理」— 開發者平台帳號＋儲值＋API 金鑰，金鑰只存本機由 serve.py 代呼叫；費用約每部 1 小時影片 Opus 5.5 0.7 美元、Sonnet 5.5 0.35 美元、Haiku 5.5 0.02 美元；需改資安規範 3.1 與「v2 不做 API」決策。
1. T11 驗收進行中（分支 `feature/t11-acceptance`，2026-12-04 起）：已打勾 A3、A4、A6、A7、A8、A10（有字幕英文影片 13.2 秒）、A11、A13、A16、A18、A19；A9 自動檢查全過、同步資料夾無金鑰，剩 F12 Console 檢查；待測 A1、A2、A5、A17；A12 播放速度與 A9 Console（含語音辨識）已由 Claude 在內建瀏覽器用 start.bat 伺服器測過無誤，待使用者決定是否打勾；A14 筆記部分已測過，截圖部分待使用者；A15 已取消。資安規範「資料流向」圖已改成「交給 Claude 整理」（2026-12-12）。剩下、T12 發佈 v2.0.0；T10 單元測試持續進行（小程式 `test_write_outputs_traditional` 簡轉繁測試仍失敗待修）；資安規範的「資料流向」圖仍畫著 Anthropic，要更新。
2. 匯出文件時注意：本機沒有 pandoc，Markdown 匯出會把圖（widget）換成文字佔位，不可直接覆蓋 `docs/*.md`；改用針對性修補，或先安裝 pandoc。
3. GitHub Pages：`app/` 已存在，可請使用者在 GitHub 儲存庫 Settings → Pages → Deploy from a branch → main / (root) 開啟（Claude 無法用 API 開）。開啟前一律用 `start.bat`。
4. commit 作者：`peilanyang <peilanyang@users.noreply.github.com>`；已啟用 `scripts/hooks/pre-commit` 金鑰掃描（`git config core.hooksPath scripts/hooks`）。

## 7. 技術備忘（給 Claude）

- 使用者電腦要透過 Claude 桌面版連線，並授權存取專案資料夾，才能讀寫檔案。
- 匯出文件的方法：Claude Docs `export` 用 `format: docx`、`pictures: fit`（結果存成檔案）→ 解 base64 → `pandoc -t gfm --extract-media` 轉 Markdown；圖片資料夾用英文名（`01-requirements` 等），否則路徑亂碼。
- 文件集分頁 file id：需求規格 `885e1541-c0e2`、架構 `5135d156-4b34`、資安 `f10f467c-268f`、專案管理 `15faa16f-ad15`、Git `2845ff0b-ff1c`。
- Git 在連線資料夾內需先取得「刪除權限」，否則 git 的 lock 檔會出錯。
- 同步方式：在雲端工作區 `/home/claude/yt-study-tool` 開發並 push，再到使用者資料夾 `git pull`。不要用 device_commit_files 傳 PNG（輸出儲存區會重新編碼圖片，造成 git 顯示修改）。

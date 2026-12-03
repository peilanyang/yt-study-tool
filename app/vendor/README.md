# 第三方程式庫（不要手動修改）

這裡的檔案取自 npm 官方套件，原封不動，用於瀏覽器內語音辨識（F7-b）。每個檔案的 SHA-384 記在 `SHA384SUMS`，用 `python scripts/check_vendor.py` 檢查（資安規範 3.3、ADR-10）。

| 資料夾 / 檔案 | 來源套件 | 授權 |
|---|---|---|
| `transformers-4.3.2/transformers.min.js` | `@huggingface/transformers@4.3.2` 的 `dist/` | Apache-2.0（`transformers-4.3.2/LICENSE`） |
| `transformers-4.3.2/ort-wasm-simd-threaded.asyncify.mjs`、`.wasm` | `onnxruntime-web@1.31.0-dev.20260914-8d85527a0` 的 `dist/`（Transformers.js 4.3.2 指定的版本） | MIT |

取得日期 2026-12-01；下載後已確認與 npm 套件 tarball（sha512 integrity 相符）內的檔案逐位元組相同。

升級步驟：走專案管理第 5 節的變更流程 → 換檔 → `python scripts/check_vendor.py --update` → 更新本表與架構文件的套件表。

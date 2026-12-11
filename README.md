# HackMD Image Loader v0.1.0

安裝：將整個 hackmd-image-loader 資料夾放到 Vault/.obsidian/plugins/，重新啟動 Obsidian，在 Community plugins 啟用 HackMD Image Loader。

保留 `![image](https://hackmd.io/_uploads/S1Va_zVjA.png)` 原樣。線上圖片失敗時優先搜尋 attachments/S1Va_zVjA.png，其次搜尋整個 Vault（同名檔案必須唯一）。只改畫面，不寫入 Markdown。

設定可更改圖片資料夾，預設 attachments。可選擇自動快取公開圖片（預設關閉）。命令面板可執行 Download HackMD images in all notes 批次下載公開圖片，不覆蓋現有檔案。自動下載僅支援常見點陣格式，單張限制 30 MiB（接收後檢查）。SVG 可使用已有本地檔案，但不自動下載。

目前不含 HackMD 登入、Cookie 或私人圖片下載。私人圖片請先從已登入的瀏覽器下載到 Vault，保留原檔名。Reading View 和 Live Preview 使用 DOM 監控，尚未在實際 Obsidian 測試。另開視窗不保證支援。若新增本地圖片後未立即顯示，重新開啟筆記。

Git：若不想同步圖片，可自行將 attachments/ 加入 .gitignore（已追蹤檔案不受 ignore 影響）。不要將私人圖片推送至公開 repo。插件不會修改 Git 設定。

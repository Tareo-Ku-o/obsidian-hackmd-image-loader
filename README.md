# HackMD Image Loader

An Obsidian plugin that loads HackMD images with API Key authentication, local caching, and fallback support without modifying the original Markdown files.

支援 HackMD 圖片載入、API Key 驗證、自動下載、本地圖片快取及 Fallback 機制的 Obsidian 插件。

此插件主要用於 HackMD 與 Obsidian 共用同一個 Git Repository 的使用情境，解決 HackMD 圖片在 Obsidian 中無法顯示的問題。

所有圖片處理皆在 Rendering Stage 執行，不會修改任何 Markdown 原始檔案。

## Features

- 支援 HackMD API Key Authentication。
- 優先載入 HackMD 線上圖片。
- 線上圖片載入失敗時，自動搜尋本地圖片。
- 本地圖片不存在時，自動使用 API Key Fetch 圖片。
- 自動將圖片儲存至指定的 Attachments 資料夾。
- 支援離線圖片閱讀。
- 支援批次下載 Vault 內的 HackMD 圖片。
- 避免重複下載及覆蓋既有圖片。
- 支援自訂圖片儲存路徑。
- 不修改 Markdown 原始內容。
- 相容 HackMD 與 Obsidian 共用 Git Repository 的架構。
- 支援透過 BRAT 安裝及更新。
- 設計支援 Desktop、iOS 和 Android。

## System Architecture

```mermaid
flowchart TD
    Git[Git Repository]

    Git <--> HackMD[HackMD]
    Git <--> Desktop[Obsidian Desktop]
    Git <--> Mobile[Obsidian Mobile]

    Desktop --> Plugin[HackMD Image Loader]
    Mobile --> Plugin

    Plugin --> Remote[HackMD Image Server]
    Plugin --> Local[Local Attachments]

    API[HackMD API Key] --> Plugin

    Plugin --> Renderer[Obsidian Renderer]

    Remote -->|Remote Image| Plugin
    Local -->|Local Image| Plugin
```

HackMD 與 Obsidian 共用相同的 Git Repository 及 Markdown 原始檔案。

HackMD 使用原始圖片 URL 顯示圖片。

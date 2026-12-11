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

Obsidian 則透過 HackMD Image Loader 處理圖片載入、授權下載及本地備援。

插件不會修改 Markdown，因此不會因為圖片路徑轉換而造成 HackMD 與 Obsidian 之間的相容性問題。

## Image Loading Flow

```mermaid
flowchart TD
    Start[Render Markdown] --> Check{HackMD Image URL?}

    Check -->|No| Normal[Normal Rendering]
    Check -->|Yes| Remote[Load Remote Image]

    Remote --> Result{Load Success?}

    Result -->|Yes| DisplayRemote[Display Remote Image]
    DisplayRemote --> CacheEnabled{Auto Cache Enabled?}

    CacheEnabled -->|No| End[Finish]
    CacheEnabled -->|Yes| Cached{Local Image Exists?}

    Cached -->|Yes| End
    Cached -->|No| Fetch[Fetch Image]

    Result -->|No| Search[Search Local Image]
    Search --> Found{Local Image Exists?}

    Found -->|Yes| DisplayLocal[Display Local Image]
    Found -->|No| AutoCache{Auto Cache Enabled?}

    AutoCache -->|No| Error[Keep Original Image Error]
    AutoCache -->|Yes| Fetch

    Fetch --> Auth[Request with API Key if configured]
    Auth --> Download{Download Success?}

    Download -->|Yes| Save[Save to Attachments]
    Download -->|No| Error

    Save --> Mode{Remote Image Failed?}
    Mode -->|Yes| DisplayLocal
    Mode -->|No| End

    DisplayLocal --> End
```

### Image Loading Behavior

| Remote Image | Local Image | Auto Cache | Behavior |
|---|---|---|---|
| Success | Exists | ON / OFF | 顯示線上圖片 |
| Success | Not Found | ON | 顯示線上圖片並下載至本地 |
| Success | Not Found | OFF | 僅顯示線上圖片 |
| Failed | Exists | ON / OFF | 顯示本地圖片 |
| Failed | Not Found | ON | 主動 Fetch，成功後儲存並顯示 |
| Failed | Not Found | OFF | 保留原始圖片載入失敗狀態 |

若設定 API Key，插件在 Fetch 圖片時會自動加入 Authorization Header。

## Markdown Compatibility

原始 HackMD Markdown：

```markdown
![image](https://hackmd.io/_uploads/S1Nzxecaa.png)
```

下載後的本地圖片：

```text
Attachments/S1Nzxecaa.png
```

即使圖片已下載至本地，Markdown 仍然維持原本的內容：

```markdown
![image](https://hackmd.io/_uploads/S1Nzxecaa.png)
```

插件不會將其轉換成：

```markdown
![[S1Nzxecaa.png]]
```

也不會將其轉換成相對路徑：

```markdown
![image](Attachments/S1Nzxecaa.png)
```

插件只會在 Obsidian Rendering Stage 動態替換圖片來源。

因此 HackMD 與 Obsidian 可以共用相同的 Markdown 檔案，不需要維護兩份不同格式的筆記。

## API Key Authentication

插件透過 Obsidian 提供的 `requestUrl()` API 下載 HackMD 圖片。

若已設定 API Key，HTTP Request 將包含以下 Header：

```http
Authorization: Bearer YOUR_HACKMD_API_KEY
```

其運作方式等同於：

```bash
curl -H "Authorization: Bearer YOUR_HACKMD_API_KEY" \
    https://hackmd.io/_uploads/S1Nzxecaa.png
```

Windows PowerShell：

```powershell
curl.exe -H "Authorization: Bearer YOUR_HACKMD_API_KEY" https://hackmd.io/_uploads/S1Nzxecaa.png
```

插件僅處理符合以下格式的 HTTPS 圖片 URL：

```text
https://hackmd.io/_uploads/<filename>
```

是否能成功下載私人圖片，取決於 API Key 的有效性及 HackMD 帳號的圖片存取權限。

### Implementation

```javascript
const headers = {};
const key = this.settings.apiKey.trim();

if (key) {
    headers.Authorization = 'Bearer ' + key;
}

const res = await requestUrl({
    url: p.url,
    method: 'GET',
    headers,
    throw: false
});
```

使用 `requestUrl()` 可以避免一般瀏覽器 Fetch API 的 CORS 限制，但不會繞過 HackMD 的存取權限。

## Installation

### Install via BRAT (Recommended)

此方式適合 Desktop、iOS 及 Android 使用，並且方便後續更新插件。

1. 開啟 Obsidian Settings。
2. 進入 Community plugins。
3. 關閉 Restricted mode。
4. 搜尋並安裝 BRAT。
5. 啟用 BRAT。
6. 進入 BRAT Settings。
7. 選擇 Add beta plugin。
8. 輸入以下 Repository。

```text
Tareo-Ku-o/obsidian-hackmd-image-loader
```

9. 選擇 Latest Version。
10. 安裝並啟用 HackMD Image Loader。

### Manual Installation

從 GitHub Release 下載以下檔案：

```text
main.js
manifest.json
```

將檔案放置於 Obsidian Vault：

```text
.obsidian/plugins/hackmd-image-loader/
```

資料夾結構如下：

```text
Vault/
├── .obsidian/
│   └── plugins/
│       └── hackmd-image-loader/
│           ├── main.js
│           └── manifest.json
├── Attachments/
└── Notes/
```

重新啟動 Obsidian，並於 Community plugins 中啟用 HackMD Image Loader。

## Configuration

開啟：

**Settings → HackMD Image Loader**

### Local Image Folder

設定下載圖片的儲存位置。

建議設定：

```text
Attachments
```

預設值為：

```text
attachments
```

請依照 Vault 實際使用的資料夾名稱設定，並注意大小寫。

若指定的資料夾不存在，插件會在下載圖片時自動建立。

### Automatically Cache HackMD Images

建議設定：

```text
Enabled
```

啟用後，當本地圖片不存在時，插件會自動嘗試下載圖片。

若線上圖片無法正常顯示，插件也會主動透過 `requestUrl()` 嘗試下載。

停用此功能後，插件仍會搜尋及顯示已存在的本地圖片，但不會在閱讀筆記時自動下載新圖片。

### HackMD API Key

輸入從 HackMD 取得的 API Key。

```text
YOUR_HACKMD_API_KEY
```

不需要額外加入 `Bearer`。

插件會自動組合 HTTP Authorization Header。

未設定 API Key 時，仍可下載不需要授權的公開圖片。

### Recommended Settings

| Setting | Recommended Value |
|---|---|
| Local image folder | `Attachments` |
| Automatically cache HackMD images | Enabled |
| HackMD API Key | Your HackMD API Key |

## Local Image Search

當 HackMD 線上圖片無法載入時，插件會依照以下順序搜尋本地圖片。

```mermaid
flowchart TD
    Start[Extract Image Filename] --> Folder[Search Configured Image Folder]
    Folder --> Check{Image Exists?}

    Check -->|Yes| Display[Display Local Image]
    Check -->|No| Vault[Search Entire Vault]

    Vault --> Found{Exactly One Matching File?}
    Found -->|Yes| Display
    Found -->|No| Cache{Auto Cache Enabled?}

    Cache -->|Yes| Fetch[Fetch Remote Image]
    Cache -->|No| Error[Image Not Available]
```

例如：

```text
https://hackmd.io/_uploads/S1Nzxecaa.png
```

插件會擷取檔名：

```text
S1Nzxecaa.png
```

優先搜尋設定的圖片資料夾：

```text
Attachments/S1Nzxecaa.png
```

若指定資料夾找不到圖片，則搜尋整個 Vault。

若 Vault 中存在多個同名圖片，插件不會任意選擇其中一個，以避免顯示錯誤的圖片。

## Batch Download

插件提供批次下載功能，可以一次下載 Vault 內所有筆記所引用的 HackMD 圖片。

開啟 Obsidian Command Palette：

```text
Ctrl + P
```

搜尋並執行：

```text
HackMD Image Loader: Download HackMD images in all notes (no Markdown changes)
```

批次下載流程：

```mermaid
flowchart TD
    Start[Start Batch Download]
    Start --> Scan[Scan All Markdown Files]
    Scan --> Extract[Extract HackMD Image URLs]
    Extract --> Unique[Remove Duplicate URLs]
    Unique --> Check{Local Image Exists?}

    Check -->|Yes| Skip[Skip Image]
    Check -->|No| Fetch[Fetch Image with API Key if configured]

    Fetch --> Result{Download Success?}
    Result -->|Yes| Save[Save to Attachments]
    Result -->|No| Failed[Record Failure]

    Skip --> Next{More Images?}
    Save --> Next
    Failed --> Next

    Next -->|Yes| Check
    Next -->|No| Summary[Display Download Summary]
```

批次下載具有以下特性：

- 自動掃描 Vault 內所有 Markdown 檔案。
- 自動擷取 HackMD 圖片 URL。
- 避免重複處理相同 URL。
- 跳過已存在的本地圖片。
- 支援 API Key Authentication。
- 不受 Automatically cache HackMD images 開關限制。
- 不修改任何 Markdown 檔案。

執行完成後會顯示類似以下結果：

```text
HackMD images: 20 downloaded, 15 existing, 2 failed
```

## Supported Image Formats

| Format | Local Fallback | Auto Download |
|---|:---:|:---:|
| PNG | Yes | Yes |
| JPG / JPEG | Yes | Yes |
| GIF | Yes | Yes |
| WebP | Yes | Yes |
| AVIF | Yes | Yes |
| BMP | Yes | Yes |
| SVG | Yes | No |

自動下載圖片必須符合以下條件：

- HTTP Status Code 為 `200`。
- HTTP Content-Type 為支援的圖片格式。
- 圖片內容不為空。
- 圖片大小不超過 30 MiB。
- 本地不存在可使用的同名圖片。

插件不會覆蓋既有的本地圖片。

## Git Repository Integration

建議將插件 Repository 與筆記 Repository 分開管理。

### Plugin Repository

```text
obsidian-hackmd-image-loader/
├── main.js
├── manifest.json
└── README.md
```

此 Repository 用於發布及更新插件。

### Notes Repository

```text
Notes/
├── .git/
├── .gitignore
├── .obsidian/
├── Attachments/
│   ├── S1Nzxecaa.png
│   └── S1Va_zVjA.png
├── Yocto QEMU.md
└── Other Notes.md
```

此 Repository 用於同步 HackMD 與 Obsidian 的筆記及本地圖片。

### Synchronization Architecture

```mermaid
flowchart LR
    HackMD[HackMD] <--> Git[Private Notes Repository]

    Git <--> Desktop[Obsidian Desktop]
    Git <--> Mobile[Obsidian Mobile]

    Desktop --> DesktopImage[Local Attachments]
    Mobile --> MobileImage[Local Attachments]

    Desktop --> DesktopPlugin[HackMD Image Loader]
    Mobile --> MobilePlugin[HackMD Image Loader]

    PluginRepo[Plugin Repository] -->|BRAT| DesktopPlugin
    PluginRepo -->|BRAT| MobilePlugin
```

若筆記 Repository 為私人 Repository，可以將下載後的圖片同步至 Git。

如此一來，其他裝置便能直接使用已下載的本地圖片，不需要重複向 HackMD 下載。

## Security

HackMD API Key 會透過 Obsidian Plugin Settings 儲存於：

```text
.obsidian/plugins/hackmd-image-loader/data.json
```

雖然 API Key 輸入欄位會隱藏文字，但實際上仍以明文儲存於 `data.json`。

請勿將此檔案上傳至 GitHub 或同步給其他使用者。

建議在筆記 Repository 的 `.gitignore` 加入：

```gitignore
# HackMD Image Loader credentials
.obsidian/plugins/hackmd-image-loader/data.json
```

若不需要透過 Git 同步插件本身，也可以忽略整個插件資料夾：

```gitignore
# HackMD Image Loader plugin
.obsidian/plugins/hackmd-image-loader/
```

若 `data.json` 已經被 Git 追蹤，可以執行：

```bash
git rm --cached .obsidian/plugins/hackmd-image-loader/data.json
```

此指令只會取消 Git 對該檔案的追蹤，不會刪除本地檔案。

若 API Key 曾經被上傳至 Git Repository，請撤銷該 API Key 並重新產生新的 Key。

僅透過 `.gitignore` 無法移除 Git History 中已存在的敏感資訊。

建議每台裝置分別設定 API Key，並使用私人 Repository 儲存私人筆記及圖片。

## Release and Update

### Publish a New Release

更新以下檔案至 Plugin Repository 根目錄：

```text
main.js
manifest.json
README.md
```

確認 `manifest.json` 中的版本號：

```json
{
    "version": "0.2.0"
}
```

建立 GitHub Release，並使用相同的版本號作為 Tag。

```text
Tag: 0.2.0
Release title: v0.2.0
```

將以下檔案個別上傳至 Release Assets：

```text
main.js
manifest.json
```

不要只上傳 ZIP 或使用 GitHub 自動產生的 Source Code。

### Update via BRAT

1. 開啟 Obsidian。
2. 進入 BRAT Settings。
3. 檢查插件更新。
4. 更新 HackMD Image Loader。
5. 重新啟用插件。
6. 確認插件設定是否正確。

從舊版升級時，原有的快取設定會保留。

若先前關閉自動快取，更新後需要手動啟用。

## Troubleshooting

| Problem | Possible Solution |
|---|---|
| BRAT 找不到 manifest.json | 確認 Repository 根目錄及 Release Assets 是否存在 manifest.json |
| 插件無法下載私人圖片 | 確認 API Key 是否有效及具備圖片存取權限 |
| 圖片沒有自動下載 | 確認 Automatically cache HackMD images 已啟用 |
| 本地圖片無法顯示 | 確認圖片檔名、資料夾路徑及大小寫 |
| Vault 存在多個同名圖片 | 將正確圖片放置於設定的圖片資料夾 |
| 手機無法顯示離線圖片 | 確認本地圖片已同步至手機 Vault |
| 更新後沒有新功能 | 確認 BRAT 安裝的插件版本，並重新啟用插件 |
| 批次下載失敗 | 檢查 API Key、網路連線、圖片格式及檔案大小 |

## Changelog

### v0.2.0

- Added HackMD API Key configuration.
- Added Bearer Token authentication.
- Added active image fetching after remote rendering failure.
- Added automatic authenticated image caching.
- Added authenticated batch download.
- Added HTTP response and image format validation.
- Added maximum image size validation.
- Added duplicate download prevention.
- Improved local image fallback.
- Preserved original Markdown content.

### v0.1.0

- Initial release.
- Added remote HackMD image loading.
- Added local image fallback.
- Added public image caching.
- Added batch image download.
- Added configurable attachment folder.
- Added BRAT installation support.

## Known Limitations

- HackMD 私人圖片下載仍取決於 API Key 的存取權限。
- API Key 目前以明文儲存於本地插件設定。
- SVG 僅支援本地圖片 Fallback，不支援自動下載。
- 自動下載的圖片大小上限為 30 MiB。
- Desktop、iOS 及 Android 尚未完成實機相容性驗證。
- Reading View 與 Live Preview 的實際渲染行為仍需驗證。

## Requirements

- Obsidian 1.5.0 or later.
- BRAT (optional, recommended for installation and updates).
- HackMD API Key (optional, required for authenticated fetching).

## Author

Tareo

## Design Principle

**Zero Markdown Modification**

The plugin handles image loading, authentication, caching, and fallback at the rendering stage without modifying the original Markdown files.

Keep one Markdown source for HackMD, Obsidian, and Git.
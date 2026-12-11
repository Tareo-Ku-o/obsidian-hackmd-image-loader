# HackMD Image Loader v0.2.1

Obsidian plugin for authenticated HackMD image caching and local fallback. Never modifies Markdown.

## Architecture

```mermaid
flowchart TD
    A[Render HackMD image URL] --> B{Remote image works?}
    B -->|Yes| C[Display remote image]
    B -->|No| D{Local image exists?}
    D -->|Yes| E[Display local image]
    D -->|No| F{Auto cache enabled?}
    C --> F2{Missing local image and cache enabled?}
    F2 -->|Yes| G[Fetch with configured Bearer token]
    F -->|Yes| G
    G --> H{Valid image response?}
    H -->|Yes| I[Save binary to Attachments]
    I --> J[Use local image when remote fails]
    H -->|No| K[Record failure and diagnostics]
    K --> L[Manual retry]
    L --> G
```

Automatic download can begin as soon as a missing image is detected, independently of remote rendering. Existing local images are never overwritten. The original URL in the Markdown remains unchanged.

## Installation and update

Publish `main.js` and `manifest.json` in the plugin repository root and separately as Release Assets with tag `0.2.1`. Update through BRAT on each device, then enable HackMD Image Loader. Alternatively, place both files in `.obsidian/plugins/hackmd-image-loader/` and restart Obsidian.

## Settings

- Local image folder: `Attachments` (or the actual Vault-relative folder, case-sensitive).
- Automatically cache HackMD images: ON for automatic fetching.
- HackMD API Key: token only; sent as `Authorization: Bearer <token>` to HackMD image URLs.
- Enable Debug Log: ON for detailed request and response metadata in the developer console.
- Test API Key: enter an actual HackMD image URL, then click Test. This makes a fresh request even if a local file exists, validates the response, and does not write a file. A successful public-image test alone does not prove private-image permission.

## Commands

Open Command Palette (`Ctrl+P` on Windows), search `HackMD Image Loader`:

- `Download HackMD images in all notes (no Markdown changes)` — scan all Markdown files and fetch missing images.
- `Fetch HackMD images in current note (show diagnostics)` — fetch missing images only in the active Markdown note.
- `Test API Key with image URL` — test a URL without writing a file.
- `Show failed image report` — display URLs and error reasons in a selectable text area.
- `Retry failed HackMD images (force retry)` — retry failures recorded in the current plugin session, regardless of auto-cache setting; skip existing files.

A failed batch automatically opens the failed image report. The failure list is in memory and resets when the plugin restarts. Run a fresh batch to rebuild it. Automatic retry of a known failed URL is suppressed during the session; use manual retry after correcting settings.

## Diagnostics

Debug logs include URL, authentication enabled/disabled, HTTP status, response Content-Type and byte count, not the token or request headers. On desktop, open Developer Tools (`Ctrl+Shift+I`) and select Console. The report and API test dialog are also available on mobile.

- 401/403: verify key and image permissions.
- 404: verify URL and image availability.
- HTTP 200 with unsupported image response: inspect Content-Type; the response may not be an image.
- Network request failed: no HTTP response was available to the plugin.

Supported downloads: PNG, JPEG, GIF, WebP, BMP, AVIF (recognized signatures), maximum 30 MiB. Binary responses with recognized signatures are accepted. SVG supports local fallback only.

## Git and security

Do not commit `.obsidian/plugins/hackmd-image-loader/data.json`: it contains the API key in plaintext. Add this path to `.gitignore`, and remove it from Git tracking if already tracked. Rotate any previously exposed key. Configure each device separately. Sync downloaded private images only through an appropriately secured private repository.

## Validation and limitations

JavaScript syntax checked. Actual HackMD authorization, Obsidian rendering, and desktop/mobile integration require real-environment testing. No API token is embedded in the distribution.

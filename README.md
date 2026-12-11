# HackMD Image Loader v0.2.5

Obsidian plugin for authenticated HackMD image caching and local fallback. Never modifies Markdown.

## Architecture

```mermaid
flowchart TD
    A[Render HackMD image URL] --> P{Loading priority}
    P -->|Local First| B{Local image exists?}
    B -->|Yes| C[Display local image immediately]
    B -->|No| D[Allow remote image rendering]
    P -->|Remote First| D
    D --> E{Remote image fails?}
    E -->|Yes| F{Local image exists?}
    F -->|Yes| C
    F -->|No| G{Auto cache enabled?}
    E -->|No| G
    G -->|Yes and local missing| H[Fetch with API key and retry]
    H --> I[Validate and save to Attachments]
    I --> J[Display local if Local First or remote failed]
    H -->|Failure| K[Failed image report]
    C -->|Local rendering fails| L[Try original remote image once]
```

Local First is the default. Existing local images are displayed without waiting for a remote error. Missing images are automatically fetched if caching is enabled. Remote First preserves the previous behavior. A local rendering failure restores the original remote URL without looping or overwriting the local file. The original Markdown remains unchanged. The browser may initiate a remote request before the plugin intercepts the rendered image.

## Installation and update

Publish `main.js` and `manifest.json` in the plugin repository root and separately as Release Assets with tag `0.2.5`. Update through BRAT on each device, then enable HackMD Image Loader. Alternatively, place both files in `.obsidian/plugins/hackmd-image-loader/` and restart Obsidian.

## Settings

- Local image folder: `Attachments` (new default; existing saved folder preferences are preserved).
- Image Loading Priority: Local First (default) or Remote First. Changing the setting refreshes visible images.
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

A failed batch automatically opens the failed image report. The failure list is in memory and resets when the plugin restarts. Run a fresh batch to rebuild it. After automatic retries are exhausted, further automatic attempts for that URL are suppressed during the session; use manual retry after correcting settings.

## Authenticated redirect handling (v0.2.2)

```mermaid
flowchart TD
    A[GET HackMD image with Bearer token] --> B{HTTP response}
    B -->|302| C[Validate HTTPS redirect destination]
    C --> D[GET HackMD S3 signed URL without token]
    D --> E[Validate HTTP 200 and image bytes]
    B -->|200| E
    E --> F[Save binary to Attachments]
    F --> G[Render local fallback; Markdown unchanged]
    B -->|Error| H[Report failure]
```

Desktop uses Node HTTPS with explicit redirect control, a five-redirect limit and an allowlist for HackMD and its observed S3 image host. Authorization is sent only to hackmd.io. Signed URL query parameters and tokens are not logged. Mobile uses standard Fetch for authenticated requests, which removes Authorization on cross-origin redirects; CORS may block the request. If mobile download fails, download on desktop and sync Attachments. Mobile local fallback remains enabled; public images use standard Fetch as well, without authorization, and may encounter CORS restrictions. No Node module is loaded on mobile.

## Diagnostics

Debug logs include original URL, redirect hosts, authentication enabled/disabled, HTTP status, response Content-Type and byte count, not the token, signed URLs or request headers. S3 XML error codes are included when available. On desktop, open Developer Tools (`Ctrl+Shift+I`) and select Console. The report and API test dialog are also available on mobile.

- 401/403: verify key and image permissions.
- 404: verify URL and image availability.
- HTTP 200 with unsupported image response: inspect Content-Type; the response may not be an image.
- Network request failed: no HTTP response was available to the plugin.

Supported downloads: PNG, JPEG, GIF, WebP, BMP, AVIF (recognized signatures), maximum 30 MiB. Binary responses with recognized signatures are accepted. SVG supports local fallback only.

## Git and security

Do not commit `.obsidian/plugins/hackmd-image-loader/data.json`: it contains the API key in plaintext. Add this path to `.gitignore`, and remove it from Git tracking if already tracked. Rotate any previously exposed key. Configure each device separately. Sync downloaded private images only through an appropriately secured private repository.

## Validation and limitations

JavaScript syntax checked and desktop redirect behavior tested with mocked HTTP responses. Actual HackMD authorization, Obsidian rendering, and desktop/mobile integration require real-environment testing. No API token is embedded in the distribution.

## v0.2.3 folder handling

Resolve existing attachment folders using the filesystem adapter, including case differences, and serialize folder creation. Report file/folder collisions separately. Never overwrite existing images or modify Markdown.

## v0.2.4 Retry and rate limiting

Defaults: 2 retries (3 total attempts), 35-second timeout per HTTP request, 3.2-second global interval between authenticated HackMD requests, and 6 concurrent image requests. All four settings are configurable; restart the plugin after changing concurrency. Network failures, timeouts, HTTP 408/425 and 5xx responses are retried with 1s then 2s backoff by default. Desktop storage retries reuse the signed URL; a storage 403 refreshes it through HackMD. HackMD 401 and HTTP 429 pause new requests; wait for the rate limit or correct the key before manually retrying. Already in-flight requests can finish. HackMD 403/404 and validation or filesystem errors do not automatically retry. Mobile Fetch follows redirects automatically and cannot independently retry the storage leg; CORS restrictions may persist.

```mermaid
flowchart TD
    A[Missing local image] --> B[Bounded download queue]
    B --> C[Global authenticated request interval]
    C --> D[HackMD GET]
    D --> E[S3 signed URL GET without token]
    E --> F{Response valid?}
    F -->|Yes| G[Save image without Markdown changes]
    D -->|Transient error| H{Attempts remaining?}
    E -->|Timeout or transient error| H
    E -->|403| I[Refresh signed URL]
    I --> H
    H -->|Yes| J[Backoff]
    J --> B
    H -->|No| K[Failed image report]
    D -->|401 or 429| L[Pause new requests]
    E -->|429| L
```

Desktop uses Node HTTPS, not curl. No forced IPv4 setting or separate 10-second connect timeout is implemented. Mobile and actual HackMD integration still require real-device testing.

## v0.2.5 Local First

Added configurable loading priority and immediate local rendering after a successful automatic download in Local First mode. New installations use `Attachments`; existing users can change their saved folder in Settings. Existing files and Markdown are not modified. Local lookup still prefers the configured folder, then a unique matching filename anywhere in the Vault. Corrupt local files are not automatically replaced. Desktop/mobile rendering requires real-device verification.

# System Context & Design Document: VibeScribe

## 1. Project Overview

**Objective:** Build a serverless MVP application called **VibeScribe**. Hosted on Firebase, VibeScribe will listen for video file uploads in a designated Box input folder, process the audio through Deepgram for transcription and intelligence extraction, and automatically upload a highly readable, formatted Markdown file to a designated Box output folder. The video file is then relocated out of the input folder, giving the system a clean, folder-based state machine with no external manifest or database required.

**Target Infrastructure:**

* **Compute:** Firebase Cloud Functions **2nd Gen** (Node.js/TypeScript) — required for the 60-minute timeout ceiling needed to handle 30–90+ minute video files.
* **Storage & Trigger:** Box API & Box Webhooks.
* **Processing Engine:** Deepgram Nova-3 API.
* **Configuration:** A local `config.json` file (committed without secrets) stores Box folder IDs and processing options.

---

## 2. Folder-Based State Machine (Box)

Rather than a database or manifest, the location of a file in Box represents its processing state. All folder IDs are stored in `config.json`.

```
Box Folder Structure:
├── /input               ← Webhook watches this folder. Drop videos here.
├── /processing          ← File moved here immediately on webhook (dedup lock).
├── /processed           ← On SUCCESS: video + transcript .md moved/uploaded here.
└── /errors              ← On FAILURE: video + error .json moved/uploaded here.
```

**State Transitions:**

| State | Location | Trigger |
|---|---|---|
| Pending | `/input` | File uploaded by user |
| Processing | `/processing` | Webhook fires, file moved here immediately (blocks duplicates) |
| Success | `/processed` | Deepgram returns, MD uploaded, video moved |
| Failed | `/errors` | Any unrecoverable error; video moved + error JSON written |

**Re-processing on error:** To retry a failed file, the user manually moves it from `/errors` back to `/input`. The webhook fires again automatically.

---

## 3. Infinite Loop Prevention

Since the input and output folders are **separate Box folders**, uploading the `.md` file to `/processed` will never trigger the VibeScribe webhook, which is scoped exclusively to `/input`. No additional guard logic is required beyond the Box webhook folder scope.

Additionally, the Box webhook will be configured with a **file type filter** to only fire on video formats (`.mp4`, `.mov`, `.mkv`, `.avi`, `.webm`), preventing unintended triggers from any other file type dropped in the input folder.

---

## 4. Security & Privacy Requirements

* **Webhook Validation:** The Firebase function must validate the Box webhook signature on every invocation to ensure the payload genuinely originates from Box.
* **Deepgram Privacy Lock:** All API calls to Deepgram **must** include `mip_opt_out=true`. This enforces a strict zero-retention policy where audio and transcript data are not stored or used for model training.
* **Zero-Download Processing:** The Cloud Function never downloads the video file. It obtains a pre-signed download URL from Box and passes it to Deepgram, which fetches the file server-to-server at data-center speeds.
* **Secrets Management:** All credentials are stored in Firebase Secret Manager (via `defineSecret`), never in source code or `config.json`.

---

## 5. Deepgram Configuration

When sending the audio stream to Deepgram, configure the request with the following parameters:

| Parameter | Value | Purpose |
|---|---|---|
| `model` | `nova-3` | Fastest, most accurate model |
| `smart_format` | `true` | Auto-formats dates, times, punctuation |
| `diarize` | `true` | Identifies and separates speakers |
| `paragraphs` | `true` | Intelligently breaks monologue into readable paragraphs — avoids walls of text natively |
| `utterances` | `true` | Provides utterance-level timing data for optional timestamps |
| `summarize` | `v2` | Generates a concise executive summary |
| `topics` | `true` | Extracts key topics discussed |
| `mip_opt_out` | `true` | Strict data privacy / zero retention |

> **Note:** Verify `mip_opt_out` parameter name and availability against your Deepgram account tier before going to production.

---

## 6. Markdown Formatting Specifications

The raw JSON returned by Deepgram must be parsed and converted into a clean, highly readable `.md` file. Formatting must prioritize scannability and visual clarity.

* **Document Header:** Original filename and processing timestamp (ISO 8601).
* **Executive Summary:** Deepgram-generated summary at the top using blockquotes (`>`).
* **Key Topics:** Detected topics as a clean bulleted list immediately below the summary.
* **Transcript Layout:**
  * Speaker labels in bold (e.g., `**Speaker 1:**`).
  * Double line break (empty line) between different speakers.
  * Leverage Deepgram's native `paragraphs` output to avoid long monologue blocks — no custom splitting logic needed.
  * Optional timestamps per utterance in muted format (e.g., `[00:02:34]`), sourced from `utterances` data.

**Output filename convention:** `{original_filename}_VibeScribe.md`

---

## 7. Error Output Specification

On any unrecoverable failure, the function will:

1. Upload a JSON error report to the `/errors` Box folder.
2. Move the original video file from `/input` to the `/errors` folder.

**Error file format:** `{original_filename}_VibeScribe_ERROR.json`

```json
{
  "source_file": "presentation.mp4",
  "source_file_id": "box_file_id_here",
  "error_timestamp": "2026-03-12T14:32:00Z",
  "stage": "deepgram_processing",
  "error_message": "Deepgram API returned 429: rate limit exceeded",
  "box_folder_id": "input_folder_id_here"
}
```

**Stages** that can be reported: `webhook_validation`, `box_auth`, `box_move_to_processing`, `deepgram_transcription`, `markdown_generation`, `box_upload`.

---

## 8. Application Flow (Step-by-Step)

1. **Event Trigger:** A video file (e.g., `presentation.mp4`) is uploaded to the `/input` Box folder.
2. **Webhook Fired:** Box sends a `FILE.UPLOADED` event payload to the VibeScribe Firebase Cloud Function URL. (Only fires for whitelisted video file extensions.)
3. **Signature Validation:** The function verifies the Box webhook HMAC signature. Returns `200 OK` immediately on invalid signature.
4. **Move to Processing:** The file is moved from `/input` to `/processing` immediately. This acts as an atomic dedup lock — if a duplicate webhook fires, the move will fail and the duplicate is discarded.
5. **Get Download URL:** A pre-signed Box download URL is obtained (valid ~15 minutes, no auth headers required).
6. **Deepgram Transcription:** The URL is sent to Deepgram's pre-recorded API. Deepgram fetches the file server-to-server from Box's CDN at data-center speeds. No file is downloaded by the Cloud Function.
7. **Parse & Transform:** The Deepgram JSON response is parsed and transformed into a Markdown string per the formatting specification.
8. **Upload Transcript:** The `.md` file is uploaded to the `/processed` Box folder.
9. **Move Source Video:** The original video file is moved from `/processing` to `/processed` via the Box API.
10. **Done.** On any exception at any step, jump to the error flow (Section 7) — file is moved from `/processing` to `/errors`.

---

## 9. Configuration File (`config.json`)

Stores non-secret, environment-specific configuration. Committed to the repository. Secrets are **never** stored here.

```json
{
  "box": {
    "inputFolderId": "REPLACE_WITH_BOX_FOLDER_ID",
    "processingFolderId": "REPLACE_WITH_BOX_FOLDER_ID",
    "processedFolderId": "REPLACE_WITH_BOX_FOLDER_ID",
    "errorFolderId": "REPLACE_WITH_BOX_FOLDER_ID",
    "allowedVideoExtensions": [".mp4", ".mov", ".mkv", ".avi", ".webm"]
  },
  "deepgram": {
    "model": "nova-3",
    "smart_format": true,
    "diarize": true,
    "paragraphs": true,
    "utterances": true,
    "summarize": "v2",
    "topics": true,
    "mip_opt_out": true
  }
}
```

---

## 10. Required Secrets (Firebase Secret Manager)

Stored via `firebase functions:secrets:set`. Never in source code.

| Secret Name | Description |
|---|---|
| `BOX_CLIENT_ID` | Box app client ID |
| `BOX_CLIENT_SECRET` | Box app client secret |
| `BOX_WEBHOOK_SIGNATURE_KEY` | HMAC key for webhook signature validation |
| `BOX_JWT_CONFIG` | Full Box JWT service account config JSON (base64 encoded) |
| `DEEPGRAM_API_KEY` | Deepgram API key |

> **Note:** `BOX_DEVELOPER_TOKEN` is for local development only (1-hour expiry). Use JWT service account authentication for all deployed environments.

---

## 11. Technology Stack

| Layer | Choice | Rationale |
|---|---|---|
| Runtime | Node.js 20 / TypeScript | Best Firebase + Box SDK support; strong typing |
| Cloud Functions | Firebase 2nd Gen | 60-min timeout for long video transcription |
| Box SDK | `box-node-sdk` | Official server-side SDK with JWT auth support |
| Deepgram SDK | `@deepgram/sdk` | Official Node SDK with streaming support |
| Secrets | Firebase Secret Manager | `defineSecret` in Cloud Functions v2 |

---

## 12. Future Considerations (Post-MVP)

* **Speaker Name Resolution:** A post-processing agent could read the `.md` file and replace generic speaker labels (`Speaker 0`) with real names based on a provided name-to-speaker mapping file.
* **Chapters:** Replace or augment `detect_topics` with Deepgram's `chapters` feature for timestamp-anchored chapter titles.
* **Web UI:** A simple dashboard for monitoring processing status, browsing transcripts, and managing folder configuration.
* **Notifications:** Slack or email webhook on success/failure events.

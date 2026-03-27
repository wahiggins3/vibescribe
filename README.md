# VibeScribe

A serverless pipeline that watches a Box folder for video uploads, transcribes the audio via Deepgram Nova-3, and writes a clean, formatted Markdown transcript back to Box.

## Architecture

```
Box /input folder  →  Firebase Cloud Function (2nd Gen)  →  Deepgram Nova-3
                           │                                  (fetches file
                           │  move to /processing             directly from
                           │  get pre-signed URL              Box CDN)
                           │                                      ↓
                           └────────────────────────── Box /processed or /errors
```

The Cloud Function never downloads the video. It gets a pre-signed download URL from Box and passes it to Deepgram, which fetches the file server-to-server at data-center speeds.

### Folder-Based State Machine

File location in Box represents processing state — no database or manifest required.

| State | Location | What happened |
|---|---|---|
| Pending | `/input` | User dropped a video file |
| Processing | `/processing` | Webhook fired; file moved here immediately to prevent duplicates |
| Success | `/processed` | Video + `.md` transcript |
| Failed | `/errors` | Video + `_ERROR.json` report |

### Duplicate Webhook Handling

Box webhooks use at-least-once delivery, so duplicates are expected. VibeScribe handles this with a **move-first** strategy: the very first action after authentication is moving the file from `/input` to `/processing`. If a second webhook fires for the same file, the move fails (file is already gone) and the duplicate is discarded.

## Project Structure

```
vibescribe/
├── firebase.json
├── .firebaserc
├── system.md                 # Design document & architecture spec
└── functions/
    ├── config.json              # Non-secret config: Box folder IDs, Deepgram params
    ├── package.json
    ├── tsconfig.json
    └── src/
        ├── index.ts             # Cloud Function entry point + secret definitions
        ├── types.ts             # Shared TypeScript interfaces
        ├── handlers/
        │   └── webhookHandler.ts  # Pipeline orchestration + dedup logic
        ├── services/
        │   ├── boxService.ts      # Box API: auth, download URL, upload, move
        │   └── deepgramService.ts # Deepgram: URL-based transcription
        └── utils/
            └── markdownFormatter.ts  # Deepgram JSON → readable Markdown
```

## Setup

### 1. Prerequisites

- Node.js 20+
- Firebase CLI: `npm install -g firebase-tools`
- A Firebase project on the Blaze plan (required for outbound network calls)
- A Box app with JWT service account authentication (App + Enterprise Access)
- A Deepgram account with a Nova-3-enabled API key

### 2. Configure Box Folders

Create four folders in Box and copy their IDs into `functions/config.json`:

- **input** — drop videos here to trigger processing
- **processing** — files live here while being transcribed (prevents duplicates)
- **processed** — successful outputs land here (video + transcript)
- **errors** — failed jobs land here (video + error JSON)

Make sure the Box JWT service account user has **Editor** access to all four folders (or their shared parent).

Find a folder ID by opening it in Box on the web — it's the number in the URL: `https://app.box.com/folder/123456789`.

### 3. Configure Box Webhook

In the Box Developer Console, create a webhook on the **input folder** with:

- **Trigger:** `FILE.UPLOADED`
- **URL:** your Firebase Cloud Function URL (available after first deploy)

### 4. Store Secrets in Firebase

```bash
firebase functions:secrets:set BOX_CLIENT_ID
firebase functions:secrets:set BOX_CLIENT_SECRET
firebase functions:secrets:set BOX_WEBHOOK_SIGNATURE_KEY
firebase functions:secrets:set DEEPGRAM_API_KEY

# For JWT config: base64-encode the full JSON from Box Developer Console
cat box-jwt-config.json | base64 | firebase functions:secrets:set BOX_JWT_CONFIG

# Box service account user ID (for impersonation if needed)
firebase functions:secrets:set BOX_USER_ID
```

### 5. Set Firebase Project

```bash
firebase use --add
```

### 6. Install & Deploy

```bash
cd functions
npm install
npm run build
cd ..
firebase deploy --only functions
```

## Pipeline Flow

1. Video uploaded to `/input` in Box
2. Box webhook fires `FILE.UPLOADED` event
3. Cloud Function validates request, authenticates with Box
4. File is **moved** from `/input` to `/processing` (instant — blocks duplicates)
5. Pre-signed download URL obtained from Box (milliseconds)
6. URL sent to Deepgram — Deepgram fetches the video server-to-server
7. Deepgram returns transcription with diarization, summary, and topics
8. Markdown transcript formatted and uploaded to `/processed`
9. Video moved from `/processing` to `/processed`
10. On any error: video moved to `/errors` with a JSON error report

## Re-processing a Failed File

Move the video from `/errors` back to `/input`. The webhook fires automatically and the pipeline retries from scratch.

## Secrets Reference

| Secret | Description |
|---|---|
| `BOX_CLIENT_ID` | Box app client ID |
| `BOX_CLIENT_SECRET` | Box app client secret |
| `BOX_WEBHOOK_SIGNATURE_KEY` | HMAC key for webhook signature validation |
| `BOX_JWT_CONFIG` | Full Box JWT config JSON, base64-encoded |
| `BOX_USER_ID` | Box service account user ID |
| `DEEPGRAM_API_KEY` | Deepgram API key |

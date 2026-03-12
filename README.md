# VibeScribe

A serverless pipeline that watches a Box folder for video uploads, transcribes the audio via Deepgram Nova-3, and writes a clean, formatted Markdown transcript back to Box.

## Architecture

```
Box /input folder  →  Firebase Cloud Function (2nd Gen)  →  Deepgram Nova-3
                                                          ↓
                                          Box /processed or /errors folder
```

File location in Box acts as processing state — no database or manifest required.

| State | Location |
|---|---|
| Waiting | `/input` |
| Processing | `/input` (stays put during processing) |
| Success | `/processed` (video + `.md` transcript) |
| Failed | `/errors` (video + `_ERROR.json` report) |

## Project Structure

```
vibescribe/
├── firebase.json
├── .firebaserc
└── functions/
    ├── config.json              # Non-secret config: Box folder IDs, Deepgram params
    └── src/
        ├── index.ts             # Cloud Function entry point + secret definitions
        ├── types.ts             # Shared TypeScript interfaces
        ├── handlers/
        │   └── webhookHandler.ts  # Main orchestration logic
        ├── services/
        │   ├── boxService.ts      # Box API: auth, download, upload, move
        │   └── deepgramService.ts # Deepgram: stream transcription
        └── utils/
            └── markdownFormatter.ts  # Deepgram JSON → Markdown
```

## Setup

### 1. Prerequisites

- Node.js 20+
- Firebase CLI: `npm install -g firebase-tools`
- A Firebase project (Blaze plan required for outbound network calls)
- A Box app with JWT service account authentication configured
- A Deepgram account with a Nova-3-enabled API key

### 2. Configure Box Folders

Create three folders in Box and copy their IDs into `config.json`:

- **Input** — drop videos here to trigger processing
- **Processed** — successful outputs land here (video + transcript)
- **Errors** — failed jobs land here (video + error JSON)

Find a folder ID by opening it in Box on the web — it's the number in the URL: `https://app.box.com/folder/123456789`.

### 3. Configure Box Webhook

In the Box Developer Console, create a webhook on the **input folder** with:

- **Trigger:** `FILE.UPLOADED`
- **URL:** your Firebase Cloud Function URL (available after first deploy)
- **File extension filter:** `.mp4`, `.mov`, `.mkv`, `.avi`, `.webm`

### 4. Store Secrets in Firebase

```bash
firebase functions:secrets:set BOX_CLIENT_ID
firebase functions:secrets:set BOX_CLIENT_SECRET
firebase functions:secrets:set BOX_WEBHOOK_SIGNATURE_KEY
firebase functions:secrets:set DEEPGRAM_API_KEY

# For JWT config: base64-encode the full JSON from Box Developer Console
cat box-jwt-config.json | base64 | firebase functions:secrets:set BOX_JWT_CONFIG
```

### 5. Set Firebase Project

Update `.firebaserc` with your Firebase project ID, or run:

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

## Local Development

```bash
cd functions
npm run build:watch   # TypeScript watch mode in one terminal

firebase emulators:start --only functions   # in another terminal
```

Use `ngrok` or similar to expose the local emulator port for Box webhook testing.

## Re-processing a Failed File

Move the video from the Box `/errors` folder back to `/input`. The webhook will fire automatically and the pipeline will retry from scratch.

## Secrets Reference

| Secret | Description |
|---|---|
| `BOX_CLIENT_ID` | Box app client ID |
| `BOX_CLIENT_SECRET` | Box app client secret |
| `BOX_WEBHOOK_SIGNATURE_KEY` | HMAC key for webhook signature validation |
| `BOX_JWT_CONFIG` | Full Box JWT config JSON, base64-encoded |
| `DEEPGRAM_API_KEY` | Deepgram API key |

> `BOX_DEVELOPER_TOKEN` is for local dev only (expires hourly). Never use in production.

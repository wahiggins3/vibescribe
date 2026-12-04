# VibeScribe

A serverless AI transcription pipeline for Box. Transcribe any video or audio file directly from the Box UI — right-click a file, click **VibeScribe**, and get back a formatted Markdown transcript, processing stats, and clickable chapter markers, all inside Box.

## Three Ways to Transcribe

### 1. Box Web App Integration (on-demand)
Right-click any video or audio file in Box → **Integrations → VibeScribe**. A popup dialog lets you:
- Save the transcript to the same folder or a custom folder
- Optionally copy or move the original file to the output folder
- Toggle AI-generated chapter markers (clickable timestamps in the Box video player)

### 2. Folder Webhook (automated)
Drop a video into the `/input` folder in Box and the pipeline fires automatically. Output lands in `/processed/{filename}/`.

### 3. Box Automate (workflow integration)
Use VibeScribe as an HTTPS step inside any Box Automate workflow. Trigger on file upload, metadata change, or any other Box event — then chain downstream actions like Slack notifications, metadata tagging, or task assignment after transcription completes.

→ See [BOX_AUTOMATE_INTEGRATION.md](BOX_AUTOMATE_INTEGRATION.md) for the full setup guide.

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│  Box Web App Integration (on-demand)                            │
│                                                                 │
│  User right-clicks file → Box opens popup window               │
│       ↓                                                         │
│  vibescribeCallback (Cloud Function)                            │
│    • exchanges OAuth auth_code for user access token            │
│    • fetches file name from Box API                             │
│    • stores session in Firestore (15-min TTL)                   │
│    • redirects to Firebase Hosting popup UI                     │
│       ↓                                                         │
│  Firebase Hosting (public/index.html)                           │
│    • shows output folder picker, video action, chapter toggle   │
│    • calls vibescribeSession to load Box folder picker          │
│       ↓                                                         │
│  vibescribeTrigger (Cloud Function)                             │
│    • returns 202 immediately, runs pipeline async               │
│    • posts ⏳ progress comment on video file                    │
│       ↓                                                         │
│  Shared Transcription Pipeline                                  │
│    • Box pre-signed URL → Deepgram Nova-3 (server-to-server)   │
│    • format Markdown → upload transcript                        │
│    • copy/move video (if requested)                             │
│    • post stats comments + shared links on both files           │
│    • generate AI chapter markers via OpenRouter/DeepSeek        │
│    • post clickable timestamp comments on video                 │
└─────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────┐
│  Folder Webhook (automated)                                     │
│                                                                 │
│  File uploaded to /input → Box fires FILE.UPLOADED webhook      │
│       ↓                                                         │
│  vibescribe (Cloud Function)                                    │
│    • validates HMAC webhook signature                           │
│    • moves file to /processing (dedup lock)                     │
│    • creates /processed/{name}/ subfolder                       │
│    • runs same shared transcription pipeline                    │
└─────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────┐
│  Box Automate HTTPS Connector                                   │
│                                                                 │
│  Box Automate workflow reaches HTTPS Request step               │
│       ↓                                                         │
│  vibescribeTrigger (Cloud Function)                             │
│    • validates api_key field in request body                    │
│    • returns HTTP 200 immediately (Automate continues)          │
│    • runs pipeline async via JWT service account                │
│    • Box Automate can chain: notify, tag, route, sign           │
└─────────────────────────────────────────────────────────────────┘
```

The Cloud Function **never downloads video bytes**. It gets a pre-signed URL from Box and passes it to Deepgram, which fetches the file server-to-server at data-center speeds.

---

## Supported File Types

| Category | Extensions |
|---|---|
| Video | `.mp4` `.mov` `.mkv` `.avi` `.webm` |
| Audio | `.mp3` `.m4a` `.wav` `.flac` `.aac` `.ogg` |

---

## What You Get Back

For every transcribed file, VibeScribe delivers inside Box:

1. **`{filename}_VibeScribe.md`** — formatted Markdown transcript with:
   - Executive summary
   - Key topics
   - Speaker-diarized transcript with timestamps
2. **Stats comment** on both the video and transcript files:
   - File size, audio duration, speaker count, word count
   - Deepgram confidence score and model
   - Pipeline and Deepgram processing times
   - Shared links to both files (cross-linked)
3. **Chapter marker comments** on the video file:
   - Clickable timestamps that jump to that moment in the Box video player
   - AI-generated descriptive titles (e.g., *"Quarterly Revenue Analysis and Forecast"*)

---

## Project Structure

```
vibescribe/
├── firebase.json                  # Hosting + Functions config + Hosting rewrites
├── .firebaserc
├── public/                        # Firebase Hosting — popup UI
│   ├── index.html                 # Dialog: output folder, video action, chapter toggle
│   ├── app.js                     # Vanilla JS: session fetch, Box Picker, Transcribe flow
│   └── style.css                  # Box-inspired design
└── functions/
    ├── config.json                # Non-secret config: Box folder IDs, Deepgram params, hosting URL
    ├── package.json
    ├── tsconfig.json
    └── src/
        ├── index.ts               # All Cloud Function entry points + secret definitions
        ├── types.ts               # Shared TypeScript interfaces
        ├── handlers/
        │   ├── webhookHandler.ts  # Folder webhook orchestration + dedup logic
        │   ├── callbackHandler.ts # OAuth auth_code exchange + session creation
        │   └── triggerHandler.ts  # Session validation + async pipeline kickoff
        ├── pipeline/
        │   └── transcriptionPipeline.ts  # Shared core: Deepgram → Markdown → Box upload → comments
        ├── services/
        │   ├── boxService.ts      # Box API: auth (JWT + OAuth), files, comments, shared links
        │   ├── deepgramService.ts # Deepgram: URL-based transcription
        │   ├── chapterService.ts  # OpenRouter/DeepSeek: chapter generation + transcript builder
        │   ├── firebaseService.ts # Firestore singleton for session storage
        │   └── oauthService.ts    # Box OAuth auth_code → access token exchange
        └── utils/
            ├── markdownFormatter.ts  # Deepgram JSON → readable Markdown
            └── statsFormatter.ts     # Pipeline stats → Box comment text
```

---

## Cloud Functions

| Function | Trigger | Timeout | Memory | Purpose |
|---|---|---|---|---|
| `vibescribe` | HTTP POST (Box webhook) | 3600s | 2 GiB | Folder-based auto-transcription |
| `vibescribeCallback` | HTTP GET (Box OAuth redirect) | 30s | 256 MiB | Exchange auth_code, create session, redirect to popup |
| `vibescribeSession` | HTTP GET | 10s | 256 MiB | Return session data + access token for Box Picker |
| `vibescribeTrigger` | HTTP POST | 3600s | 2 GiB | Two auth paths: OAuth session (popup) or API key (Box Automate) |

All functions are deployed to `us-central1`. The popup UI and Box Automate connector both call `vibescribeTrigger` through **Firebase Hosting rewrites** to avoid corporate network DNS filtering of `*.cloudfunctions.net`.

---

## Setup

### Prerequisites

- Node.js 20+
- Firebase CLI: `npm install -g firebase-tools`
- A Firebase project on the Blaze plan (required for outbound network calls and Firestore)
- A Box developer account with access to Box Developer Console
- A Deepgram account with a Nova-3-enabled API key
- An OpenRouter account with access to DeepSeek V3

### 1. Firebase Project Setup

```bash
firebase use --add
```

Enable **Cloud Firestore** (Standard edition, `us-central1` region) in the Firebase Console. VibeScribe uses it to store OAuth sessions with a 15-minute TTL.

### 2. Box — JWT App (for webhook flow)

In the Box Developer Console, create a **Platform App → Server Authentication (JWT)**:

- Required scopes: Read/Write all files and folders
- Download the JWT config JSON, base64-encode it:
  ```bash
  cat box-jwt-config.json | base64 | firebase functions:secrets:set BOX_JWT_CONFIG
  ```
- Have a Box Admin authorize the app in **Admin Console → Platform → Platform Apps**
- Create a webhook on your `/input` folder with trigger `FILE.UPLOADED` pointing to the `vibescribe` Cloud Function URL

Create four folders in Box and copy their IDs into `functions/config.json`:

| Folder | Purpose |
|---|---|
| `input` | Drop videos here to trigger processing |
| `processing` | Files live here during transcription (dedup lock) |
| `processed` | Success: video + transcript subfolder |
| `errors` | Failed jobs: video + JSON error report |

### 3. Box — OAuth 2.0 App (for Web App Integration)

In the Box Developer Console, create a second **Platform App → User Authentication (OAuth 2.0)**:

1. **Configuration tab:**
   - Add Redirect URI: `https://vibescribe-86298.web.app/vibescribeCallback`
   - Enable scopes: **Read all files and folders** + **Write all files and folders**

2. **Box Web Integrations tab:**
   - Integration name: `VibeScribe`
   - Supported file extensions: `mp4,mov,mkv,avi,webm,mp3,m4a,wav,flac,aac,ogg` *(no leading dots)*
   - Permissions Requirement: **Full permissions are required**
   - Web Integration Scopes: **The parent folder of the file/folder from which this web integration is invoked** *(critical — file-only scope prevents reading parent folder metadata)*
   - Client Callback URL: `https://vibescribe-86298.web.app/vibescribeCallback`
   - Callback Parameters (add all four):

     | Name | Value |
     |---|---|
     | `auth_code` | `#auth_code#` |
     | `file_id` | `#file_id#` |
     | `file_extension` | `#file_extension#` |
     | `redirect_to_box_url` | `#redirect_to_box_url#` |

   - Web Integration Status: **Online**

3. **Admin Console → Platform → Platform Apps → User Authentication Apps:**
   - Find the app by Client ID → click **Enable**

4. Copy the Client ID and Client Secret:
   ```bash
   firebase functions:secrets:set BOX_OAUTH_CLIENT_ID
   firebase functions:secrets:set BOX_OAUTH_CLIENT_SECRET
   ```

### 4. Store All Secrets

```bash
# JWT / webhook secrets
firebase functions:secrets:set BOX_CLIENT_ID
firebase functions:secrets:set BOX_CLIENT_SECRET
firebase functions:secrets:set BOX_WEBHOOK_SIGNATURE_KEY
firebase functions:secrets:set BOX_USER_ID
cat box-jwt-config.json | base64 | firebase functions:secrets:set BOX_JWT_CONFIG

# Transcription / AI secrets
firebase functions:secrets:set DEEPGRAM_API_KEY
firebase functions:secrets:set OPENROUTER_API_KEY

# OAuth secrets (Web App Integration)
firebase functions:secrets:set BOX_OAUTH_CLIENT_ID
firebase functions:secrets:set BOX_OAUTH_CLIENT_SECRET

# Box Automate HTTPS connector API key
firebase functions:secrets:set VIBESCRIBE_AUTOMATE_KEY
```

### 5. Install & Deploy

```bash
cd functions
npm install
npm run build
cd ..
firebase deploy
```

---

## Webhook Pipeline Flow

1. Video uploaded to `/input` in Box
2. Box fires `FILE.UPLOADED` webhook
3. Cloud Function validates HMAC-SHA256 signature
4. File **moved** to `/processing` — this is the dedup lock (second webhook = move fails = discard)
5. Subfolder created in `/processed/{filename}/`
6. Pre-signed download URL obtained from Box
7. URL sent to Deepgram Nova-3 — Deepgram fetches server-to-server
8. Transcript formatted as Markdown, uploaded to output folder
9. Video moved to output folder
10. Stats comments posted on both files with cross-linked shared URLs
11. Chapter markers generated by DeepSeek via OpenRouter, posted as timestamp comments

On any error: video moved to `/errors` with a JSON error report.

## Web App Integration Flow

1. User right-clicks file in Box → Integrations → VibeScribe
2. Box opens new window, calls `vibescribeCallback` with `auth_code`, `file_id`, `file_extension`, `redirect_to_box_url`
3. Callback exchanges `auth_code` for OAuth user access token, fetches file name, stores session in Firestore
4. User is redirected to Firebase Hosting popup UI
5. UI shows file info, output folder options, chapter toggle
6. If "Choose a folder" selected: Box ContentPicker loads using the user's access token
7. User clicks **Transcribe** → UI POSTs to `vibescribeTrigger`
8. Trigger validates session, posts `⏳ VibeScribe is processing this file...` comment, returns 202
9. Popup shows "Processing Started" — user can close the window
10. Pipeline runs async: same Deepgram → Markdown → upload → comments → chapters flow
11. Progress comment deleted, replaced with stats on completion

---

## Secrets Reference

| Secret | Used By | Description |
|---|---|---|
| `BOX_CLIENT_ID` | `vibescribe` | JWT app client ID |
| `BOX_CLIENT_SECRET` | `vibescribe` | JWT app client secret |
| `BOX_WEBHOOK_SIGNATURE_KEY` | `vibescribe` | HMAC key for webhook signature validation |
| `BOX_JWT_CONFIG` | `vibescribe`, `vibescribeTrigger` | Full Box JWT config JSON, base64-encoded |
| `BOX_USER_ID` | `vibescribe` | Box service account user ID |
| `DEEPGRAM_API_KEY` | `vibescribe`, `vibescribeTrigger` | Deepgram API key |
| `OPENROUTER_API_KEY` | `vibescribe`, `vibescribeTrigger` | OpenRouter API key (DeepSeek chapter generation) |
| `BOX_OAUTH_CLIENT_ID` | `vibescribeCallback`, `vibescribeTrigger` | OAuth 2.0 app client ID |
| `BOX_OAUTH_CLIENT_SECRET` | `vibescribeCallback`, `vibescribeTrigger` | OAuth 2.0 app client secret |
| `VIBESCRIBE_AUTOMATE_KEY` | `vibescribeTrigger` | Pre-shared API key for Box Automate HTTPS connector |

---

## Known Gotchas

- **File extensions in Box Web Integration must have no leading dots.** Use `mp4,mov` not `.mp4,.mov` — Box won't show the integration for any file type with dots in the list.
- **Web Integration Scope must be "parent folder", not "file".** The file-only OAuth scope returns `null` for `file.parent`, blocking transcript upload. Parent folder scope gives the token access to read and write within the containing folder.
- **Corporate networks with OpenDNS/DNS filtering** may block `*.cloudfunctions.net`. All three popup endpoints (`vibescribeCallback`, `vibescribeSession`, `vibescribeTrigger`) are proxied through Firebase Hosting rewrites to avoid this.
- **LLM chapter responses may contain em dashes** (`—`) in place of numbers. The parser cleans these before `JSON.parse`.
- **Box OAuth tokens are short-lived.** Sessions expire after 15 minutes — if the user leaves the popup open too long, Transcribe will return a 401 and they'll need to reopen the integration.

---

## Re-processing a Failed File (Webhook Flow)

Move the video from `/errors` back to `/input`. The webhook fires automatically and the pipeline retries from scratch.


---

## License

MIT. See [LICENSE](LICENSE).

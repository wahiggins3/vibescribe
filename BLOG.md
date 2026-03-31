# VibeScribe: Automatic Video Transcription with Box, Firebase, and Deepgram

## Short Description

> **Drop a video into a Box folder. Get a formatted, speaker-diarized Markdown transcript back — automatically.** VibeScribe is a serverless pipeline built with Firebase Cloud Functions and Deepgram Nova-3 that turns meeting recordings into readable, searchable documents without ever leaving Box. No servers to manage, no files to download, no manual steps.

---

## The Problem

Every organization records meetings. Most of those recordings sit untouched in cloud storage because nobody has time to watch a 60-minute video to find the one thing someone said. Transcription services exist, but they all require manual steps: download the file, upload it somewhere else, wait, copy the result back. The friction kills adoption.

What if you could just drop a video into a folder and walk away?

## What VibeScribe Does

VibeScribe watches a designated Box folder for video uploads. When a file appears, it automatically:

1. **Transcribes** the audio using Deepgram's Nova-3 model
2. **Identifies speakers** with diarization (Speaker 1, Speaker 2, etc.)
3. **Generates an executive summary** of the conversation
4. **Extracts key topics** discussed in the meeting
5. **Formats everything** into a clean, readable Markdown document
6. **Delivers the transcript** back to Box alongside the original video
7. **Posts processing stats** as a comment on both files — with cross-links between the video and its transcript

The entire pipeline runs in under 4 minutes for a typical meeting recording, and the user never leaves Box.

## The Architecture

```
User drops video     Box webhook      Firebase Cloud      Deepgram Nova-3
into /input folder → fires event  →   Function (2nd Gen) → fetches video
                                       │                    directly from
                                       │ moves file to      Box CDN
                                       │ /processing        │
                                       │                    ↓
                                       │               transcription
                                       │               + diarization
                                       │               + summary
                                       │               + topics
                                       │                    │
                                       ↓                    ↓
                                    formats Markdown ← receives results
                                       │
                                       ↓
                                    uploads transcript + moves video
                                    to /processed/{video-name}/
                                       │
                                       ↓
                                    posts stats comments with
                                    cross-links on both files
```

### The Zero-Download Trick

The most interesting architectural decision is that the Cloud Function **never downloads the video file**. Early iterations tried downloading through the Box SDK stream — it worked, but at a painful 3-7 MB/min in Cloud Functions. A 300 MB recording would take over 45 minutes just to download.

The solution: skip the download entirely. The function asks Box for a pre-signed download URL (a temporary, public link to the file on Box's CDN), then passes that URL directly to Deepgram. Deepgram's servers fetch the file from Box at data-center speeds. The Cloud Function only handles lightweight orchestration — it never touches the video bytes.

This one change took the pipeline from 20+ minutes of download time to zero.

### Folder-Based State Machine

Instead of a database or job queue, VibeScribe uses Box folders as a state machine:

| State | Folder | What's happening |
|---|---|---|
| Pending | `/input` | User dropped a video — webhook is about to fire |
| Processing | `/processing` | Pipeline is running — file moved here instantly |
| Completed | `/processed/{name}/` | Transcript + video delivered in a tidy subfolder |
| Failed | `/errors` | Video + error report — move it back to `/input` to retry |

This is simple and visible. Anyone with Box access can see exactly where every file is in the pipeline just by looking at the folder structure. No dashboards, no logs, no status pages needed.

### Move-First Deduplication

Box webhooks use at-least-once delivery — duplicate events are expected and documented. The naive approach of "check if the file is still in the input folder" has a race condition: two webhook instances can both check, both see the file, and both start processing.

VibeScribe solves this with a **move-first** strategy. The very first thing the function does after authentication is move the file from `/input` to `/processing`. Box's move operation is atomic — only one instance can succeed. The second instance's move fails, it logs a "skipping duplicate" message, and exits cleanly.

## What the Output Looks Like

Each processed video gets its own subfolder in `/processed` containing:

- **The original video file** — moved from the input folder
- **A Markdown transcript** — with this structure:
  - Document header with filename and timestamp
  - Executive summary (AI-generated)
  - Key topics (top 10 by frequency, comma-separated)
  - Full speaker-diarized transcript with timestamps

Both files get a **processing stats comment** posted by VibeScribe:

```
📊 VibeScribe Processing Details
─────────────────────────────
File size:          287.4 MB
Audio duration:     54 min 32 sec
Speakers detected:  3
Word count:         8,412
Avg. confidence:    96.3%
Model:              nova-3
Pipeline time:      3 min 28 sec
  └ Deepgram:       3 min 11 sec
Processed:          2026-03-27T19:02:29Z
Request ID:         37f64789-e4ba-46e1-9dad...

🔗 Transcript: https://app.box.com/s/abc123...
```

The video comment links to the transcript; the transcript comment links back to the video. Both links are company-scoped — only authenticated users in the enterprise can access them.

## The Tech Stack

| Layer | Technology | Why |
|---|---|---|
| Compute | Firebase Cloud Functions (2nd Gen) | Serverless, 60-minute timeout, auto-scaling |
| Language | TypeScript / Node.js 20 | Strong typing, best SDK support for Box + Deepgram |
| Storage & Events | Box API + Webhooks | Enterprise content platform with JWT service account auth |
| Transcription | Deepgram Nova-3 | Fast, accurate, supports diarization + summarization + topics |
| Secrets | Firebase Secret Manager | Keeps credentials out of code and config files |
| Privacy | Deepgram `mip_opt_out=true` | Zero data retention — audio and transcripts are never stored by Deepgram |

## What I Learned Building This

**Box SDK streaming is unreliable in Cloud Functions.** The SDK's `getReadStream` method works locally but crawls at single-digit MB/min in Google Cloud's runtime. Multiple HTTP client libraries (axios, native https) also failed to complete downloads from Box's CDN URLs. The fix was to stop trying to download entirely and let Deepgram fetch the file directly.

**Box webhooks are at-least-once, not exactly-once.** Every webhook handler needs a deduplication strategy. Moving the file atomically as the first step is the simplest pattern when your state is folder-based.

**Pre-signed URLs are the glue between cloud services.** Instead of acting as a middleman that downloads from one service and uploads to another, passing a pre-signed URL lets two services talk directly. The orchestrator stays lightweight.

**Folder structure is underrated as a state machine.** For a pipeline like this, folders in a content management system are surprisingly effective for tracking state. They're visible to users, require no infrastructure, and the transitions (file moves) are atomic.

## Source Code

The full project is open source: [github.com/wahiggins3/vibescribe](https://github.com/wahiggins3/vibescribe)

---

*Built with Firebase, Box Platform, and Deepgram Nova-3.*

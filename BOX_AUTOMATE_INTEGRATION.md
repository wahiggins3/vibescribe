# VibeScribe — Box Automate Integration

This guide covers everything needed to use VibeScribe as a step inside a Box Automate workflow via the HTTPS connector. An admin configures the connector once; flow builders can then drop VibeScribe into any workflow without touching code.

---

## How It Works

Box Automate calls the `vibescribeTrigger` endpoint with an API key in the request header. The endpoint validates the key, starts the transcription pipeline using the JWT service account, and returns HTTP 200 immediately so Box Automate can continue to the next step. The pipeline runs asynchronously and posts results back to Box as comments on the original file.

This is additive — the existing right-click Web App Integration and folder webhook flows are unchanged.

---

## Prerequisites

- Box Automate enabled on your enterprise
- Admin access to Box Admin Console (to add the connector allowlist entry)
- `VIBESCRIBE_AUTOMATE_KEY` Firebase secret set (see below)
- VibeScribe functions deployed (`firebase deploy --only functions`)

---

## Part 1 — Secret Setup

If you haven't already set the API key secret:

```bash
cd /path/to/vibescribe
firebase functions:secrets:set VIBESCRIBE_AUTOMATE_KEY
```

Enter a strong random string (32+ characters). Save it securely — you'll need it when configuring the Box Automate connector header.

---

## Part 2 — Box Admin Setup (once)

1. In **Box Admin Console**, confirm Box Automate is enabled for your users.
2. Navigate to **Integrations → Connectors** (label may vary by tenant).
3. Add the VibeScribe domain to the allowlist:
   ```
   https://transcribe.terminusgrid.app
   ```
4. If builders cannot add connectors themselves, pre-create the connector so they can select it from the Automate UI.

---

## Part 3 — Box Automate Flow Configuration

In the Box Workflow Builder, add an **HTTPS Request** outcome and configure it as follows:

### Request Settings

| Field | Value |
|---|---|
| **Connector** | `transcribe.terminusgrid.app` |
| **Method** | `POST` |
| **Endpoint** | `/vibescribeTrigger` |
| **Authorization** | No Auth |

> **Why no auth header?** The endpoint sits behind Firebase Hosting rewrites, which strip all custom HTTP headers before the request reaches the Cloud Function. Authentication is handled via the `api_key` field in the request body instead.

### Request Body

Enable the **Body** toggle and set Content-Type to `application/json`:

```json
{
  "api_key": "<your VIBESCRIBE_AUTOMATE_KEY value>",
  "file_id": "{{trigger.file.id}}",
  "file_name": "{{trigger.file.name}}",
  "chapters_enabled": true,
  "output_folder_id": null
}
```

Use the Box Automate variable picker (`/` key or `\` key depending on your tenant) to insert `trigger.file.id` and `trigger.file.name` dynamically from the workflow trigger context.

### Body Parameters

| Parameter | Type | Required | Description |
|---|---|---|---|
| `api_key` | string | Yes | Must match the `VIBESCRIBE_AUTOMATE_KEY` Firebase secret |
| `file_id` | string | Yes | Box file ID to transcribe |
| `file_name` | string | No | Display name used in output (falls back to file_id if omitted) |
| `chapters_enabled` | boolean | No | Generate AI chapter markers (default: `true`) |
| `output_folder_id` | string or null | No | Folder ID for transcript output; `null` = same folder as source file |

### Response (HTTP 200)

```json
{ "status": "processing", "file_id": "12345678" }
```

### JSONPath Output Variables

Capture these from the response for use in downstream steps:

| Variable name | JSONPath | Meaning |
|---|---|---|
| `vs_status` | `$.status` | Always `"processing"` on success |
| `vs_file_id` | `$.file_id` | The file ID that was submitted |

---

## Part 4 — Test the Flow

1. Click **Test** in the HTTPS Request outcome configuration panel.
2. Confirm HTTP **200** and a JSON body containing `"status": "processing"`.
3. Check the source Box file — within a few minutes it should have:
   - An `⏳ VibeScribe is processing this file...` comment (appears immediately)
   - A stats comment and transcript file (appears when pipeline completes)
   - Chapter marker comments on the video (if `chapters_enabled: true`)

---

## Part 5 — Example Workflow

A practical end-to-end flow combining VibeScribe with Box Automate's native actions:

```
Trigger: File uploaded to [Sales Recordings] folder
    │
    ├─► HTTPS Request → VibeScribe (transcribe)
    │     file_id: {{trigger.file.id}}
    │     chapters_enabled: true
    │
    ├─► Update Metadata → tag file as "transcribed: true"
    │
    ├─► Send Notification → email file owner "Your transcript is ready"
    │
    └─► Assign Task → reviewer to review transcript
```

All post-transcription steps are handled by Box Automate at no extra code cost.

---

## Custom Domain Setup (terminusgrid.app)

If `transcribe.terminusgrid.app` is not yet pointing to Firebase Hosting:

1. In **Firebase Console → Hosting → Add custom domain**, enter `transcribe.terminusgrid.app`.
2. Firebase provides DNS records (A records or CNAME) — add these at your domain registrar.
3. Firebase auto-provisions the SSL certificate. The `.app` TLD enforces HTTPS at the registry level, so all traffic is encrypted.
4. No code changes needed — `firebase.json` already rewrites `/vibescribeTrigger` to the Cloud Function.

Until the custom domain is active, you can use the Firebase Hosting URL directly:
```
https://vibescribe-86298.web.app/vibescribeTrigger
```

---

## Troubleshooting

| Symptom | What to check |
|---|---|
| Builder cannot select connector | `transcribe.terminusgrid.app` not in admin allowlist |
| HTTP 401 from VibeScribe | `api_key` in request body doesn't match the stored `VIBESCRIBE_AUTOMATE_KEY` secret |
| HTTP 400 from VibeScribe | `file_id` missing from request body |
| No transcript appears | Check Firebase Cloud Function logs for pipeline errors |
| Progress comment appears but no transcript | Pipeline may have failed — check file for `❌` error comment |
| SSL / certificate errors | Custom domain SSL not yet provisioned; use the `.web.app` URL temporarily |

---

## How This Differs from the Other Trigger Methods

| | Web App Integration | Folder Webhook | Box Automate |
|---|---|---|---|
| **Who triggers it** | Individual user (right-click) | Anyone who drops a file in `/input` | Box Automate workflow (event-driven) |
| **Auth** | User OAuth token | HMAC-signed webhook | Pre-shared API key (request body) |
| **Box client** | User's own permissions | JWT service account | JWT service account |
| **Setup** | Box Developer Console | Box webhook API | Box Admin Console + Automate UI |
| **Post-processing** | None (VibeScribe posts comments, done) | None | Any Box Automate actions can chain after |
| **Best for** | Ad-hoc, any file, any folder | Automated folder-based intake | Enterprise workflows with downstream steps |

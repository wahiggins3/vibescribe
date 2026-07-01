# VibeScribe Future Features

## Box Automate HTTPS Connector Integration

**Status**: Implemented

See [BOX_AUTOMATE_INTEGRATION.md](BOX_AUTOMATE_INTEGRATION.md) for the full setup guide including connector config, body parameters, JSONPath outputs, example workflow, and custom domain setup.

---

## Box AI Custom Agent for Chapter Generation

**Status**: Planned -- waiting on Box AI Studio agent setup

**Goal**: Replace OpenRouter with a custom Box AI Studio agent for chapter generation, leveraging Box's native AI infrastructure with a configurable model and custom instructions.

### How Box AI Studio Agents Work

Box AI Studio lets you create custom AI agents with specific capabilities (`ask`, `text_gen`, `extract`). Each agent gets:

- A **model** selection (Claude, GPT-4o, Gemini, etc. -- extensive list available)
- **Custom instructions** (system-level prompt baked into the agent)
- An **agent ID** used to reference it in API calls

### API Flow

```
VibeScribe Pipeline
    |
    |--> POST /2.0/ai/text_gen
    |      ai_agent: { type: "ai_agent_id", id: "AGENT_ID" }
    |      items: [{ id: fileId, type: "file", content: transcript }]
    |      prompt: "Generate chapters for this transcript"
    |
    |--> Box AI API --> Box-Managed LLM
    |
    |<-- { answer: "[{...chapters...}]" }
```

### Two Approaches for Calling the Agent

**Option A: Reference a pre-built AI Studio agent by ID (Recommended)**

- Create the agent in the Box AI Studio UI (or via API) with `text_gen` capability
- Set `custom_instructions` with the chapter analysis prompt
- In the API call, reference it with `{ "type": "ai_agent_id", "id": "12345" }`
- The agent's baked-in instructions + model handle the rest
- Allows iterating on instructions in the UI without redeploying code

**Option B: Override the default agent inline**

- No pre-built agent needed
- Pass `{ "type": "ai_agent_text_gen", "basic_gen": { "model": "azure__openai__gpt_4o_mini" } }` directly in the request
- System prompt goes in the `prompt` field

### What to Build in Box AI Studio

Create a custom AI agent in the Box Admin Console / AI Studio with:

- **Name**: `VibeScribe Chapter Generator` (or similar)
- **Capability**: `text_gen` (enabled)
- **Model**: Choose from Box's supported models (e.g., `azure__openai__gpt_4o_mini`, `google__gemini_2_5_flash`, `aws__claude_4_6_sonnet`, etc.)
- **Custom Instructions**: The chapter analysis system prompt (what topics to look for, JSON output format, chapter count rules, etc.)
- **Access State**: `enabled`

After creation, note the **agent ID** (numeric, e.g., `14031`).

### Code Changes Required

#### 1. API Call Structure

The Box AI `POST /2.0/ai/text_gen` endpoint accepts:

```json
{
  "prompt": "Analyze this transcript and generate video chapters...",
  "items": [
    {
      "id": "<video_file_id>",
      "type": "file",
      "content": "<the condensed timestamped transcript>"
    }
  ],
  "ai_agent": {
    "type": "ai_agent_id",
    "id": "<AGENT_ID>"
  }
}
```

Key details:

- The `content` field on an item **overrides** the file's actual content -- so we pass our transcript text directly
- The `items` array requires exactly 1 item for `text_gen`, and it must reference a real file ID (we can use the video file's ID)
- The `prompt` is limited to 10,000 characters
- The response is `{ "answer": "...", "created_at": "...", "completion_reason": "done" }`

#### 2. SDK Considerations

The current `box-node-sdk` (v3.4.x) is the legacy SDK. The Box AI API endpoints may not have typed methods in it. Two options:

- **Use raw HTTP via the SDK's `client.post` method** or direct `fetch` calls with the Box access token
- **Migrate to `box-typescript-sdk-gen`** (the newer auto-generated SDK that has full AI support with `client.ai.createAiTextGen()`)

Recommendation: Use the SDK's raw HTTP request method or extract the access token and use `fetch` directly. This avoids a major SDK migration.

#### 3. Config Changes

Add to `functions/config.json`:

```json
"boxAiAgent": {
  "agentId": "<AGENT_ID>",
  "enabled": true
}
```

Keep the `openrouter` config as a fallback.

#### 4. Service Changes

Add a new function in `functions/src/services/chapterService.ts` (or a new `boxAiService.ts`) that:

- Takes the Box client, transcript text, video file ID, and agent ID
- Calls `POST https://api.box.com/2.0/ai/text_gen` with the agent reference
- Parses the `answer` field (reusing existing `parseChaptersResponse`)
- Falls back to OpenRouter if Box AI fails or is disabled

#### 5. Handler Changes

Update `functions/src/handlers/webhookHandler.ts` to:

- Try Box AI agent first (if configured)
- Fall back to OpenRouter on failure

### Important Constraints and Considerations

- **Box AI Studio requires Enterprise Advanced** -- confirm your account has this
- **Prompt length limit**: 10,000 characters for the `prompt` field. The transcript goes in the `content` field of the item, which has a 1MB text limit -- more than enough
- **JWT service account access**: The service account must have the `ai.readwrite` scope enabled in the Box app configuration
- **No secret needed**: Unlike OpenRouter, Box AI uses the same JWT authentication already in place -- no new API key required
- **Agent iteration**: Custom instructions can be updated in the Box AI Studio UI without code changes or redeployment

### Implementation Steps

1. Create the Box AI agent in AI Studio (UI or API) with `text_gen` capability and chapter-generation instructions
2. Provide the agent ID
3. Add Box AI chapter generation code alongside the existing OpenRouter code
4. Add the agent ID to config and deploy
5. Test with a video drop

---

## Cost Analysis (Per Transcription)

Current per-run cost is very low. Estimates based on a typical 30–60 minute enterprise video:

### Deepgram Nova-3 (transcription)

| Video length | Estimated cost |
|---|---|
| 15 min | ~$0.07 |
| 30 min | ~$0.13 |
| 60 min | ~$0.26 |
| 90 min | ~$0.39 |

Pricing: ~$0.0043/minute for Nova-3 pre-recorded. Features in use (diarize, summarize, topics, paragraphs, smart_format) are included at this tier. Confirm current rates at [deepgram.com/pricing](https://deepgram.com/pricing).

### OpenRouter + DeepSeek V3.2 (chapter generation)

DeepSeek V3.2 is one of the cheapest capable models available. A typical chapter request sends ~5,000 input tokens (150-line transcript + system prompt) and receives ~200 output tokens (8 chapters as JSON).

| Metric | Value |
|---|---|
| Input cost | ~$0.14 / million tokens |
| Output cost | ~$0.28 / million tokens |
| **Cost per transcription** | **< $0.001 (sub-penny)** |

The chapter generation step is essentially free at current OpenRouter rates. Confirm at [openrouter.ai/models](https://openrouter.ai/models).

### Box AI (future, if migrated)

- **$0.00** per call — included in Box Business Plus and above subscriptions
- No new secrets or API keys required
- Eliminates the only meaningful external AI dependency

### Firebase (Cloud Functions + Firestore)

- Functions: Blaze plan pay-as-you-go. Transcription runs use the 3600s / 2 GiB function. At typical video lengths (under 60 min of wall-clock pipeline time), cost is well within Firebase's free-tier monthly allowances for low-volume usage.
- Firestore: OAuth sessions (15-min TTL, one document per transcription). Negligible read/write costs.

### Summary

For a 30-minute video, total cost is roughly **$0.13–$0.15** (almost entirely Deepgram). The AI chapter step adds less than $0.001. Box AI migration would reduce this further and remove the only external data dependency.

---

## Security Considerations

### Current Data Flow

```
Video file     → Box CDN (pre-signed URL)
                    ↓
               Deepgram servers (Deepgram fetches directly from Box CDN)
                    ↓ transcript JSON
               Cloud Function (formats, uploads transcript)
                    ↓ condensed transcript text
               OpenRouter → DeepSeek API (external, third-party)
                    ↓ chapter JSON
               Box (comments posted via API)
```

### Key Risks with Current Architecture

1. **Transcript content leaves the Box ecosystem** — The condensed transcript sent to OpenRouter/DeepSeek is a summary of the video's spoken content. For enterprise customers with confidential meeting recordings (sales calls, board meetings, legal discussions), this may violate data handling policies.

2. **Third-party AI provider data retention** — OpenRouter and DeepSeek have their own data retention and training opt-out policies. VibeScribe sets `"mip_opt_out": true` in Deepgram config (opts out of model improvement training), but no equivalent is set for OpenRouter.

3. **External API key exposure surface** — `OPENROUTER_API_KEY` is an additional secret to manage, rotate, and audit.

### Box AI Addresses These Concerns

- Transcript content stays entirely within the Box platform (same trust boundary as the video itself)
- No new third-party data processor — Box AI uses Box-managed infrastructure (Anthropic, Azure OpenAI) under Box's BAA/DPA
- No additional API key — uses existing JWT authentication
- Audit-able via Box's platform logging

### Immediate Mitigations (Pre-Box AI Migration)

- `mip_opt_out: true` is already set in Deepgram config — transcript audio is not used for model training
- OpenRouter supports an `X-Opt-Out` header for data retention — add this to the chapter request headers in `chapterService.ts`:
  ```typescript
  headers: {
    'Authorization': `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
    'X-Data-Policy': 'deny_training',  // OpenRouter training opt-out
  }
  ```
- For highest security: disable chapter generation (`chaptersEnabled: false`) for sensitive recordings until Box AI migration is complete

### OAuth Flow Security Notes

- OAuth access tokens are stored in Firestore with a 15-minute TTL and are never logged
- Sessions are single-use — the token is consumed when `vibescribeTrigger` fires
- The popup UI never receives the raw access token directly (it fetches it from `vibescribeSession` which validates the session server-side)
- For a published/multi-tenant product: add PKCE to the OAuth flow and consider token refresh rather than re-auth for long pipelines

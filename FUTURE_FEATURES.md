# VibeScribe Future Features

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

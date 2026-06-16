import config from '../../config.json';

export interface Chapter {
  startSeconds: number;
  title: string;
}

/**
 * Sends a condensed timestamped transcript to an OpenRouter LLM and asks it
 * to identify chapter breaks spanning the ENTIRE video. Returns an array of
 * chapters with start times (in seconds) and descriptive titles.
 */
export async function generateChapters(
  timestampedTranscript: string,
  apiKey: string,
  durationSeconds: number
): Promise<Chapter[]> {
  const { model, maxChapters } = config.openrouter;

  const durationMin = Math.ceil(durationSeconds / 60);
  const endTimestamp = formatTs(durationSeconds);

  const systemPrompt = [
    `You are an expert at analyzing meeting and video transcripts to identify major topic changes and create chapter markers.`,
    ``,
    `The full video is approximately ${durationMin} minutes long (ending around ${endTimestamp}).`,
    `Your chapters MUST span the ENTIRE video from beginning to end — not just the first few minutes.`,
    ``,
    `Given a timestamped transcript, identify up to ${maxChapters} chapter breaks.`,
    `Each chapter should mark a meaningful shift in topic, agenda item, demonstration, or speaker focus.`,
    ``,
    `Return ONLY a JSON array, no markdown fences, no explanation.`,
    `Format: [{"start_seconds": 0, "title": "Introduction and Welcome"}, ...]`,
    ``,
    `Rules:`,
    `- Titles should be descriptive and specific: 4-10 words that capture the actual topic discussed`,
    `- Bad title: "Discussion" — Good title: "Quarterly Revenue Analysis and Forecast"`,
    `- Bad title: "Demo" — Good title: "Live Demo of AI-Powered Search Feature"`,
    `- Timestamps must be actual times from the transcript`,
    `- The first chapter MUST start at or near 0 seconds`,
    `- The last chapter should be near or past the midpoint of the video`,
    `- Distribute chapters roughly evenly across the full video duration`,
    `- Do not exceed ${maxChapters} chapters`,
  ].join('\n');

  const MAX_RETRIES = 3;
  const RETRY_DELAY_MS = 5000;
  let lastError = '';

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: timestampedTranscript },
        ],
        temperature: 0.3,
      }),
    });

    if (response.ok) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const result: any = await response.json();
      const content: string = result.choices?.[0]?.message?.content ?? '';
      return parseChaptersResponse(content);
    }

    const body = await response.text();
    lastError = `OpenRouter API error ${response.status}: ${body}`;

    if (response.status === 429 && attempt < MAX_RETRIES) {
      console.warn(`VibeScribe: OpenRouter rate-limited (attempt ${attempt}/${MAX_RETRIES}), retrying in ${RETRY_DELAY_MS / 1000}s...`);
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS * attempt));
      continue;
    }

    throw new Error(lastError);
  }

  throw new Error(lastError);
}

/**
 * Parses the LLM response, extracting the JSON array of chapters.
 * Handles responses that may include markdown fences or extra text.
 */
function parseChaptersResponse(content: string): Chapter[] {
  const jsonMatch = content.match(/\[[\s\S]*\]/);
  if (!jsonMatch) {
    throw new Error(`Could not parse chapters from LLM response: ${content.substring(0, 200)}`);
  }

  // LLMs occasionally emit an em/en dash instead of a number — replace with 0 before parsing
  const cleaned = jsonMatch[0].replace(/:\s*[—–]/g, ': 0');
  const parsed = JSON.parse(cleaned);

  if (!Array.isArray(parsed)) {
    throw new Error('LLM response was not an array');
  }

  return parsed
    .filter((c: { start_seconds?: number; title?: string }) =>
      typeof c.start_seconds === 'number' && typeof c.title === 'string'
    )
    .map((c: { start_seconds: number; title: string }) => ({
      startSeconds: c.start_seconds,
      title: c.title,
    }))
    .sort((a: Chapter, b: Chapter) => a.startSeconds - b.startSeconds);
}

/**
 * Returns the total audio duration in seconds from the Deepgram result.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getAudioDuration(deepgramResult: any): number {
  return deepgramResult?.metadata?.duration ?? 0;
}

/**
 * Builds a condensed timestamped transcript string from Deepgram paragraphs.
 * For long videos, it samples paragraphs evenly across the full duration so the
 * LLM can see content from the entire video, not just the beginning.
 *
 * Target: ~150 lines max to stay within free-tier context windows.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function buildTimestampedTranscript(deepgramResult: any): string {
  const paragraphs: TranscriptParagraph[] =
    deepgramResult?.results?.channels?.[0]?.alternatives?.[0]?.paragraphs?.paragraphs ?? [];

  if (paragraphs.length === 0) return '';

  const MAX_LINES = 150;
  const selected = paragraphs.length <= MAX_LINES
    ? paragraphs
    : sampleEvenly(paragraphs, MAX_LINES);

  return selected
    .map((para) => {
      const ts = formatTs(para.start);
      const speaker = `Speaker ${para.speaker + 1}`;
      const text = para.sentences.map((s: { text: string }) => s.text).join(' ');
      return `[${ts}] ${speaker}: ${text}`;
    })
    .join('\n');
}

interface TranscriptParagraph {
  speaker: number;
  start: number;
  sentences: { text: string }[];
}

/**
 * Selects `count` paragraphs evenly distributed across the array,
 * always including the first and last entries.
 */
function sampleEvenly<T>(items: T[], count: number): T[] {
  if (items.length <= count) return items;
  const result: T[] = [items[0]];
  const step = (items.length - 1) / (count - 1);
  for (let i = 1; i < count - 1; i++) {
    result.push(items[Math.round(i * step)]);
  }
  result.push(items[items.length - 1]);
  return result;
}

function formatTs(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

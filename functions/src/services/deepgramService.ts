import { createClient } from '@deepgram/sdk';
import config from '../../config.json';

const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 8000;

/**
 * Sends a publicly-accessible URL to Deepgram for pre-recorded transcription.
 * Deepgram fetches the file server-to-server — no local download required.
 * Retries up to 3 times on transient errors (HTML responses, network blips).
 */
export async function transcribeUrl(
  fileUrl: string,
  apiKey: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> {
  const deepgram = createClient(apiKey);

  let lastError = '';

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const { result, error } = await deepgram.listen.prerecorded.transcribeUrl(
      { url: fileUrl },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      config.deepgram as any
    );

    if (result) return result;

    const message = error?.message ?? JSON.stringify(error);
    lastError = `Deepgram transcription failed: ${message}`;

    // Transient error — Deepgram returned HTML or a non-JSON response
    const isTransient = message.includes('<html') || message.includes('Unexpected token');

    if (isTransient && attempt < MAX_RETRIES) {
      console.warn(`VibeScribe: Deepgram transient error (attempt ${attempt}/${MAX_RETRIES}), retrying in ${RETRY_DELAY_MS / 1000}s... [${message.substring(0, 80)}]`);
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS * attempt));
      continue;
    }

    throw new Error(lastError);
  }

  throw new Error(lastError);
}

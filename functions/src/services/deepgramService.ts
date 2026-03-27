import { createClient } from '@deepgram/sdk';
import config from '../../config.json';

/**
 * Sends a publicly-accessible URL to Deepgram for pre-recorded transcription.
 * Deepgram fetches the file server-to-server — no local download required.
 */
export async function transcribeUrl(
  fileUrl: string,
  apiKey: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> {
  const deepgram = createClient(apiKey);

  const { result, error } = await deepgram.listen.prerecorded.transcribeUrl(
    { url: fileUrl },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    config.deepgram as any
  );

  if (error) {
    throw new Error(`Deepgram transcription failed: ${error.message ?? JSON.stringify(error)}`);
  }

  if (!result) {
    throw new Error('Deepgram returned an empty result with no error — check API key and account tier');
  }

  return result;
}

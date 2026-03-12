import { createClient } from '@deepgram/sdk';
import { Readable } from 'stream';
import config from '../../config.json';

/**
 * Streams audio from a Node.js Readable (Box download) directly to the Deepgram
 * pre-recorded transcription API. The raw audio is never written to local disk.
 *
 * Returns the full Deepgram result object for downstream Markdown formatting.
 */
export async function transcribeStream(
  audioStream: Readable,
  apiKey: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<any> {
  const deepgram = createClient(apiKey);

  const { result, error } = await deepgram.listen.prerecorded.transcribeFile(
    audioStream,
    // Cast to any to accommodate mip_opt_out and summarize string value, which may
    // not be reflected in the SDK's TypeScript types depending on version.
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

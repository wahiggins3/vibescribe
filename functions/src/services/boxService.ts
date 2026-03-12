// box-node-sdk uses `export =` syntax; import with require-style assignment
import BoxSDK = require('box-node-sdk');
import BoxClient = require('box-node-sdk/lib/box-client');
import { Readable } from 'stream';

/**
 * Creates an authenticated Box client using JWT service account credentials.
 * The jwtConfigBase64 value is the full Box JWT config JSON, base64-encoded,
 * stored as a Firebase secret.
 */
export function createBoxClient(jwtConfigBase64: string): BoxClient {
  const jwtConfig = JSON.parse(
    Buffer.from(jwtConfigBase64, 'base64').toString('utf8')
  );
  const sdk = BoxSDK.getPreconfiguredInstance(jwtConfig);
  return sdk.getAppAuthClient('enterprise');
}

/**
 * Validates the HMAC-SHA256 signature on an incoming Box webhook request.
 * Box sends signatures in the `box-signature-primary` and `box-signature-secondary` headers.
 */
export function validateWebhookSignature(
  rawBody: Buffer,
  headers: Record<string, string>,
  primaryKey: string
): boolean {
  try {
    return BoxSDK.validateWebhookMessage(rawBody, headers, primaryKey);
  } catch {
    return false;
  }
}

/**
 * Returns a readable stream for downloading a Box file by its ID.
 * The stream is piped directly to Deepgram — the raw file is never written to disk.
 */
export async function downloadFileStream(
  client: BoxClient,
  fileId: string
): Promise<Readable> {
  return new Promise((resolve, reject) => {
    client.files.getReadStream(fileId, undefined, (err: Error | null, stream: Readable) => {
      if (err) {
        reject(new Error(`Box download failed for file ${fileId}: ${err.message}`));
      } else {
        resolve(stream);
      }
    });
  });
}

/**
 * Uploads a UTF-8 text file (Markdown or JSON) to the specified Box folder.
 */
export async function uploadTextFile(
  client: BoxClient,
  parentFolderId: string,
  fileName: string,
  content: string
): Promise<void> {
  const buffer = Buffer.from(content, 'utf8');
  await client.files.uploadFile(parentFolderId, fileName, buffer);
}

/**
 * Moves a file to a different Box folder by updating its parent.
 * Used to relocate videos after processing (success or failure).
 */
export async function moveFile(
  client: BoxClient,
  fileId: string,
  destinationFolderId: string
): Promise<void> {
  await client.files.move(fileId, destinationFolderId);
}

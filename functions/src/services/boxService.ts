// box-node-sdk uses `export =` syntax; import with require-style assignment
import BoxSDK = require('box-node-sdk');
import BoxClient = require('box-node-sdk/lib/box-client');
import crypto from 'crypto';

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
 * Validates the Box webhook HMAC-SHA256 signature directly using Node's crypto module.
 * Box computes: HMAC-SHA256(primaryKey, rawBody + deliveryTimestamp), base64-encoded.
 */
export function validateWebhookSignature(
  rawBody: Buffer,
  headers: Record<string, string>,
  primaryKey: string
): boolean {
  const sigVersion = headers['box-signature-version'];
  const sigAlgo = headers['box-signature-algorithm'];
  const timestamp = headers['box-delivery-timestamp'];
  const receivedSig = headers['box-signature-primary'];

  if (!sigVersion || !sigAlgo || !timestamp || !receivedSig || !primaryKey) {
    return false;
  }

  if (sigVersion !== '1' || sigAlgo !== 'HmacSHA256') {
    return false;
  }

  try {
    const bodyStr = rawBody.toString('utf8');
    const hmac = crypto.createHmac('sha256', primaryKey);
    hmac.update(bodyStr);
    hmac.update(timestamp);
    const computed = hmac.digest('base64');
    return computed === receivedSig;
  } catch {
    return false;
  }
}

/**
 * Returns a pre-signed download URL for a Box file.
 * The URL is valid for ~15 minutes and requires no auth headers to fetch.
 */
export async function getDownloadUrl(
  client: BoxClient,
  fileId: string
): Promise<string> {
  return client.files.getDownloadURL(fileId);
}

/**
 * Creates a subfolder inside the given parent folder. Returns the new folder's ID.
 */
export async function createFolder(
  client: BoxClient,
  parentFolderId: string,
  folderName: string
): Promise<string> {
  const folder = await client.folders.create(parentFolderId, folderName);
  return folder.id;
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

/**
 * Returns the file size in bytes for the given Box file.
 */
export async function getFileSize(
  client: BoxClient,
  fileId: string
): Promise<number> {
  const file = await client.files.get(fileId, { fields: 'size' });
  return file.size;
}

/**
 * Adds a comment to a Box file.
 */
export async function addComment(
  client: BoxClient,
  fileId: string,
  message: string
): Promise<void> {
  await client.comments.create(fileId, message);
}

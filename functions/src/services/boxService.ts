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
 * Returns the uploaded file's ID.
 */
export async function uploadTextFile(
  client: BoxClient,
  parentFolderId: string,
  fileName: string,
  content: string
): Promise<string> {
  const buffer = Buffer.from(content, 'utf8');
  const result = await client.files.uploadFile(parentFolderId, fileName, buffer);
  return result.entries[0].id;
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
 * Creates a company-scoped shared link on a Box file.
 * Returns the shared link URL. Access is restricted to authenticated
 * users within the enterprise (not public).
 */
export async function createSharedLink(
  client: BoxClient,
  fileId: string
): Promise<string> {
  const file = await client.files.update(fileId, {
    shared_link: {
      access: 'company',
      permissions: { can_download: true, can_view: true },
    },
  });
  return file.shared_link.url;
}

/**
 * Returns the file_version ID for the current version of a Box file.
 * Required for creating clickable timestamp comments on video files.
 */
export async function getFileVersionId(
  client: BoxClient,
  fileId: string
): Promise<string> {
  const file = await client.files.get(fileId, { fields: 'id,file_version' });
  if (!file?.file_version?.id) {
    throw new Error(
      `Box returned no file_version for file ${fileId} — API returned: ${JSON.stringify(file)}`
    );
  }
  return file.file_version.id;
}

/**
 * Adds a comment to a Box file. Returns the comment ID.
 */
export async function addComment(
  client: BoxClient,
  fileId: string,
  message: string
): Promise<string> {
  const comment = await client.comments.create(fileId, message);
  return comment.id;
}

/**
 * Deletes a Box comment by ID.
 */
export async function deleteComment(
  client: BoxClient,
  commentId: string
): Promise<void> {
  await client.comments.delete(commentId);
}

/**
 * Creates a Box SDK client from a user OAuth access token.
 * Use this for Web App Integration flows where the user has authenticated via OAuth.
 */
export function createUserBoxClient(
  accessToken: string,
  clientId: string,
  clientSecret: string
): BoxClient {
  const sdk = new BoxSDK({ clientID: clientId, clientSecret: clientSecret });
  return sdk.getBasicClient(accessToken);
}

/**
 * Copies a Box file to a different folder. Returns the new file's ID.
 */
export async function copyFile(
  client: BoxClient,
  fileId: string,
  destinationFolderId: string
): Promise<string> {
  const copy = await client.files.copy(fileId, destinationFolderId);
  return copy.id;
}

/**
 * Returns the parent folder ID of a Box file.
 */
export async function getFileParentFolderId(
  client: BoxClient,
  fileId: string
): Promise<string> {
  const file = await client.files.get(fileId, { fields: 'id,parent,name' });
  if (!file?.parent?.id) {
    throw new Error(
      `Box returned no parent for file ${fileId} — check OAuth app scopes include root_readwrite or item_readwrite. ` +
      `API returned: ${JSON.stringify(file)}`
    );
  }
  return file.parent.id;
}

/**
 * Posts a clickable timestamp comment on a Box video file.
 * The #[timestamp:ms,versionId:ver] prefix makes the timestamp
 * a clickable link in the Box video player.
 */
export async function addTimestampComment(
  client: BoxClient,
  fileId: string,
  versionId: string,
  timestampMs: number,
  text: string
): Promise<void> {
  const message = `#[timestamp:${timestampMs},versionId:${versionId}] ${text}`;
  await client.comments.create(fileId, message);
}

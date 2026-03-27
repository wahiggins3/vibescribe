import path from 'path';
import { Request } from 'firebase-functions/v2/https';
import { Response } from 'express';
import { Secrets, BoxWebhookPayload, ErrorReport, ProcessingStage } from '../types';
import {
  createBoxClient,
  validateWebhookSignature,
  getDownloadUrl,
  uploadTextFile,
  moveFile,
} from '../services/boxService';
import { transcribeUrl } from '../services/deepgramService';
import { formatMarkdown } from '../utils/markdownFormatter';
import config from '../../config.json';

export async function handleWebhook(
  req: Request,
  res: Response,
  secrets: Secrets
): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).send('Method Not Allowed');
    return;
  }

  // TEMPORARY: Signature validation bypassed for pipeline testing.
  // Re-enable before going to production.
  // const isValid = validateWebhookSignature(
  //   req.rawBody,
  //   req.headers as Record<string, string>,
  //   secrets.boxWebhookSignatureKey
  // );
  // if (!isValid) {
  //   console.warn('VibeScribe: Invalid webhook signature — request rejected');
  //   res.status(401).send('Unauthorized');
  //   return;
  // }
  console.warn('VibeScribe: Signature validation bypassed — pipeline test mode');

  const payload = req.body as BoxWebhookPayload;

  if (payload.trigger !== 'FILE.UPLOADED' || payload.source?.type !== 'file') {
    res.status(200).send('OK');
    return;
  }

  const { id: fileId, name: fileName, parent: { id: sourceFolderId } } = payload.source;

  // Guard: only process files currently in the input folder
  if (sourceFolderId !== config.box.inputFolderId) {
    console.log(`VibeScribe: Ignoring file not in input folder — "${fileName}" (folder: ${sourceFolderId})`);
    res.status(200).send('OK');
    return;
  }

  const ext = path.extname(fileName).toLowerCase();
  if (!config.box.allowedVideoExtensions.includes(ext)) {
    console.log(`VibeScribe: Skipping non-video file — ${fileName}`);
    res.status(200).send('OK');
    return;
  }

  // Respond immediately so Box doesn't retry
  res.status(200).send('OK');

  const baseName = path.basename(fileName, ext);
  let stage: ProcessingStage = 'box_auth';

  try {
    console.log(`VibeScribe: Starting pipeline for "${fileName}" (id: ${fileId})`);

    const boxClient = createBoxClient(secrets.boxJwtConfig);

    // ── MOVE-FIRST DEDUP ──────────────────────────────────────────────
    // Move file to /processing immediately. If another webhook instance
    // already moved it, the API call will fail and we bail out.
    stage = 'box_move_to_processing';
    try {
      await moveFile(boxClient, fileId, config.box.processingFolderId);
      console.log(`VibeScribe: Moved "${fileName}" to /processing folder`);
    } catch (moveErr: unknown) {
      // File already moved by another webhook instance — nothing to do
      console.log(`VibeScribe: File "${fileName}" already moved — skipping duplicate (${toErrorMessage(moveErr)})`);
      return;
    }

    // ── GET DOWNLOAD URL ──────────────────────────────────────────────
    console.log(`VibeScribe: Getting Box download URL for "${fileName}"...`);
    const downloadUrl = await getDownloadUrl(boxClient, fileId);
    console.log(`VibeScribe: Download URL obtained — sending to Deepgram`);

    // ── TRANSCRIBE VIA URL ────────────────────────────────────────────
    stage = 'deepgram_transcription';
    console.log(`VibeScribe: Deepgram transcribing "${fileName}" (server-to-server)...`);
    const deepgramResult = await transcribeUrl(downloadUrl, secrets.deepgramApiKey);
    console.log(`VibeScribe: Deepgram transcription complete for "${fileName}"`);

    // ── FORMAT MARKDOWN ───────────────────────────────────────────────
    stage = 'markdown_generation';
    const markdownContent = formatMarkdown(fileName, deepgramResult);
    const markdownFileName = `${baseName}_VibeScribe.md`;

    // ── UPLOAD + MOVE TO PROCESSED ────────────────────────────────────
    stage = 'box_upload';
    console.log(`VibeScribe: Uploading "${markdownFileName}" to /processed`);
    await uploadTextFile(boxClient, config.box.processedFolderId, markdownFileName, markdownContent);

    console.log(`VibeScribe: Moving "${fileName}" from /processing to /processed`);
    await moveFile(boxClient, fileId, config.box.processedFolderId);

    console.log(`VibeScribe: Pipeline complete for "${fileName}"`);
  } catch (err: unknown) {
    const errorMessage = toErrorMessage(err);
    console.error(`VibeScribe: Pipeline failed at stage [${stage}] for "${fileName}": ${errorMessage}`);

    await handleProcessingError({
      fileId,
      fileName,
      stage,
      errorMessage,
      jwtConfig: secrets.boxJwtConfig,
    });
  }
}

async function handleProcessingError(params: {
  fileId: string;
  fileName: string;
  stage: ProcessingStage;
  errorMessage: string;
  jwtConfig: string;
}): Promise<void> {
  const { fileId, fileName, stage, errorMessage, jwtConfig } = params;
  const ext = path.extname(fileName);
  const baseName = path.basename(fileName, ext);

  try {
    const boxClient = createBoxClient(jwtConfig);

    const errorReport: ErrorReport = {
      source_file: fileName,
      source_file_id: fileId,
      error_timestamp: new Date().toISOString(),
      stage,
      error_message: errorMessage,
      box_folder_id: config.box.processingFolderId,
    };

    const errorFileName = `${baseName}_VibeScribe_ERROR.json`;

    await uploadTextFile(boxClient, config.box.errorFolderId, errorFileName, JSON.stringify(errorReport, null, 2));
    await moveFile(boxClient, fileId, config.box.errorFolderId);

    console.log(`VibeScribe: Moved "${fileName}" to /errors with report "${errorFileName}"`);
  } catch (uploadErr: unknown) {
    console.error('VibeScribe: CRITICAL — failed to write error report or move file:', toErrorMessage(uploadErr));
    console.error('VibeScribe: Original error was:', errorMessage, 'at stage:', stage);
  }
}

function toErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

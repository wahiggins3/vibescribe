import path from 'path';
import { Request } from 'firebase-functions/v2/https';
import { Response } from 'express';
import { Secrets, BoxWebhookPayload, ErrorReport, ProcessingStage } from '../types';
import {
  createBoxClient,
  validateWebhookSignature,
  downloadFileStream,
  uploadTextFile,
  moveFile,
} from '../services/boxService';
import { transcribeStream } from '../services/deepgramService';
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

  // Validate Box webhook HMAC signature before processing anything
  const isValid = validateWebhookSignature(
    req.rawBody,
    req.headers as Record<string, string>,
    secrets.boxWebhookSignatureKey
  );

  if (!isValid) {
    console.warn('VibeScribe: Invalid webhook signature — request rejected');
    res.status(401).send('Unauthorized');
    return;
  }

  const payload = req.body as BoxWebhookPayload;

  // Only act on file upload events
  if (payload.trigger !== 'FILE.UPLOADED' || payload.source?.type !== 'file') {
    res.status(200).send('OK');
    return;
  }

  const { id: fileId, name: fileName, parent: { id: sourceFolderId } } = payload.source;

  // Guard: skip files with non-video extensions (also prevents reprocessing output files)
  const ext = path.extname(fileName).toLowerCase();
  if (!config.box.allowedVideoExtensions.includes(ext)) {
    console.log(`VibeScribe: Skipping non-video file — ${fileName}`);
    res.status(200).send('OK');
    return;
  }

  // Respond 200 immediately so Box marks the webhook as delivered and does not retry.
  // All processing continues asynchronously below.
  res.status(200).send('OK');

  const baseName = path.basename(fileName, ext);
  let stage: ProcessingStage = 'box_auth';

  try {
    console.log(`VibeScribe: Starting pipeline for "${fileName}" (id: ${fileId})`);

    const boxClient = createBoxClient(secrets.boxJwtConfig);

    stage = 'box_download';
    console.log(`VibeScribe: Opening Box download stream for "${fileName}"`);
    const audioStream = await downloadFileStream(boxClient, fileId);

    stage = 'deepgram_processing';
    console.log(`VibeScribe: Streaming "${fileName}" to Deepgram`);
    const deepgramResult = await transcribeStream(audioStream, secrets.deepgramApiKey);

    stage = 'markdown_generation';
    console.log(`VibeScribe: Formatting Markdown for "${fileName}"`);
    const markdownContent = formatMarkdown(fileName, deepgramResult);
    const markdownFileName = `${baseName}_VibeScribe.md`;

    stage = 'box_upload';
    console.log(`VibeScribe: Uploading "${markdownFileName}" to processed folder`);
    await uploadTextFile(
      boxClient,
      config.box.processedFolderId,
      markdownFileName,
      markdownContent
    );

    console.log(`VibeScribe: Moving "${fileName}" to processed folder`);
    await moveFile(boxClient, fileId, config.box.processedFolderId);

    console.log(`VibeScribe: Pipeline complete for "${fileName}"`);
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    console.error(`VibeScribe: Pipeline failed at stage [${stage}] for "${fileName}": ${errorMessage}`);

    await handleProcessingError({
      fileId,
      fileName,
      sourceFolderId,
      stage,
      errorMessage,
      jwtConfig: secrets.boxJwtConfig,
    });
  }
}

async function handleProcessingError(params: {
  fileId: string;
  fileName: string;
  sourceFolderId: string;
  stage: ProcessingStage;
  errorMessage: string;
  jwtConfig: string;
}): Promise<void> {
  const { fileId, fileName, sourceFolderId, stage, errorMessage, jwtConfig } = params;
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
      box_folder_id: sourceFolderId,
    };

    const errorFileName = `${baseName}_VibeScribe_ERROR.json`;

    await uploadTextFile(
      boxClient,
      config.box.errorFolderId,
      errorFileName,
      JSON.stringify(errorReport, null, 2)
    );

    await moveFile(boxClient, fileId, config.box.errorFolderId);

    console.log(`VibeScribe: Moved "${fileName}" to errors folder with error report "${errorFileName}"`);
  } catch (uploadErr) {
    // Last-resort logging — if we can't even write the error report, log everything we know
    console.error('VibeScribe: CRITICAL — failed to write error report or move file:', uploadErr);
    console.error('VibeScribe: Original error was:', errorMessage, 'at stage:', stage);
  }
}

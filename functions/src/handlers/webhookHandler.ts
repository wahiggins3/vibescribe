import path from 'path';
import { Request } from 'firebase-functions/v2/https';
import { Response } from 'express';
import { Secrets, ErrorReport, ProcessingStage } from '../types';
import {
  createBoxClient,
  validateWebhookSignature,
  createFolder,
  uploadTextFile,
  moveFile,
} from '../services/boxService';
import { runTranscriptionPipeline } from '../pipeline/transcriptionPipeline';
import { BoxWebhookPayload } from '../types';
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

  if (payload.trigger !== 'FILE.UPLOADED' || payload.source?.type !== 'file') {
    res.status(200).send('OK');
    return;
  }

  const { id: fileId, name: fileName, parent: { id: sourceFolderId } } = payload.source;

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
    stage = 'box_move_to_processing';
    try {
      await moveFile(boxClient, fileId, config.box.processingFolderId);
      console.log(`VibeScribe: Moved "${fileName}" to /processing`);
    } catch (moveErr: unknown) {
      console.log(`VibeScribe: File "${fileName}" already moved — skipping duplicate (${toErrorMessage(moveErr)})`);
      return;
    }

    // ── CREATE OUTPUT SUBFOLDER ───────────────────────────────────────
    stage = 'box_upload';
    console.log(`VibeScribe: Creating subfolder "${baseName}" in /processed`);
    const subFolderId = await createFolder(boxClient, config.box.processedFolderId, baseName);

    // ── CORE PIPELINE ─────────────────────────────────────────────────
    await runTranscriptionPipeline({
      client: boxClient,
      fileId,
      fileName,
      outputFolderId: subFolderId,
      videoAction: 'move',
      videoDestFolderId: subFolderId,
      chaptersEnabled: true,
      deepgramApiKey: secrets.deepgramApiKey,
      openrouterApiKey: secrets.openrouterApiKey,
    });

    console.log(`VibeScribe: Pipeline complete for "${fileName}"`);
  } catch (err: unknown) {
    const errorMessage = toErrorMessage(err);
    console.error(`VibeScribe: Pipeline failed at stage [${stage}] for "${fileName}": ${errorMessage}`);
    await handleProcessingError({ fileId, fileName, stage, errorMessage, jwtConfig: secrets.boxJwtConfig });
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
    console.error('VibeScribe: Original error was:', params.errorMessage, 'at stage:', params.stage);
  }
}

export function toErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

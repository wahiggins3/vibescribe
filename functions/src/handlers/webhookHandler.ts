import path from 'path';
import { Request } from 'firebase-functions/v2/https';
import { Response } from 'express';
import { Secrets, BoxWebhookPayload, ErrorReport, ProcessingStage } from '../types';
import {
  createBoxClient,
  validateWebhookSignature,
  getDownloadUrl,
  getFileSize,
  createFolder,
  uploadTextFile,
  moveFile,
  createSharedLink,
  addComment,
} from '../services/boxService';
import { transcribeUrl } from '../services/deepgramService';
import { formatMarkdown } from '../utils/markdownFormatter';
import { formatStatsComment, PipelineStats } from '../utils/statsFormatter';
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
    const pipelineStartMs = Date.now();
    console.log(`VibeScribe: Starting pipeline for "${fileName}" (id: ${fileId})`);

    const boxClient = createBoxClient(secrets.boxJwtConfig);

    // ── MOVE-FIRST DEDUP ──────────────────────────────────────────────
    stage = 'box_move_to_processing';
    try {
      await moveFile(boxClient, fileId, config.box.processingFolderId);
      console.log(`VibeScribe: Moved "${fileName}" to /processing folder`);
    } catch (moveErr: unknown) {
      console.log(`VibeScribe: File "${fileName}" already moved — skipping duplicate (${toErrorMessage(moveErr)})`);
      return;
    }

    // ── GET FILE SIZE + DOWNLOAD URL ──────────────────────────────────
    const fileSizeBytes = await getFileSize(boxClient, fileId);
    console.log(`VibeScribe: Getting Box download URL for "${fileName}" (${(fileSizeBytes / 1024 / 1024).toFixed(1)} MB)...`);
    const downloadUrl = await getDownloadUrl(boxClient, fileId);
    console.log(`VibeScribe: Download URL obtained — sending to Deepgram`);

    // ── TRANSCRIBE VIA URL ────────────────────────────────────────────
    stage = 'deepgram_transcription';
    const deepgramStartMs = Date.now();
    console.log(`VibeScribe: Deepgram transcribing "${fileName}" (server-to-server)...`);
    const deepgramResult = await transcribeUrl(downloadUrl, secrets.deepgramApiKey);
    const deepgramEndMs = Date.now();
    console.log(`VibeScribe: Deepgram transcription complete for "${fileName}"`);

    // ── FORMAT MARKDOWN ───────────────────────────────────────────────
    stage = 'markdown_generation';
    const markdownContent = formatMarkdown(fileName, deepgramResult);
    const markdownFileName = `${baseName}_VibeScribe.md`;

    // ── CREATE SUBFOLDER + UPLOAD + MOVE TO PROCESSED ─────────────────
    stage = 'box_upload';
    console.log(`VibeScribe: Creating subfolder "${baseName}" in /processed`);
    const subFolderId = await createFolder(boxClient, config.box.processedFolderId, baseName);

    console.log(`VibeScribe: Uploading "${markdownFileName}" to /processed/${baseName}`);
    const transcriptFileId = await uploadTextFile(boxClient, subFolderId, markdownFileName, markdownContent);

    console.log(`VibeScribe: Moving "${fileName}" to /processed/${baseName}`);
    await moveFile(boxClient, fileId, subFolderId);

    // ── SHARED LINKS + STATS COMMENTS ON BOTH FILES ───────────────────
    const pipelineEndMs = Date.now();
    const stats: PipelineStats = {
      fileSizeBytes,
      pipelineStartMs,
      deepgramStartMs,
      deepgramEndMs,
      pipelineEndMs,
    };
    try {
      const [transcriptLink, videoLink] = await Promise.all([
        createSharedLink(boxClient, transcriptFileId),
        createSharedLink(boxClient, fileId),
      ]);

      const videoComment = formatStatsComment(deepgramResult, stats, {
        label: 'Transcript',
        url: transcriptLink,
      });
      const transcriptComment = formatStatsComment(deepgramResult, stats, {
        label: 'Source Video',
        url: videoLink,
      });

      await Promise.all([
        addComment(boxClient, fileId, videoComment),
        addComment(boxClient, transcriptFileId, transcriptComment),
      ]);

      console.log(`VibeScribe: Stats comments posted on video and transcript`);
    } catch (commentErr: unknown) {
      console.warn(`VibeScribe: Failed to post stats comments (non-fatal): ${toErrorMessage(commentErr)}`);
    }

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

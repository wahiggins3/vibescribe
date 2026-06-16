import path from 'path';
import {
  getDownloadUrl,
  getFileSize,
  uploadTextFile,
  moveFile,
  copyFile,
  createSharedLink,
  addComment,
  deleteComment,
  getFileVersionId,
  addTimestampComment,
} from '../services/boxService';
import { transcribeUrl } from '../services/deepgramService';
import { generateChapters, buildTimestampedTranscript, getAudioDuration } from '../services/chapterService';
import { formatMarkdown } from '../utils/markdownFormatter';
import { formatStatsComment, PipelineStats } from '../utils/statsFormatter';
import { VideoAction } from '../types';

export interface PipelineInput {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any;
  fileId: string;
  fileName: string;
  outputFolderId: string;
  videoAction: VideoAction;
  videoDestFolderId?: string;
  chaptersEnabled: boolean;
  deepgramApiKey: string;
  openrouterApiKey: string;
  progressCommentId?: string;
}

export async function runTranscriptionPipeline(input: PipelineInput): Promise<void> {
  const {
    client,
    fileId,
    fileName,
    outputFolderId,
    videoAction,
    videoDestFolderId,
    chaptersEnabled,
    deepgramApiKey,
    openrouterApiKey,
    progressCommentId,
  } = input;

  const ext = path.extname(fileName).toLowerCase();
  const baseName = path.basename(fileName, ext);
  const markdownFileName = `${baseName}_VibeScribe.md`;

  try {
    const pipelineStartMs = Date.now();
    console.log(`VibeScribe pipeline: Starting for "${fileName}" (id: ${fileId})`);

    const fileSizeBytes = await getFileSize(client, fileId);
    console.log(`VibeScribe pipeline: Getting download URL (${(fileSizeBytes / 1024 / 1024).toFixed(1)} MB)`);
    const downloadUrl = await getDownloadUrl(client, fileId);

    const deepgramStartMs = Date.now();
    console.log(`VibeScribe pipeline: Sending to Deepgram...`);
    const deepgramResult = await transcribeUrl(downloadUrl, deepgramApiKey);
    const deepgramEndMs = Date.now();
    console.log(`VibeScribe pipeline: Deepgram complete for "${fileName}"`);

    const markdownContent = formatMarkdown(fileName, deepgramResult);

    console.log(`VibeScribe pipeline: Uploading transcript to folder ${outputFolderId}`);
    const transcriptFileId = await uploadTextFile(client, outputFolderId, markdownFileName, markdownContent);

    if (videoAction === 'move' && videoDestFolderId) {
      await moveFile(client, fileId, videoDestFolderId);
      console.log(`VibeScribe pipeline: Moved video to folder ${videoDestFolderId}`);
    } else if (videoAction === 'copy' && videoDestFolderId) {
      await copyFile(client, fileId, videoDestFolderId);
      console.log(`VibeScribe pipeline: Copied video to folder ${videoDestFolderId}`);
    }

    // Remove progress comment before posting final stats
    if (progressCommentId) {
      try { await deleteComment(client, progressCommentId); } catch { /* non-fatal */ }
    }

    const pipelineEndMs = Date.now();
    const stats: PipelineStats = { fileSizeBytes, pipelineStartMs, deepgramStartMs, deepgramEndMs, pipelineEndMs };

    try {
      const [transcriptLink, videoLink] = await Promise.all([
        createSharedLink(client, transcriptFileId),
        createSharedLink(client, fileId),
      ]);
      const videoComment = formatStatsComment(deepgramResult, stats, { label: 'Transcript', url: transcriptLink });
      const transcriptComment = formatStatsComment(deepgramResult, stats, { label: 'Source Video', url: videoLink });
      await Promise.all([
        addComment(client, fileId, videoComment),
        addComment(client, transcriptFileId, transcriptComment),
      ]);
      console.log(`VibeScribe pipeline: Stats comments posted`);
    } catch (commentErr) {
      console.warn(`VibeScribe pipeline: Stats comments failed (non-fatal): ${toErrorMessage(commentErr)}`);
    }

    if (chaptersEnabled) {
      try {
        const timestampedTranscript = buildTimestampedTranscript(deepgramResult);
        const audioDuration = getAudioDuration(deepgramResult);
        if (timestampedTranscript) {
          console.log(`VibeScribe pipeline: Generating chapters (${Math.ceil(audioDuration / 60)} min)...`);
          const chapters = await generateChapters(timestampedTranscript, openrouterApiKey, audioDuration);
          const versionId = await getFileVersionId(client, fileId);
          for (const chapter of chapters) {
            await addTimestampComment(client, fileId, versionId, Math.round(chapter.startSeconds * 1000), chapter.title);
          }
          console.log(`VibeScribe pipeline: Posted ${chapters.length} chapter markers`);
        }
      } catch (chapterErr) {
        console.warn(`VibeScribe pipeline: Chapters failed (non-fatal): ${toErrorMessage(chapterErr)}`);
      }
    }

    console.log(`VibeScribe pipeline: Complete for "${fileName}"`);
  } catch (err) {
    if (progressCommentId) {
      try { await deleteComment(client, progressCommentId); } catch { /* ignore */ }
    }
    throw err;
  }
}

function toErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

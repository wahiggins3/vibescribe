import { Request } from 'firebase-functions/v2/https';
import { Response } from 'express';
import { db } from '../services/firebaseService';
import {
  createBoxClient,
  createUserBoxClient,
  addComment,
  deleteComment,
  getFileParentFolderId,
} from '../services/boxService';
import { runTranscriptionPipeline } from '../pipeline/transcriptionPipeline';
import { VideoAction } from '../types';
import config from '../../config.json';

interface TriggerBody {
  session_id: string;
  output_folder_id: string | null;
  chapters_enabled: boolean;
  video_action: VideoAction;
}

interface AutomateTriggerBody {
  file_id: string;
  file_name?: string;
  output_folder_id?: string | null;
  chapters_enabled?: boolean;
}

// ── Session endpoint ───────────────────────────────────────────────────────

export async function handleSession(req: Request, res: Response): Promise<void> {
  setCorsHeaders(res, 'GET', req.headers.origin as string | undefined);
  if (req.method === 'OPTIONS') { res.status(204).send(''); return; }

  const sessionId = req.query.session as string | undefined;
  if (!sessionId) {
    res.status(400).json({ error: 'Missing session parameter' });
    return;
  }

  try {
    const doc = await db.collection('vibescribe_sessions').doc(sessionId).get();
    if (!doc.exists) { res.status(404).json({ error: 'Session not found' }); return; }
    const session = doc.data()!;
    if (Date.now() > session.expiresAtMs) { res.status(401).json({ error: 'Session expired' }); return; }
    res.status(200).json({
      access_token: session.accessToken,
      file_id: session.fileId,
      file_name: session.fileName,
      file_extension: session.fileExtension,
    });
  } catch (err) {
    console.error(`VibeScribe session: ${toErrorMessage(err)}`);
    res.status(500).json({ error: 'Internal server error' });
  }
}

// ── Trigger endpoint ──────────────────────────────────────────────────────

export async function handleTrigger(
  req: Request,
  res: Response,
  deepgramApiKey: string,
  openrouterApiKey: string,
  oauthClientId: string,
  oauthClientSecret: string,
  automateApiKey: string,
  boxJwtConfig: string
): Promise<void> {
  setCorsHeaders(res, 'POST', req.headers.origin as string | undefined);
  if (req.method === 'OPTIONS') { res.status(204).send(''); return; }
  if (req.method !== 'POST') { res.status(405).json({ error: 'Method not allowed' }); return; }

  // Box Automate HTTPS connector path — API key via header or request body
  // Firebase Hosting rewrites strip custom headers, so body is the reliable path.
  const authHeader = req.headers['authorization'] as string | undefined;
  const incomingApiKey =
    (req.headers['x-vibescribe-key'] as string | undefined) ??
    (authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : undefined) ??
    (req.body?.api_key as string | undefined);
  if (incomingApiKey) {
    await handleAutomateTrigger(req, res, incomingApiKey, automateApiKey, boxJwtConfig, deepgramApiKey, openrouterApiKey);
    return;
  }

  const body = req.body as TriggerBody;
  const { session_id, output_folder_id, chapters_enabled, video_action } = body;

  if (!session_id) { res.status(400).json({ error: 'Missing session_id' }); return; }

  // Validate session
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let session: Record<string, any>;
  try {
    const doc = await db.collection('vibescribe_sessions').doc(session_id).get();
    if (!doc.exists) { res.status(404).json({ error: 'Session not found' }); return; }
    session = doc.data()!;
    if (Date.now() > session.expiresAtMs) {
      res.status(401).json({ error: 'Session expired — please close and reopen VibeScribe' });
      return;
    }
  } catch (err) {
    console.error(`VibeScribe trigger: Session lookup failed — ${toErrorMessage(err)}`);
    res.status(500).json({ error: 'Failed to validate session' });
    return;
  }

  const { accessToken, fileId, fileName, redirectToBoxUrl } = session;
  const userClient = createUserBoxClient(accessToken, oauthClientId, oauthClientSecret);

  // Post "in progress" comment immediately so user sees status in Box
  let progressCommentId: string | undefined;
  try {
    progressCommentId = await addComment(userClient, fileId, '⏳ VibeScribe is processing this file...');
  } catch {
    console.warn('VibeScribe trigger: Could not post progress comment (non-fatal)');
  }

  // Respond 202 immediately so popup can show "processing started"
  res.status(202).json({ redirect_to_box_url: redirectToBoxUrl });

  // ── Async work continues after 202 ────────────────────────────────────────

  // Resolve output folder
  let resolvedOutputFolderId: string;
  try {
    resolvedOutputFolderId = output_folder_id ?? await getFileParentFolderId(userClient, fileId);
  } catch (err) {
    await reportError(userClient, fileId, progressCommentId, `Could not access the file: ${toErrorMessage(err)}`);
    return;
  }

  // Video destination only applies when copying or moving to a custom folder
  const videoDestFolderId =
    (video_action === 'copy' || video_action === 'move') && output_folder_id
      ? output_folder_id
      : undefined;

  try {
    await runTranscriptionPipeline({
      client: userClient,
      fileId,
      fileName,
      outputFolderId: resolvedOutputFolderId,
      videoAction: video_action ?? 'keep',
      videoDestFolderId,
      chaptersEnabled: chapters_enabled !== false,
      deepgramApiKey,
      openrouterApiKey,
      progressCommentId,
    });
  } catch (err) {
    // Pipeline deleted the progress comment and re-threw; post error comment
    console.error(`VibeScribe trigger: Pipeline failed for "${fileName}": ${toErrorMessage(err)}`);
    try {
      await addComment(userClient, fileId, `❌ VibeScribe processing failed: ${toErrorMessage(err)}`);
    } catch { /* can't post error comment */ }
  }
}

// ── Box Automate path ─────────────────────────────────────────────────────

async function handleAutomateTrigger(
  req: Request,
  res: Response,
  incomingApiKey: string,
  automateApiKey: string,
  boxJwtConfig: string,
  deepgramApiKey: string,
  openrouterApiKey: string
): Promise<void> {
  if (!automateApiKey || incomingApiKey !== automateApiKey) {
    res.status(401).json({ error: 'Invalid API key' });
    return;
  }

  const body = req.body as AutomateTriggerBody;
  // Box Automate wraps substituted variables in {{}} and sends booleans/nulls as strings
  const file_id = stripBraces(body.file_id);
  const file_name = stripBraces(body.file_name);
  const output_folder_id = body.output_folder_id === 'null' || body.output_folder_id == null
    ? null : stripBraces(String(body.output_folder_id));
  const chapters_enabled = body.chapters_enabled !== false && String(body.chapters_enabled) !== 'false';

  if (!file_id) {
    res.status(400).json({ error: 'Missing file_id' });
    return;
  }

  const jwtClient = createBoxClient(boxJwtConfig);

  // Respond immediately — Box Automate marks the step successful on 200
  res.status(200).json({ status: 'processing', file_id });

  let progressCommentId: string | undefined;
  try {
    progressCommentId = await addComment(jwtClient, file_id, '⏳ VibeScribe is processing this file...');
  } catch {
    console.warn('VibeScribe automate: Could not post progress comment (non-fatal)');
  }

  let resolvedOutputFolderId: string;
  try {
    resolvedOutputFolderId = output_folder_id ?? await getFileParentFolderId(jwtClient, file_id);
  } catch (err) {
    await reportError(jwtClient, file_id, progressCommentId, `Could not access the file: ${toErrorMessage(err)}`);
    return;
  }

  try {
    await runTranscriptionPipeline({
      client: jwtClient,
      fileId: file_id,
      fileName: file_name ?? file_id,
      outputFolderId: resolvedOutputFolderId,
      videoAction: 'keep',
      chaptersEnabled: chapters_enabled !== false,
      deepgramApiKey,
      openrouterApiKey,
      progressCommentId,
    });
  } catch (err) {
    console.error(`VibeScribe automate: Pipeline failed for file "${file_id}": ${toErrorMessage(err)}`);
    try {
      await addComment(jwtClient, file_id, `❌ VibeScribe processing failed: ${toErrorMessage(err)}`);
    } catch { /* can't post error comment */ }
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────

async function reportError(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any,
  fileId: string,
  progressCommentId: string | undefined,
  message: string
): Promise<void> {
  if (progressCommentId) {
    try { await deleteComment(client, progressCommentId); } catch { /* ignore */ }
  }
  try { await addComment(client, fileId, `❌ VibeScribe processing failed: ${message}`); } catch { /* ignore */ }
  console.error(`VibeScribe trigger: ${message}`);
}

function setCorsHeaders(res: Response, allowedMethod: string, origin?: string): void {
  const allowedOrigins: string[] = (config.hosting as { url: string; allowedOrigins?: string[] }).allowedOrigins ?? [config.hosting.url];
  const corsOrigin = origin && allowedOrigins.includes(origin) ? origin : allowedOrigins[0];
  res.set('Access-Control-Allow-Origin', corsOrigin);
  res.set('Access-Control-Allow-Methods', `${allowedMethod}, OPTIONS`);
  res.set('Access-Control-Allow-Headers', 'Content-Type');
}

function stripBraces(value: string | undefined): string | undefined {
  if (!value) return value;
  return value.replace(/^\{\{|\}\}$/g, '').trim() || undefined;
}

function toErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

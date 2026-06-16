import { Request } from 'firebase-functions/v2/https';
import { Response } from 'express';
import { db } from '../services/firebaseService';
import { exchangeAuthCode } from '../services/oauthService';
import config from '../../config.json';

export async function handleCallback(
  req: Request,
  res: Response,
  clientId: string,
  clientSecret: string
): Promise<void> {
  const {
    auth_code,
    file_id,
    file_extension,
    redirect_to_box_url,
    user_id,
  } = req.query as Record<string, string>;

  if (!auth_code || !file_id) {
    console.error('VibeScribe callback: Missing required parameters', { file_id, has_auth_code: !!auth_code });
    res.status(400).send('Bad Request: missing required parameters');
    return;
  }

  try {
    console.log(`VibeScribe callback: Exchanging auth code for user ${user_id ?? 'unknown'}, file ${file_id}`);
    const accessToken = await exchangeAuthCode(auth_code, clientId, clientSecret);

    // Box doesn't provide #file_name# as a callback variable, so fetch it from the API
    let fileName = `file_${file_id}`;
    try {
      const fileResp = await fetch(`https://api.box.com/2.0/files/${file_id}?fields=name`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (fileResp.ok) {
        const fileData = await fileResp.json() as { name?: string };
        if (fileData.name) fileName = fileData.name;
      }
    } catch {
      console.warn(`VibeScribe callback: Could not fetch file name for ${file_id}, using fallback`);
    }

    const ttlMs = config.sessions.ttlMinutes * 60 * 1000;
    const sessionData = {
      accessToken,
      fileId: file_id,
      fileName,
      fileExtension: file_extension ?? '',
      redirectToBoxUrl: redirect_to_box_url ?? '',
      expiresAtMs: Date.now() + ttlMs,
    };

    const sessionRef = await db.collection('vibescribe_sessions').add(sessionData);
    console.log(`VibeScribe callback: Session ${sessionRef.id} created for "${fileName}"`);

    const uiUrl = new URL(config.hosting.url);
    uiUrl.searchParams.set('session', sessionRef.id);
    uiUrl.searchParams.set('file_name', fileName);
    uiUrl.searchParams.set('file_ext', file_extension ?? '');
    if (redirect_to_box_url) {
      uiUrl.searchParams.set('redirect', redirect_to_box_url);
    }

    res.redirect(302, uiUrl.toString());
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`VibeScribe callback: Failed — ${message}`);
    res.status(500).send(`VibeScribe setup failed: ${message}`);
  }
}

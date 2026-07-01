import { onRequest } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import { handleWebhook } from './handlers/webhookHandler';
import { handleCallback } from './handlers/callbackHandler';
import { handleSession, handleTrigger } from './handlers/triggerHandler';

// ── Existing JWT / webhook secrets ────────────────────────────────────────
const BOX_CLIENT_ID = defineSecret('BOX_CLIENT_ID');
const BOX_CLIENT_SECRET = defineSecret('BOX_CLIENT_SECRET');
const BOX_WEBHOOK_SIGNATURE_KEY = defineSecret('BOX_WEBHOOK_SIGNATURE_KEY');
const BOX_JWT_CONFIG = defineSecret('BOX_JWT_CONFIG');
const BOX_USER_ID = defineSecret('BOX_USER_ID');
const DEEPGRAM_API_KEY = defineSecret('DEEPGRAM_API_KEY');
const OPENROUTER_API_KEY = defineSecret('OPENROUTER_API_KEY');

// ── New OAuth secrets for Web App Integration ─────────────────────────────
const BOX_OAUTH_CLIENT_ID = defineSecret('BOX_OAUTH_CLIENT_ID');
const BOX_OAUTH_CLIENT_SECRET = defineSecret('BOX_OAUTH_CLIENT_SECRET');

// ── Box Automate HTTPS connector API key ──────────────────────────────────
const VIBESCRIBE_AUTOMATE_KEY = defineSecret('VIBESCRIBE_AUTOMATE_KEY');

// ── Existing webhook function (unchanged behavior) ────────────────────────
export const vibescribe = onRequest(
  {
    secrets: [
      BOX_CLIENT_ID,
      BOX_CLIENT_SECRET,
      BOX_WEBHOOK_SIGNATURE_KEY,
      BOX_JWT_CONFIG,
      BOX_USER_ID,
      DEEPGRAM_API_KEY,
      OPENROUTER_API_KEY,
    ],
    timeoutSeconds: 3600,
    memory: '2GiB',
    region: 'us-central1',
    invoker: 'public',
  },
  async (req, res) => {
    await handleWebhook(req, res, {
      boxClientId: BOX_CLIENT_ID.value(),
      boxClientSecret: BOX_CLIENT_SECRET.value(),
      boxWebhookSignatureKey: BOX_WEBHOOK_SIGNATURE_KEY.value(),
      boxJwtConfig: BOX_JWT_CONFIG.value(),
      boxUserId: BOX_USER_ID.value(),
      deepgramApiKey: DEEPGRAM_API_KEY.value(),
      openrouterApiKey: OPENROUTER_API_KEY.value(),
    });
  }
);

// ── Box Web App Integration callback ─────────────────────────────────────
// Box calls this URL when a user clicks the VibeScribe integration on a file.
// Exchanges the short-lived auth_code for a user access token and redirects
// the iframe to the Firebase Hosting popup UI.
export const vibescribeCallback = onRequest(
  {
    secrets: [BOX_OAUTH_CLIENT_ID, BOX_OAUTH_CLIENT_SECRET],
    timeoutSeconds: 30,
    memory: '256MiB',
    region: 'us-central1',
    invoker: 'public',
  },
  async (req, res) => {
    await handleCallback(req, res, BOX_OAUTH_CLIENT_ID.value(), BOX_OAUTH_CLIENT_SECRET.value());
  }
);

// ── Session info endpoint ─────────────────────────────────────────────────
// Called by the popup UI to retrieve session data (including access token
// for the Box folder picker).
export const vibescribeSession = onRequest(
  {
    timeoutSeconds: 10,
    memory: '256MiB',
    region: 'us-central1',
    invoker: 'public',
  },
  async (req, res) => {
    await handleSession(req, res);
  }
);

// ── Transcription trigger endpoint ────────────────────────────────────────
// Called by the popup UI (OAuth session path) or Box Automate (API key path).
// Returns 202/200 immediately and runs the transcription pipeline async.
export const vibescribeTrigger = onRequest(
  {
    secrets: [
      DEEPGRAM_API_KEY,
      OPENROUTER_API_KEY,
      BOX_OAUTH_CLIENT_ID,
      BOX_OAUTH_CLIENT_SECRET,
      VIBESCRIBE_AUTOMATE_KEY,
      BOX_JWT_CONFIG,
    ],
    timeoutSeconds: 3600,
    memory: '2GiB',
    region: 'us-central1',
    invoker: 'public',
  },
  async (req, res) => {
    await handleTrigger(
      req,
      res,
      DEEPGRAM_API_KEY.value(),
      OPENROUTER_API_KEY.value(),
      BOX_OAUTH_CLIENT_ID.value(),
      BOX_OAUTH_CLIENT_SECRET.value(),
      VIBESCRIBE_AUTOMATE_KEY.value(),
      BOX_JWT_CONFIG.value()
    );
  }
);

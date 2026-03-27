import { onRequest } from 'firebase-functions/v2/https';
import { defineSecret } from 'firebase-functions/params';
import { handleWebhook } from './handlers/webhookHandler';

const BOX_CLIENT_ID = defineSecret('BOX_CLIENT_ID');
const BOX_CLIENT_SECRET = defineSecret('BOX_CLIENT_SECRET');
const BOX_WEBHOOK_SIGNATURE_KEY = defineSecret('BOX_WEBHOOK_SIGNATURE_KEY');
const BOX_JWT_CONFIG = defineSecret('BOX_JWT_CONFIG');
const BOX_USER_ID = defineSecret('BOX_USER_ID');
const DEEPGRAM_API_KEY = defineSecret('DEEPGRAM_API_KEY');

export const vibescribe = onRequest(
  {
    secrets: [
      BOX_CLIENT_ID,
      BOX_CLIENT_SECRET,
      BOX_WEBHOOK_SIGNATURE_KEY,
      BOX_JWT_CONFIG,
      BOX_USER_ID,
      DEEPGRAM_API_KEY,
    ],
    timeoutSeconds: 3600,
    memory: '2GiB',
    region: 'us-central1',
    // Preserve raw body buffer for Box webhook signature validation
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
    });
  }
);

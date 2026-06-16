export interface Secrets {
  boxClientId: string;
  boxClientSecret: string;
  boxWebhookSignatureKey: string;
  boxJwtConfig: string;
  boxUserId: string;
  deepgramApiKey: string;
  openrouterApiKey: string;
}

export interface OAuthSecrets {
  boxOauthClientId: string;
  boxOauthClientSecret: string;
  deepgramApiKey: string;
  openrouterApiKey: string;
}

export type VideoAction = 'keep' | 'copy' | 'move';

export interface ProcessOptions {
  outputFolderId: string | null;
  videoAction: VideoAction;
  chaptersEnabled: boolean;
}

export interface Session {
  accessToken: string;
  fileId: string;
  fileName: string;
  fileExtension: string;
  redirectToBoxUrl: string;
  expiresAtMs: number;
}

export interface BoxWebhookPayload {
  type: string;
  trigger: string;
  source: {
    id: string;
    type: string;
    name: string;
    parent: {
      id: string;
      type: string;
    };
  };
  created_at: string;
}

export type ProcessingStage =
  | 'webhook_validation'
  | 'box_auth'
  | 'box_move_to_processing'
  | 'deepgram_transcription'
  | 'markdown_generation'
  | 'box_upload';

export interface ErrorReport {
  source_file: string;
  source_file_id: string;
  error_timestamp: string;
  stage: ProcessingStage;
  error_message: string;
  box_folder_id: string;
}

// Deepgram response shapes (relevant subset)
export interface DeepgramSentence {
  text: string;
  start: number;
  end: number;
}

export interface DeepgramParagraph {
  sentences: DeepgramSentence[];
  speaker: number;
  num_words: number;
  start: number;
  end: number;
}

export interface DeepgramTopicEntry {
  topic: string;
  confidence: number;
}

export interface DeepgramTopicSegment {
  text: string;
  start_word: number;
  end_word: number;
  topics: DeepgramTopicEntry[];
}

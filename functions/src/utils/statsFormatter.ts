/**
 * Extracts processing statistics from a Deepgram result and formats
 * them into a plain-text comment suitable for posting on a Box file.
 */

export interface PipelineStats {
  fileSizeBytes: number;
  pipelineStartMs: number;
  deepgramStartMs: number;
  deepgramEndMs: number;
  pipelineEndMs: number;
}

export interface CrossLink {
  label: string;
  url: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function formatStatsComment(deepgramResult: any, stats: PipelineStats, crossLink?: CrossLink): string {
  const metadata = deepgramResult?.metadata;
  const results = deepgramResult?.results;

  const audioDuration = metadata?.duration ?? 0;
  const requestId = metadata?.request_id ?? 'unknown';

  const modelEntries = metadata?.model_info ? Object.values(metadata.model_info) : [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const modelName = modelEntries.length > 0 ? (modelEntries[0] as any).name ?? 'unknown' : 'unknown';

  const paragraphs = results?.channels?.[0]?.alternatives?.[0]?.paragraphs?.paragraphs ?? [];
  const speakers = new Set(paragraphs.map((p: { speaker: number }) => p.speaker));

  const words = results?.channels?.[0]?.alternatives?.[0]?.words ?? [];
  const wordCount = words.length;
  const avgConfidence = wordCount > 0
    ? words.reduce((sum: number, w: { confidence: number }) => sum + w.confidence, 0) / wordCount
    : 0;

  const pipelineTime = stats.pipelineEndMs - stats.pipelineStartMs;
  const deepgramTime = stats.deepgramEndMs - stats.deepgramStartMs;

  const lines = [
    '📊 VibeScribe Processing Details',
    '─────────────────────────────',
    `File size:          ${formatBytes(stats.fileSizeBytes)}`,
    `Audio duration:     ${formatDuration(audioDuration)}`,
    `Speakers detected:  ${speakers.size}`,
    `Word count:         ${wordCount.toLocaleString()}`,
    `Avg. confidence:    ${(avgConfidence * 100).toFixed(1)}%`,
    `Model:              ${modelName}`,
    `Pipeline time:      ${formatDuration(pipelineTime / 1000)}`,
    `  └ Deepgram:       ${formatDuration(deepgramTime / 1000)}`,
    `Processed:          ${new Date(stats.pipelineEndMs).toISOString()}`,
    `Request ID:         ${requestId}`,
  ];

  if (crossLink) {
    lines.push('');
    lines.push(`🔗 ${crossLink.label}: ${crossLink.url}`);
  }

  return lines.join('\n');
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h} hr ${m} min ${s} sec`;
  if (m > 0) return `${m} min ${s} sec`;
  return `${s} sec`;
}

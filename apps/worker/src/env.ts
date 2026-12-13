import * as fs from 'node:fs';
import * as path from 'node:path';

for (const file of [path.resolve(process.cwd(), '.env'), path.resolve(process.cwd(), '..', '..', '.env')]) {
  if (!fs.existsSync(file)) continue;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    if (process.env[key] === undefined) process.env[key] = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
  }
}

// `docker run --env-file` keeps surrounding quotes as part of the value, while
// Docker Compose strips them. Normalize the process environment so a quoted
// value such as S3_BUCKET="sanadi" (or a quoted API key) works either way.
function normalizeEnvValue(value: string): string {
  const trimmed = value.trim();
  const quoted = /^(['"])([\s\S]*)\1$/.exec(trimmed);
  return quoted ? quoted[2] ?? trimmed : trimmed;
}

for (const [key, value] of Object.entries(process.env)) {
  if (typeof value === 'string') process.env[key] = normalizeEnvValue(value);
}

export const env = {
  databaseUrl: process.env.DATABASE_URL ?? 'postgresql://sanadi:sanadi@localhost:5432/sanadi?schema=public',
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  s3Endpoint: process.env.S3_ENDPOINT ?? 'http://localhost:9000',
  s3AccessKey: process.env.S3_ACCESS_KEY ?? 'sanadi',
  s3SecretKey: process.env.S3_SECRET_KEY ?? 'sanadi12345',
  s3Bucket: process.env.S3_BUCKET ?? 'sanadi',
  s3Region: process.env.S3_REGION ?? 'us-east-1',
  aiProvider: process.env.AI_PROVIDER ?? 'dev-mock',
  providerFallback: (process.env.TRANSLATION_PROVIDER_FALLBACK ?? 'gemini,deepseek,openai,anthropic')
    .split(',')
    .map((code) => code.trim())
    .filter(Boolean),
  openaiKey: process.env.OPENAI_API_KEY ?? '',
  openaiModel: process.env.OPENAI_MODEL ?? 'gpt-4o-mini',
  anthropicKey: process.env.ANTHROPIC_API_KEY ?? '',
  anthropicModel: process.env.ANTHROPIC_MODEL ?? 'claude-3-5-haiku-latest',
  geminiKey: process.env.GEMINI_API_KEY ?? '',
  geminiModel: process.env.GEMINI_MODEL ?? 'gemini-3.1-flash-lite',
  geminiFallbackModels: (process.env.GEMINI_FALLBACK_MODELS ?? 'gemini-3.5-flash-lite,gemini-flash-lite-latest')
    .split(',')
    .map((model) => model.trim())
    .filter(Boolean),
  deepseekKey: process.env.DEEPSEEK_API_KEY ?? '',
  deepseekModel: process.env.DEEPSEEK_MODEL ?? 'deepseek-flash',
  deepseekBaseUrl: process.env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com',
  // Optional, opt-in AI visual review. Output is always labeled as a suggestion
  // requiring human review; the local OCR heuristic stays authoritative.
  visionAnalysisEnabled: process.env.VISION_ANALYSIS_ENABLED === 'true',
  visionProvider: process.env.VISION_PROVIDER ?? 'gemini',
  visionModel: process.env.VISION_MODEL ?? process.env.GEMINI_MODEL ?? 'gemini-3.1-flash-lite',
  visionMaxImages: Math.max(0, Number(process.env.VISION_MAX_IMAGES ?? 5) || 0),
  visionMaxImageBytes: Math.max(1024, Number(process.env.VISION_MAX_IMAGE_BYTES ?? 10 * 1024 * 1024) || 10 * 1024 * 1024),
  xelatexBin: process.env.XELATEX_BIN ?? 'xelatex',
  latexCompileTimeoutMs: Number(process.env.LATEX_COMPILE_TIMEOUT_MS ?? 120_000),
};

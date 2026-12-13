import * as Minio from 'minio';
import { env } from './env';

const client = new Minio.Client({
  endPoint: new URL(env.s3Endpoint).hostname,
  port: Number(new URL(env.s3Endpoint).port || (env.s3Endpoint.startsWith('https') ? 443 : 80)),
  useSSL: env.s3Endpoint.startsWith('https'),
  accessKey: env.s3AccessKey,
  secretKey: env.s3SecretKey,
  region: env.s3Region,
});

let bucketReady = false;

async function ensureBucket(): Promise<void> {
  if (bucketReady) return;
  const exists = await client.bucketExists(env.s3Bucket).catch(() => false);
  if (!exists) await client.makeBucket(env.s3Bucket, env.s3Region);
  bucketReady = true;
}

export async function getObject(key: string): Promise<Buffer> {
  await ensureBucket();
  const stream = await client.getObject(env.s3Bucket, key);
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

export async function putObject(key: string, data: Buffer, contentType: string): Promise<void> {
  await ensureBucket();
  await client.putObject(env.s3Bucket, key, data, data.length, { 'Content-Type': contentType });
}

export function buildGeneratedKey(documentId: string, filename: string): string {
  return `generated/${documentId}/${Date.now()}-${filename.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
}

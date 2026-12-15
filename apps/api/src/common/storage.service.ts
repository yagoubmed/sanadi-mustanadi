import { Injectable } from '@nestjs/common';
import * as Minio from 'minio';
import { env } from './env';
import { randomUUID } from 'node:crypto';

@Injectable()
export class StorageService {
  private readonly client: Minio.Client;
  private readonly publicClient: Minio.Client;

  constructor() {
    this.client = new Minio.Client({
      endPoint: new URL(env.s3Endpoint).hostname,
      port: Number(new URL(env.s3Endpoint).port || (env.s3Endpoint.startsWith('https') ? 443 : 80)),
      useSSL: env.s3Endpoint.startsWith('https'),
      accessKey: env.s3AccessKey,
      secretKey: env.s3SecretKey,
      region: env.s3Region,
    });
    this.publicClient = new Minio.Client({
      endPoint: new URL(env.s3PublicEndpoint).hostname,
      port: Number(new URL(env.s3PublicEndpoint).port || (env.s3PublicEndpoint.startsWith('https') ? 443 : 80)),
      useSSL: env.s3PublicEndpoint.startsWith('https'),
      accessKey: env.s3AccessKey,
      secretKey: env.s3SecretKey,
      region: env.s3Region,
    });
  }

  async ensureBucket(): Promise<void> {
    const exists = await this.client.bucketExists(env.s3Bucket).catch(() => false);
    if (!exists) await this.client.makeBucket(env.s3Bucket, env.s3Region);
  }

  async isHealthy(): Promise<boolean> {
    return this.client.bucketExists(env.s3Bucket);
  }

  buildKey(folder: string, filename: string): string {
    const safe = filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-120);
    return `${folder}/${randomUUID()}-${safe}`;
  }

  async putObject(key: string, data: Buffer, contentType: string): Promise<void> {
    await this.ensureBucket();
    await this.client.putObject(env.s3Bucket, key, data, data.length, { 'Content-Type': contentType });
  }

  async getObject(key: string): Promise<Buffer> {
    const stream = await this.client.getObject(env.s3Bucket, key);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks);
  }

  async removeObject(key: string): Promise<void> {
    await this.client.removeObject(env.s3Bucket, key);
  }

  async presignedGetUrl(
    key: string,
    filename: string,
    ttlSeconds = env.downloadTtl,
    disposition: 'attachment' | 'inline' = 'attachment',
  ): Promise<string> {
    await this.ensureBucket();
    return this.publicClient.presignedGetObject(env.s3Bucket, key, ttlSeconds, {
      'response-content-disposition': `${disposition}; filename*=UTF-8''${encodeURIComponent(filename)}`,
    });
  }
}

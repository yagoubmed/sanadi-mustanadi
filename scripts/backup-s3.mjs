import * as Minio from 'minio';

const args = new Set(process.argv.slice(2));
const verify = !args.has('--no-verify');
const allowSameBucket = args.has('--allow-same-bucket');

function validateProductionStorageConfig() {
  if (process.env.NODE_ENV !== 'production') return;
  const required = ['S3_ENDPOINT', 'S3_ACCESS_KEY', 'S3_SECRET_KEY', 'S3_BUCKET', 'S3_REGION'];
  const missing = required.filter((key) => !process.env[key]?.trim());
  if (missing.length) throw new Error(`Missing production storage configuration: ${missing.join(', ')}`);
  const endpoint = new URL(process.env.S3_ENDPOINT);
  if (!['http:', 'https:'].includes(endpoint.protocol) || !endpoint.hostname) {
    throw new Error('S3_ENDPOINT must be a valid HTTP(S) URL in production');
  }
  if (process.env.S3_ACCESS_KEY.length < 8 || process.env.S3_ACCESS_KEY.toLowerCase() === 'sanadi') {
    throw new Error('S3_ACCESS_KEY must not use the development default in production');
  }
  if (process.env.S3_SECRET_KEY.length < 16
    || ['sanadi12345', 'minioadmin', 'password'].includes(process.env.S3_SECRET_KEY.toLowerCase())) {
    throw new Error('S3_SECRET_KEY must not use a weak or development default in production');
  }
}

validateProductionStorageConfig();

function endpointConfig(prefix, fallbackEndpoint) {
  const endpoint = process.env[`${prefix}_ENDPOINT`] ?? fallbackEndpoint ?? 'http://localhost:9000';
  const url = new URL(endpoint);
  return {
    client: new Minio.Client({
      endPoint: url.hostname,
      port: Number(url.port || (url.protocol === 'https:' ? 443 : 80)),
      useSSL: url.protocol === 'https:',
      accessKey: process.env[`${prefix}_ACCESS_KEY`] ?? process.env.S3_ACCESS_KEY ?? 'sanadi',
      secretKey: process.env[`${prefix}_SECRET_KEY`] ?? process.env.S3_SECRET_KEY ?? 'sanadi12345',
      region: process.env[`${prefix}_REGION`] ?? process.env.S3_REGION ?? 'us-east-1',
    }),
    endpoint,
  };
}

const sourceBucket = process.env.S3_BUCKET ?? 'sanadi';
const backupBucket = process.env.S3_BACKUP_BUCKET ?? `${sourceBucket}-backup`;
const backupPrefix = (process.env.S3_BACKUP_PREFIX ?? '').replace(/^\/+|\/+$/g, '');
const source = endpointConfig('S3', 'http://localhost:9000');
const backup = endpointConfig('S3_BACKUP', source.endpoint);

if (source.endpoint === backup.endpoint && sourceBucket === backupBucket && !allowSameBucket) {
  throw new Error('Refusing to back up a bucket onto itself; set S3_BACKUP_BUCKET or pass --allow-same-bucket');
}

const exists = await backup.client.bucketExists(backupBucket).catch(() => false);
if (!exists) await backup.client.makeBucket(backupBucket, process.env.S3_BACKUP_REGION ?? process.env.S3_REGION ?? 'us-east-1');

const objects = [];
const listing = source.client.listObjects(sourceBucket, undefined, true);
for await (const item of listing) {
  if (item.name) objects.push(item);
}

let copied = 0;
let bytes = 0;
for (const item of objects) {
  const stat = await source.client.statObject(sourceBucket, item.name);
  const stream = await source.client.getObject(sourceBucket, item.name);
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  const data = Buffer.concat(chunks);
  if (data.length !== stat.size) throw new Error(`Source object changed while copying: ${item.name}`);

  const metadata = { ...stat.metaData };
  if (!metadata['Content-Type'] && !metadata['content-type']) metadata['Content-Type'] = 'application/octet-stream';
  const targetKey = backupPrefix ? `${backupPrefix}/${item.name}` : item.name;
  await backup.client.putObject(backupBucket, targetKey, data, data.length, metadata);

  if (verify) {
    const copiedStat = await backup.client.statObject(backupBucket, targetKey);
    if (copiedStat.size !== data.length) throw new Error(`Backup verification failed for ${targetKey}`);
  }

  copied += 1;
  bytes += data.length;
}

console.log(JSON.stringify({
  sourceBucket,
  backupBucket,
  backupPrefix: backupPrefix || null,
  objects: copied,
  bytes,
  verified: verify,
  timestamp: new Date().toISOString(),
}));

/** S3-compatible evidence storage: presigned uploads/downloads, with a proxied upload fallback. */
import { CreateBucketCommand, GetObjectCommand, HeadObjectCommand, PutBucketCorsCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Config } from '../config';

export const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024;
export const EVIDENCE_MIME = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

export interface Storage {
  ensureBucket(origins: string[]): Promise<void>;
  presignPut(key: string, mime: string, size: number): Promise<string>;
  presignGet(key: string): Promise<string>;
  head(key: string): Promise<{ size: number; mime: string | undefined } | null>;
  put(key: string, body: Buffer, mime: string): Promise<void>;
}

export function createStorage(cfg: NonNullable<Config['s3']>): Storage {
  const client = new S3Client({
    region: cfg.region, endpoint: cfg.endpoint, forcePathStyle: !!cfg.endpoint,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
  });
  const presigner = cfg.publicEndpoint
    ? new S3Client({ region: cfg.region, endpoint: cfg.publicEndpoint, forcePathStyle: true, credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey }, requestChecksumCalculation: 'WHEN_REQUIRED' })
    : client;
  return {
    async ensureBucket(origins) {
      await client.send(new CreateBucketCommand({ Bucket: cfg.bucket })).catch((e: { name?: string }) => {
        if (!['BucketAlreadyOwnedByYou', 'BucketAlreadyExists'].includes(e.name ?? '')) throw e;
      });
      // Browser uploads go straight to storage; not every S3 implementation supports CORS config, so this is best-effort
      // (the client falls back to the proxied upload endpoint).
      await client.send(new PutBucketCorsCommand({
        Bucket: cfg.bucket,
        CORSConfiguration: { CORSRules: [{ AllowedOrigins: origins, AllowedMethods: ['PUT', 'GET'], AllowedHeaders: ['*'], MaxAgeSeconds: 600 }] },
      })).catch(() => undefined);
    },
    presignPut: (key, mime, size) => getSignedUrl(presigner, new PutObjectCommand({ Bucket: cfg.bucket, Key: key, ContentType: mime, ContentLength: size }), { expiresIn: 300 }),
    presignGet: (key) => getSignedUrl(presigner, new GetObjectCommand({ Bucket: cfg.bucket, Key: key }), { expiresIn: 300 }),
    async head(key) {
      try {
        const r = await client.send(new HeadObjectCommand({ Bucket: cfg.bucket, Key: key }));
        return { size: Number(r.ContentLength ?? 0), mime: r.ContentType };
      } catch { return null; }
    },
    async put(key, body, mime) {
      await client.send(new PutObjectCommand({ Bucket: cfg.bucket, Key: key, Body: body, ContentType: mime }));
    },
  };
}

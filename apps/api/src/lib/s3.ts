import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import type { Response } from "express";
import { Readable } from "node:stream";
import type { ApiConfig } from "../config.js";
import { HttpError } from "../errors.js";

const SAFE_KEY_RE = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,511}$/;

export function validateStorageKey(rawKey: string): string {
  const key = rawKey.trim();
  if (
    !key ||
    key.startsWith("/") ||
    key.includes("..") ||
    key.includes("\\") ||
    key.includes("\0") ||
    key.includes("://") ||
    !SAFE_KEY_RE.test(key)
  ) {
    throw new HttpError(400, "INVALID_STORAGE_KEY", "Invalid storage key");
  }
  return key;
}

export interface ObjectStreamResult {
  stream: Readable;
  contentType: string;
  contentLength: number;
  contentRange?: string;
  statusCode: 200 | 206;
}

export interface ObjectStorageClient {
  checkHealth(): Promise<boolean>;
  getObjectRange(
    storageKey: string,
    rangeHeader?: string,
    fallbackContentType?: string | null,
  ): Promise<ObjectStreamResult>;
  deleteObject(storageKey: string): Promise<void>;
  putObject?(
    storageKey: string,
    body: Buffer,
    contentType: string,
  ): Promise<void>;
}

function parseByteRange(
  rangeHeader: string,
  totalSize: number,
): { start: number; end: number } | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return null;
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return null;

  let start = 0;
  let end = totalSize - 1;

  if (rawStart && rawEnd) {
    start = Number.parseInt(rawStart, 10);
    end = Number.parseInt(rawEnd, 10);
  } else if (rawStart) {
    start = Number.parseInt(rawStart, 10);
  } else if (rawEnd) {
    const suffixLength = Number.parseInt(rawEnd, 10);
    if (suffixLength <= 0) return null;
    start = Math.max(0, totalSize - suffixLength);
  }

  if (
    Number.isNaN(start) ||
    Number.isNaN(end) ||
    start < 0 ||
    end >= totalSize ||
    start > end
  ) {
    return null;
  }

  return { start, end };
}

function toNodeReadable(body: unknown): Readable {
  if (body instanceof Readable) {
    return body;
  }
  if (
    body &&
    typeof (body as { transformToByteArray?: () => Promise<Uint8Array> })
      .transformToByteArray === "function"
  ) {
    const src = body as { transformToByteArray: () => Promise<Uint8Array> };
    return Readable.from(
      (async function* () {
        yield Buffer.from(await src.transformToByteArray());
      })(),
    );
  }
  if (
    body &&
    typeof (body as { getReader?: () => unknown }).getReader === "function"
  ) {
    return Readable.fromWeb(body as Parameters<typeof Readable.fromWeb>[0]);
  }
  throw new HttpError(502, "STORAGE_STREAM_ERROR", "Unsupported S3 response body");
}

export class S3ObjectStorage implements ObjectStorageClient {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(config: ApiConfig) {
    this.bucket = config.s3Bucket;
    this.client = new S3Client({
      endpoint: config.s3Endpoint,
      region: config.s3Region,
      forcePathStyle: config.s3ForcePathStyle,
      credentials: {
        accessKeyId: config.s3AccessKey,
        secretAccessKey: config.s3SecretKey,
      },
    });
  }

  async checkHealth(): Promise<boolean> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      return true;
    } catch {
      return false;
    }
  }

  async getObjectRange(
    storageKey: string,
    rangeHeader?: string,
    fallbackContentType?: string | null,
  ): Promise<ObjectStreamResult> {
    const key = validateStorageKey(storageKey);

    let head;
    try {
      head = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      );
    } catch (err) {
      const status = (err as { $metadata?: { httpStatusCode?: number } })
        ?.$metadata?.httpStatusCode;
      if (status === 404) {
        throw new HttpError(404, "AUDIO_NOT_FOUND", "Audio object not found");
      }
      throw new HttpError(
        502,
        "STORAGE_UNAVAILABLE",
        "Failed to inspect audio object in storage",
      );
    }

    const totalSize = Number(head.ContentLength ?? 0);
    const contentType =
      head.ContentType ?? fallbackContentType ?? "application/octet-stream";

    if (rangeHeader && totalSize > 0) {
      const parsed = parseByteRange(rangeHeader, totalSize);
      if (!parsed) {
        throw new HttpError(
          416,
          "RANGE_NOT_SATISFIABLE",
          "Requested byte range is out of bounds",
        );
      }

      const rangeSpec = `bytes=${parsed.start}-${parsed.end}`;
      const res = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Range: rangeSpec,
        }),
      );
      if (!res.Body) {
        throw new HttpError(404, "AUDIO_NOT_FOUND", "Audio object body empty");
      }
      return {
        stream: toNodeReadable(res.Body),
        contentType,
        contentLength: parsed.end - parsed.start + 1,
        contentRange: `bytes ${parsed.start}-${parsed.end}/${totalSize}`,
        statusCode: 206,
      };
    }

    const res = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
    );
    if (!res.Body) {
      throw new HttpError(404, "AUDIO_NOT_FOUND", "Audio object body empty");
    }

    return {
      stream: toNodeReadable(res.Body),
      contentType,
      contentLength: Number(res.ContentLength ?? totalSize),
      statusCode: 200,
    };
  }

  async deleteObject(storageKey: string): Promise<void> {
    const key = validateStorageKey(storageKey);
    await this.client
      .send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }))
      .catch(() => undefined);
  }

  async putObject(
    storageKey: string,
    body: Buffer,
    contentType: string,
  ): Promise<void> {
    const key = validateStorageKey(storageKey);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }
}

export async function pipeAudioResponse(
  res: Response,
  obj: ObjectStreamResult,
  options: { filename: string; download?: boolean; cacheControl?: string },
): Promise<void> {
  res.status(obj.statusCode);
  res.setHeader("Content-Type", obj.contentType);
  res.setHeader("Accept-Ranges", "bytes");
  if (obj.contentLength >= 0) {
    res.setHeader("Content-Length", String(obj.contentLength));
  }
  if (obj.contentRange) {
    res.setHeader("Content-Range", obj.contentRange);
  }
  const safeName = options.filename.replace(/[^a-zA-Z0-9._-]/g, "_");
  res.setHeader(
    "Content-Disposition",
    `${options.download ? "attachment" : "inline"}; filename="${safeName}"`,
  );
  res.setHeader(
    "Cache-Control",
    options.cacheControl ?? "private, max-age=300",
  );
  res.setHeader("X-Content-Type-Options", "nosniff");

  await new Promise<void>((resolve, reject) => {
    obj.stream.on("error", reject);
    res.on("close", resolve);
    res.on("finish", resolve);
    obj.stream.pipe(res);
  });
}

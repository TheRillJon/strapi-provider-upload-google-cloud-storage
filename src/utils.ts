import type { Bucket, Storage } from '@google-cloud/storage';
import z from 'zod';
import {
  optionsSchema,
  type DefaultOptions,
  type File,
  type FileAttributes,
  type Options,
} from './types';

export const getConfigDefaultValues = (config: DefaultOptions) => {
  try {
    const parsedConfig = optionsSchema.parse(config);

    // If no custom metadata function is provided, use the default one with the configured cacheMaxAge
    if (!config.metadata) {
      const defaultGetMetadata = (cacheMaxAge: number) => (file: File) => {
        const asciiFileName = file.name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
        return {
          contentDisposition: `inline; filename="${asciiFileName}"`,
          cacheControl: `public, max-age=${cacheMaxAge}`,
        };
      };
      parsedConfig.metadata = defaultGetMetadata(parsedConfig.cacheMaxAge);
    }

    return parsedConfig;
  } catch (err) {
    if (err instanceof z.ZodError) {
      throw new Error(err.issues[0]?.message);
    } else {
      throw err;
    }
  }
};

export const getExpires = (expires: Date | number | string) => {
  if (typeof expires === 'number') {
    return Date.now() + expires;
  }
  return expires;
};

/**
 * Check if a URL belongs to the configured GCS bucket or is a relative file key
 */
export const isUrlFromBucket = (
  url: string,
  bucketName: string,
  baseUrl: string
): boolean => {
  if (!url) return false;

  // If it's not a full URL (doesn't start with http), it's likely already a file key
  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    return true;
  }

  // Normalize the baseUrl by replacing the placeholder
  const normalizedBaseUrl = baseUrl.replace('{bucket-name}', bucketName);

  // Check if the URL starts with our base URL
  if (url.startsWith(normalizedBaseUrl)) {
    return true;
  }

  // Also check for common GCS URL patterns
  const gcsPatterns = [
    `https://storage.googleapis.com/${bucketName}/`,
    `https://storage.cloud.google.com/${bucketName}/`,
    `https://${bucketName}.storage.googleapis.com/`,
  ];

  return gcsPatterns.some((pattern) => url.startsWith(pattern));
};

/**
 * Extract the file key (path) from a GCS URL or return the path if it's already a file key
 */
export const extractFileKeyFromUrl = (
  url: string,
  bucketName: string,
  baseUrl: string
): string | null => {
  if (!url) return null;

  // Strip query parameters first (handles already-signed URLs)
  let cleanUrl = url;
  const queryIndex = url.indexOf('?');
  if (queryIndex !== -1) {
    cleanUrl = url.substring(0, queryIndex);
  }

  // If it's not a full URL (doesn't start with http), assume it's already a file key
  if (!cleanUrl.startsWith('http://') && !cleanUrl.startsWith('https://')) {
    return cleanUrl;
  }

  const normalizedBaseUrl = baseUrl.replace('{bucket-name}', bucketName);

  if (cleanUrl.startsWith(normalizedBaseUrl)) {
    return cleanUrl.replace(`${normalizedBaseUrl}/`, '');
  }

  // Handle other GCS URL patterns
  const patterns = [
    `https://storage.googleapis.com/${bucketName}/`,
    `https://storage.cloud.google.com/${bucketName}/`,
    `https://${bucketName}.storage.googleapis.com/`,
  ];

  for (const pattern of patterns) {
    if (cleanUrl.startsWith(pattern)) {
      return cleanUrl.replace(pattern, '');
    }
  }

  return null;
};

export const checkBucket = async (bucket: Bucket, bucketName: string) => {
  const [exists] = await bucket.exists();
  if (!exists) {
    throw new Error(
      `An error occurs when we try to retrieve the Bucket "${bucketName}". Check if bucket exist on Google Cloud Platform.`
    );
  }
};

export const prepareUploadFile = async (
  file: File,
  config: Options,
  basePath: string,
  GCS: Storage
) => {
  const fullFileName = await config.generateUploadFileName(basePath, file);
  const bucket = GCS.bucket(config.bucketName);
  if (!config.skipCheckBucket) {
    await checkBucket(bucket, config.bucketName);
  }

  const bucketFile = bucket.file(fullFileName);
  const [fileExists] = await bucketFile.exists();

  const fileAttributes: FileAttributes = {
    contentType: config.getContentType(file),
    gzip: config.gzip,
    metadata: config.metadata!(file),
  };

  if (!config.uniform) {
    fileAttributes.public = config.publicFiles;
  }

  return { fileAttributes, bucketFile, fullFileName, fileExists };
};

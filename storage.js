const fs = require('node:fs');
const path = require('node:path');

// 발표 자료 저장소. put(key, buffer), get(key) → Readable | null
function createDiskStorage(dir) {
  const fileOf = (key) => path.join(dir, ...key.split('/'));
  return {
    async put(key, buffer) {
      fs.mkdirSync(path.dirname(fileOf(key)), { recursive: true });
      await fs.promises.writeFile(fileOf(key), buffer);
    },
    async get(key) {
      return fs.existsSync(fileOf(key)) ? fs.createReadStream(fileOf(key)) : null;
    },
  };
}

function createS3Storage(bucket, region) {
  const { S3Client, PutObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
  const s3 = new S3Client({ region });
  return {
    async put(key, buffer) {
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: buffer, ContentType: 'application/pdf' }));
    },
    async get(key) {
      try {
        return (await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }))).Body;
      } catch (err) {
        if (err.name === 'NoSuchKey') return null;
        throw err;
      }
    },
  };
}

function createStorageFromEnv(env = process.env) {
  return env.SLIDES_BUCKET
    ? createS3Storage(env.SLIDES_BUCKET, env.AWS_REGION || 'ap-northeast-2')
    : createDiskStorage(path.join(__dirname, 'data', 'slides'));
}

module.exports = { createDiskStorage, createS3Storage, createStorageFromEnv };

import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const base = 'https://ocrs-models.s3-accelerate.amazonaws.com/';
const directory = new URL('../src-tauri/models/', import.meta.url);
const models = {
  'text-detection.onnx': 'a917b23dbd9524b465df7e922641b3ff2981623df4ded5a0234004ef2fee7cfe',
  'text-recognition.onnx': '86c145c2edb96c8caed5b1ebb8f44d706408922211451c309c625157dd6061c5',
};

function digest(contents) {
  return createHash('sha256').update(contents).digest('hex');
}

await mkdir(directory, { recursive: true });
await Promise.all(Object.entries(models).map(async ([file, sha256]) => {
  const target = new URL(file, directory);
  const current = await readFile(target).catch(error => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (current && digest(current) === sha256) return;
  const response = await fetch(new URL(file, base), { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error('Could not download OCR model ' + file + ' (' + response.status + ').');
  const contents = Buffer.from(await response.arrayBuffer());
  if (digest(contents) !== sha256) throw new Error('OCR model checksum mismatch for ' + file);
  await writeFile(target, contents);
}));

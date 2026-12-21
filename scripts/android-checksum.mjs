import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { basename } from 'node:path';

const artifact = process.argv[2];
if (!artifact || !/\.(apk|aab)$/i.test(artifact)) throw new Error('Expected an APK or AAB path');
const hash = createHash('sha256');
for await (const chunk of createReadStream(artifact)) hash.update(chunk);
const digest = hash.digest('hex');
await writeFile(artifact + '.sha256', digest + '  ' + basename(artifact) + '\n', 'ascii');
console.log('SHA-256', digest);

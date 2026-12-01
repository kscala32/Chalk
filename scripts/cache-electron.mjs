import { downloadArtifact } from '@electron/get';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
const version = JSON.parse(await fs.readFile('node_modules/electron/package.json','utf8')).version;
const directory = path.resolve('.cache/electron');
const destination = path.join(directory, `electron-v${version}-darwin-arm64.zip`);
const receipt = destination + '.sha256';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
if (await fs.stat(receipt).catch(() => null)) {
  const expected = (await fs.readFile(receipt,'utf8')).trim();
  if (hash(await fs.readFile(destination)) !== expected) throw new Error('Local Electron ZIP checksum mismatch');
  console.log('Verified local Electron ZIP cache');
} else {
  // @electron/get validates the upstream release checksum before returning this path.
  const source = await downloadArtifact({ version, platform: 'darwin', arch: 'arm64', artifactName: 'electron' });
  await fs.mkdir(directory,{recursive:true});
  await fs.copyFile(source,destination);
  await fs.writeFile(receipt,hash(await fs.readFile(destination)) + '\n');
  console.log('Cached verified Electron arm64 ZIP for offline packaging');
}

import { execFileSync } from 'node:child_process';
import path from 'node:path';
if (process.platform !== 'darwin') throw new Error('This spike targets macOS arm64');
const app = path.resolve('out/Visual Workspace-darwin-arm64/Visual Workspace.app');
execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });

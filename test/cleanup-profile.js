'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

// Chromium can hold a database lock on Windows until the Electron parent exits.
function cleanup(profile) {
  if (path.dirname(path.resolve(profile)) !== path.resolve(os.tmpdir()) ||
      !/^showslate-[a-z0-9-]+-[a-zA-Z0-9]{6}$/.test(path.basename(profile))) {
    throw new Error('Expected a disposable ShowSlate test profile');
  }
  try {
    fs.rmSync(profile, {recursive:true, force:true, maxRetries:require.main === module ? 10 : 0, retryDelay:150});
  } catch (err) {
    if (process.platform !== 'win32' || !['EPERM','EBUSY','ENOTEMPTY'].includes(err.code) || require.main === module) throw err;
    const child = require('node:child_process').spawn(process.env.npm_node_execpath || 'node', [__filename, profile], {
      windowsHide:true, stdio:'ignore', detached:true
    });
    child.on('error', error => console.warn('Temporary profile cleanup failed:', error.message));
    child.unref();
  }
}
module.exports = cleanup;
if (require.main === module) setTimeout(() => cleanup(process.argv[2]), 600);

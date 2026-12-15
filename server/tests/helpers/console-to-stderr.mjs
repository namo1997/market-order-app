// Import this FIRST in a test file whose code under test may console.log (e.g. the
// "✅ Database connected successfully" probe in src/config/database.js).
//
// Why: under `node --test` each file runs in a child whose stdout is a stream of
// V8-serialized frames read by the parent. Node 22/24's parser does not look for
// plain text that follows a frame in the same pipe read; it takes the text's bytes
// 2-5 as a frame length. Text whose third byte is >= 0x80 (any line starting with
// an emoji or Thai) gives a negative length and the parent fails the whole file with
// "Unable to deserialize cloned data due to invalid or unsupported version".
// Whether the text and the frame arrive in the same read is timing, so it was
// intermittent. stderr is not parsed, so sending console output there is safe and
// keeps it visible.
import { Console } from 'node:console';

const toStderr = new Console({ stdout: process.stderr, stderr: process.stderr });
for (const method of ['log', 'info', 'debug', 'dir', 'dirxml', 'table', 'count', 'countReset', 'group', 'groupCollapsed', 'groupEnd', 'time', 'timeLog', 'timeEnd']) {
  console[method] = toStderr[method].bind(toStderr);
}

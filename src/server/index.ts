import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { startServer } from './create-server';

const entry = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
const isMain = import.meta.url === entry;

if (isMain) {
  startServer()
    .then((running) => {
      let closing = false;
      const stop = () => {
        if (closing) return;
        closing = true;
        void running.close().then(
          () => process.exit(0),
          () => process.exit(1),
        );
      };
      process.on('SIGTERM', stop);
      process.on('SIGINT', stop);
    })
    .catch((error: unknown) => {
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: 'error',
          msg: 'fatal',
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      process.exit(1);
    });
}

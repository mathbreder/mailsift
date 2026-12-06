import { main } from './cli';

const controller = new AbortController();
process.once('SIGINT', () => controller.abort());
process.once('SIGTERM', () => controller.abort());

main(process.argv.slice(2), { log: (line) => console.log(line), fetchFn: fetch, signal: controller.signal }).then(
  (code) => {
    process.exitCode = code;
  },
  () => {
    console.error('error: unexpected failure');
    process.exitCode = 1;
  }
);

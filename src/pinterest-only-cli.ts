import { runPinterestOnly } from './pinterest-only.js';

const publish = process.argv.includes('--publish');
runPinterestOnly(publish).catch((error) => {
  console.error('Pinterest-only run failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});

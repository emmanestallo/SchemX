// Runs the model self-test; exit code 0 when every check passes.
import { run } from '../src/model/selftest.mjs';

const t0 = Date.now();
const ok = run();
console.log(`selftest ${ok ? 'passed' : 'FAILED'} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
process.exit(ok ? 0 : 1);

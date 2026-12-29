// The worker that looks for what an edit broke. It is apart from the other
// two, so a check never waits for a search or an edit.
import { serveJobs } from './app/workerJobs.js';
import { findBreaks } from './modeling/breaks.js';

serveJobs(globalThis, { findBreaks });

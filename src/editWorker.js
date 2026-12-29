// The worker that makes slow edits. It is apart from findWorker.js, so an
// edit never waits for a search, and stopping one leaves the other alone.
import { serveJobs } from './app/workerJobs.js';
import { applyingJobs } from './cut/cutJobs.js';

serveJobs(globalThis, applyingJobs);

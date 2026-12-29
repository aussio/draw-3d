// The app's cut jobs in a Node worker. src/findWorker.js and
// src/editWorker.js do the same in the browser.
import { serveJobs } from '../../src/app/workerJobs.js';
import { applyingJobs, findingJobs } from '../../src/cut/cutJobs.js';
import { nodeWorkerPort } from '../app/nodeWorker.js';
import { loadManifold } from './loadManifold.js';

serveJobs(nodeWorkerPort, { ...findingJobs(loadManifold), ...applyingJobs });

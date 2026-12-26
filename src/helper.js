// The smallest possible helper thread. worker.js starts it to find out whether this browser lets a worker start
// workers that share memory. If the answer never comes, the networks run on one core.
self.onmessage = ({ data }) => { Atomics.store(new Int32Array(data.buffer), 0, 1); self.postMessage('ok'); };

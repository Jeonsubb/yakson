/**
 * ONNX Runtime asks for one shared memory that may grow to 4 GB. A shared memory cannot move, so an iPhone has to
 * set the whole maximum aside at once; it refuses, and nothing would start. Reading a table full of bags takes about
 * 200 MB. So when the first wish is refused, ask for less.
 */
export function askForLess(wasm = WebAssembly, smaller = [16384, 8192, 4096]) { // pages of 64 KB: 1 GB, 512 MB, 256 MB
  const Memory = wasm.Memory;
  wasm.Memory = function modestMemory(limits) {
    let refused;
    for (const maximum of [limits.maximum, ...smaller.filter((pages) => pages < limits.maximum)]) {
      try { return new Memory({ ...limits, maximum }); } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        refused ||= error;
      }
    }
    throw refused;
  };
  wasm.Memory.prototype = Memory.prototype;
}

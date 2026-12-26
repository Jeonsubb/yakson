import test from 'node:test';
import assert from 'node:assert/strict';
import { askForLess } from '../src/memory.js';

/** A stand-in for WebAssembly on a device that sets the whole maximum aside and cannot give more than `most` pages. */
function device(most, asked = []) {
  class Memory { constructor(limits) { asked.push(limits.maximum); if (limits.maximum > most) throw new RangeError('Out of memory'); this.limits = limits; } }
  return { asked, Memory };
}

test('where 4 GB are granted, nothing changes', () => {
  const wasm = device(65536);
  askForLess(wasm);
  const memory = new wasm.Memory({ initial: 256, maximum: 65536, shared: true });
  assert.deepEqual(memory.limits, { initial: 256, maximum: 65536, shared: true });
  assert.deepEqual(wasm.asked, [65536]);
});

test('an iPhone refuses 4 GB and gets 1 GB, or less', () => {
  for (const [most, got] of [[20000, 16384], [9000, 8192], [4096, 4096]]) {
    const wasm = device(most);
    askForLess(wasm);
    const memory = new wasm.Memory({ initial: 256, maximum: 65536, shared: true });
    assert.equal(memory.limits.maximum, got);
    assert.equal(memory.limits.initial, 256);
    assert.equal(memory.limits.shared, true);
    assert.ok(memory instanceof wasm.Memory);
  }
});

test('when even the smallest is refused, the first error comes through', () => {
  const wasm = device(100);
  askForLess(wasm);
  assert.throws(() => new wasm.Memory({ initial: 256, maximum: 65536, shared: true }), /Out of memory/);
  assert.deepEqual(wasm.asked, [65536, 16384, 8192, 4096]);
});

test('small memories and other errors are left alone', () => {
  const wasm = device(65536);
  askForLess(wasm);
  assert.equal(new wasm.Memory({ initial: 1, maximum: 1 }).limits.maximum, 1);
  const broken = { Memory: class { constructor() { throw new TypeError('no'); } } };
  askForLess(broken);
  assert.throws(() => new broken.Memory({ initial: 1, maximum: 65536 }), TypeError);
});

test('a real, smaller memory is accepted by a module that allows 4 GB', () => {
  // (module (import "a" "m" (memory 1 65536 shared)))
  const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 2, 12, 1, 1, 97, 1, 109, 2, 3, 1, 128, 128, 4]);
  bytes[9] = bytes.length - 10;
  const m = new WebAssembly.Memory({ initial: 256, maximum: 16384, shared: true });
  assert.ok(new WebAssembly.Instance(new WebAssembly.Module(bytes), { a: { m } }));
});

import { describe, it, expect, afterEach, vi } from 'vitest';
import { saveRecordingLocally } from './offlineStorage';

// saveRecordingLocally() is awaited directly inside ParticipantInterfacePage's
// handleTaskComplete(), which only resets its `isUploading` flag in a
// `finally` block -- a finally never runs while the await is still pending.
// indexedDB.open() has no built-in timeout and has been observed to hang
// (never fire onsuccess/onerror/onblocked) instead of rejecting, which would
// leave every task type (not just mic check) stuck the same way the original
// bug did. These tests are about whether this settles at all, not the
// happy path (already exercised implicitly wherever IDB is genuinely
// available; this suite's environment has no real indexedDB either way).

describe('offlineStorage openDB timeout', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('rejects instead of hanging forever when indexedDB.open() never settles', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('indexedDB', {
      open: () => ({}), // returned request never fires onupgradeneeded/onsuccess/onerror
    });
    vi.stubGlobal('navigator', { storage: undefined }); // skip the non-blocking quota check path

    const promise = saveRecordingLocally('sess1_task0', new Blob(['x']), { sessionId: 'sess1' });
    const assertion = expect(promise).rejects.toThrow(/timed out/i);

    await vi.advanceTimersByTimeAsync(20_000 + 1_000);
    await assertion;
  });

  // Distinct gap: open() succeeding doesn't guarantee the transaction that
  // follows it ever completes. A stuck transaction (never fires oncomplete/
  // onerror/onabort) needs its own timeout, separate from open()'s.
  it('rejects instead of hanging forever when the transaction itself never completes', async () => {
    vi.useFakeTimers();
    const fakeDb = {
      transaction: () => ({
        objectStore: () => ({ put: () => {} }),
        // oncomplete/onerror deliberately never invoked -- simulates a stuck transaction.
      }),
    };
    vi.stubGlobal('indexedDB', {
      open: () => {
        const req = { result: fakeDb };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    });
    vi.stubGlobal('navigator', { storage: undefined });

    const promise = saveRecordingLocally('sess1_task1', new Blob(['x']), { sessionId: 'sess1' });
    const assertion = expect(promise).rejects.toThrow(/timed out/i);

    await vi.advanceTimersByTimeAsync(20_000 + 1_000);
    await assertion;
  });
});

// Session 640 (iOS Safari): IndexedDB refused to store the recording Blob and
// the log showed only `null` -- tx.error is not set yet while the failed
// put's error event runs. The rejection must carry the real cause, and an
// abort must reject at once instead of waiting for the 20 s timeout.
describe('saveRecordingLocally error reporting', () => {
  function stubDbWithTransaction(tx) {
    const fakeDb = { transaction: () => tx };
    vi.stubGlobal('indexedDB', {
      open: () => {
        const req = { result: fakeDb };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    });
    vi.stubGlobal('navigator', { storage: undefined });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("rejects with the put request's own error while tx.error is still null", async () => {
    const putError = Object.assign(new Error('Error preparing Blob/File data to be stored in object store'), { name: 'UnknownError' });
    const putReq = { error: putError };
    const tx = {
      error: null,
      objectStore: () => ({
        put: () => {
          queueMicrotask(() => tx.onerror?.());
          return putReq;
        },
      }),
    };
    stubDbWithTransaction(tx);

    await expect(saveRecordingLocally('sess1_task9', new Blob(['x']), { sessionId: 'sess1' }))
      .rejects.toBe(putError);
  });

  it('rejects immediately on an abort that fires no error event (e.g. quota)', async () => {
    const quotaError = Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
    const tx = {
      error: quotaError,
      objectStore: () => ({
        put: () => {
          queueMicrotask(() => tx.onabort?.());
          return {};
        },
      }),
    };
    stubDbWithTransaction(tx);

    await expect(saveRecordingLocally('sess1_task9', new Blob(['x']), { sessionId: 'sess1' }))
      .rejects.toBe(quotaError);
  });
});

// Uploads one whole file to a presigned storage URL, trying again after brief failures (a storage 5xx, a
// phone losing signal for a moment). XMLHttpRequest rather than fetch, for upload progress.
export const PUT_RETRY_DELAYS_MS = [1000, 3000, 8000];

function abortedError() {
  const err = new Error("Upload aborted");
  err.name = "AbortError";
  return err;
}

function putOnce({ url, body, contentType, onProgress, abortSignal }) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const onAbort = () => {
      xhr.abort();
      reject(abortedError());
    };
    const done = () => abortSignal?.removeEventListener("abort", onAbort);

    xhr.open("PUT", url, true);
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.upload.onprogress = (evt) => {
      if (abortSignal?.aborted) return;
      if (evt.lengthComputable && typeof onProgress === "function") onProgress(evt.loaded, evt.total);
    };
    xhr.onload = () => {
      done();
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      const err = new Error(`Storage upload failed (${xhr.status})`);
      // Other 4xx answers (expired link, wrong size) would be the same next time
      err.retryable = xhr.status >= 500 || xhr.status === 408 || xhr.status === 429;
      reject(err);
    };
    xhr.onerror = () => {
      done();
      const err = new Error("Network error during file upload to storage");
      err.retryable = true;
      reject(err);
    };

    abortSignal?.addEventListener("abort", onAbort, { once: true });
    xhr.send(body);
  });
}

// Waits out the delay, or stops early if the upload is cancelled meanwhile
function waitUnlessAborted(ms, abortSignal) {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      abortSignal?.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    abortSignal?.addEventListener("abort", finish, { once: true });
  });
}

/** Resolves once the file is stored. Rejects with an AbortError if cancelled, else with the last failure. */
export async function putWithRetry({ retryDelaysMs = PUT_RETRY_DELAYS_MS, onRetry, ...request }) {
  const { abortSignal } = request;
  for (let attempt = 0; ; attempt++) {
    if (abortSignal?.aborted) throw abortedError();
    try {
      return await putOnce(request);
    } catch (err) {
      if (!err.retryable || attempt >= retryDelaysMs.length) throw err;
      onRetry?.(err, attempt + 1);
      await waitUnlessAborted(retryDelaysMs[attempt], abortSignal);
    }
  }
}

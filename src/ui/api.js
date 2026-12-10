// Thin wrapper around chrome.runtime.sendMessage for extension pages.

export class ApiError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

export function call(type, payload = {}) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type, ...payload }, (res) => {
      if (chrome.runtime.lastError) return reject(new ApiError(chrome.runtime.lastError.message));
      if (!res) return reject(new ApiError('No response from the Pre-Txt service worker.'));
      if (!res.ok) return reject(new ApiError(res.error || 'Something went wrong.', res.code));
      resolve(res);
    });
  });
}

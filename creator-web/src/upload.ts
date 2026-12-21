import { videoChunkBytes, type UploadSignature } from '../../shared/videos';

function uploadError(status: number, message: unknown) {
  const detail = typeof message === 'string' ? message : '';
  // Cloudinary can echo API keys and signed parameters. Never show raw authorization errors.
  if (/signature|api.key|cloud.name|timestamp|unauthorized/i.test(detail) || status === 401)
    return 'Cloudinary rejected the upload credentials. Ask the administrator to check the Cloudinary settings.';
  if (status === 413 || /too large|file size|exceeds.*limit/i.test(detail)) {
    const limit = detail.match(/maximum(?: allowed)?(?: file)?(?: size)?(?: is)?[: ]+([0-9]+)(?: bytes)?/i);
    return 'Video exceeds the Cloudinary account limit.' +
      (limit && Number(limit[1]) > 1024 ? ' Maximum ' + (Number(limit[1])/1048576).toFixed(1) + ' MiB.' : ' Try a smaller video.');
  }
  if (/quota|credit|disabled|suspended/i.test(detail)) return 'Check your Cloudinary account status and remaining quota.';
  if (/chunk|content.range|offset/i.test(detail)) return 'Cloudinary rejected a video chunk. Retry with a stable connection.';
  if (/format|invalid video|codec|decode|corrupt/i.test(detail)) return 'Cloudinary could not read this video. Try an MP4 with H.264 video and AAC audio.';
  if (status === 429) return 'Too many uploads. Please wait a minute before retrying.';
  if (/^[a-z0-9 .,():_-]{1,160}$/i.test(detail) && !/secret|token|password|key|auth|[a-z0-9]{20}/i.test(detail))
    return 'Cloudinary (' + status + ') · ' + detail;
  return 'Cloudinary rejected the upload (HTTP ' + status + '). Check the video format and your account limits.';
}

export async function uploadOriginal(file: File, sig: UploadSignature, progress: (message: string) => void) {
  const chunked = file.size > videoChunkBytes;
  const id = crypto.randomUUID();
  const endpoint = 'https://api.cloudinary.com/v1_1/' + encodeURIComponent(sig.cloudName) + '/video/upload';
  const fields = { api_key: sig.apiKey, timestamp: String(sig.timestamp), signature: sig.signature,
    public_id: sig.publicId, ...(sig.folder ? { folder: sig.folder } : {}),
    ...(sig.eager && sig.eagerAsync ? { eager: sig.eager, eager_async: sig.eagerAsync } : {}) };
  for (let start = 0; start < file.size; start += videoChunkBytes) {
    const end = Math.min(file.size, start + videoChunkBytes);
    const body = new FormData();
    for (const [key,value] of Object.entries(fields)) body.append(key, value);
    body.append('file', chunked ? file.slice(start,end,file.type) : file, file.name);
    const response = await fetch(endpoint, {
      method:'POST', body, redirect:'error',
      headers: chunked ? { 'X-Unique-Upload-Id':id, 'Content-Range':`bytes ${start}-${end-1}/${file.size}` } : {},
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.error) throw Error(uploadError(response.status, result?.error?.message));
    progress('Uploaded ' + Math.floor(end/file.size*100) + '%');
    if (end === file.size) {
      const expected = sig.folder ? sig.folder + '/' + sig.publicId : sig.publicId;
      if (result?.public_id !== expected || result.done === false) throw Error('Cloudinary did not confirm the complete video.');
      return expected;
    }
  }
  throw Error('Choose a nonempty video.');
}

'use strict';
// app://ticket/<경로> 요청을 renderer 폴더 안 파일로만 풀어 준다(폴더 밖 접근 차단).
const path = require('node:path');

/** 허용되면 절대 경로, 아니면 null. */
function resolveRendererFile(rendererRoot, requestUrl, expectedHost) {
  let url;
  try {
    url = new URL(requestUrl);
  } catch {
    return null;
  }
  if (url.host !== expectedHost) return null;
  let relative;
  try {
    relative = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  } catch {
    return null;
  }
  if (!relative || relative.includes('\0')) return null;
  const root = path.resolve(rendererRoot);
  const target = path.resolve(root, relative);
  const insideRoot = target.startsWith(root + path.sep);
  return insideRoot ? target : null;
}

module.exports = { resolveRendererFile };

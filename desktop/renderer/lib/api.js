// 로컬 API 호출: 토큰 부착, 오류를 화면에서 쓰는 형태로 변환. 계약: docs/contracts/local-api.md
const API_PREFIX = '/local/v1';
const REQUEST_TIMEOUT_MS = 15000;

export class ApiError extends Error {
  constructor(code, message, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export function createApi(connection, fetchImpl = fetch) {
  const baseUrl = `http://127.0.0.1:${connection.port}${API_PREFIX}`;

  // raw: 파일 바이트를 그대로 보낼 때(음원 추가 등). 아니면 JSON으로 보낸다.
  // bytes: 응답을 바이트로 받을 때(효과음 재생용 음원)
  async function request(method, path, body, { raw = false, bytes = false } = {}) {
    let response;
    const contentType = body === undefined ? null : raw ? 'application/octet-stream' : 'application/json';
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${connection.token}`,
          ...(contentType ? { 'Content-Type': contentType } : {}),
        },
        body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new ApiError('NETWORK', '백엔드에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.', 0);
    }
    if (bytes && response.ok) return response.arrayBuffer();
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = payload.error || {};
      throw new ApiError(detail.code || 'HTTP_ERROR', detail.message || `요청 실패(HTTP ${response.status})`, response.status);
    }
    return payload;
  }

  return {
    get: (path) => request('GET', path),
    bytes: (path) => request('GET', path, undefined, { bytes: true }),
    post: (path, body) => request('POST', path, body ?? {}),
    put: (path, body) => request('PUT', path, body ?? {}),
    upload: (path, bytes) => request('POST', path, bytes, { raw: true }),
    eventsUrl: `ws://127.0.0.1:${connection.port}${API_PREFIX}/events`,
    token: connection.token,
  };
}

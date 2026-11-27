"""카메라 미리보기 지연 측정(0-5): 백엔드가 JPEG를 보낸 시각 → Chromium이 캔버스에 그린 시각.

실행: .venv/Scripts/python.exe scripts/perf/measure_preview_latency.py [--frames 300] [--fps 30]
- 실제 카메라 대신 1280×720 합성 프레임을 쓴다(촬영 지연은 두 방식에 공통이라 제외).
- 실제 로컬 API(backend.local_api)의 카메라 WebSocket과 인증 절차를 그대로 쓴다.
  측정 페이지의 출처만 앱 전용 출처 대신 임시 HTTP 서버 출처로 허용한다.
결과는 docs/perf/baseline.md에 옮겨 적는다.
"""
from __future__ import annotations

import argparse
import http.server
import socket
import statistics
import sys
import threading
import time
from pathlib import Path

import cv2
import numpy as np
import uvicorn
from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import backend.local_api as local_api  # noqa: E402
from backend.camera_stream import FrameBroadcaster, encode_frame  # noqa: E402
from backend.events import EventHub  # noqa: E402

TOKEN = "measure-token"
JPEG_QUALITY = 80
PAGE = """<!doctype html><canvas id=c width=1280 height=720></canvas><script>
window.latencies = [];
const ctx = document.getElementById('c').getContext('2d');
const ws = new WebSocket('ws://127.0.0.1:%(api_port)d/local/v1/camera');
ws.binaryType = 'arraybuffer';
ws.onopen = () => ws.send(JSON.stringify({token: '%(token)s'}));
ws.onmessage = async (event) => {
  const stamp = new DataView(event.data).getFloat64(0, true);
  const bitmap = await createImageBitmap(new Blob([event.data.slice(8)], {type: 'image/jpeg'}));
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  requestAnimationFrame(() => window.latencies.push(performance.timeOrigin + performance.now() - stamp));
};
</script>"""


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def synthetic_frames(count: int) -> list[bytes]:
    # 실제 카메라 영상처럼 압축이 덜 되도록 잡음을 섞는다(실제 크기에 가깝게, 고정 시드).
    rng = np.random.default_rng(0)
    frames = []
    for index in range(count):
        image = rng.integers(0, 256, (720, 1280, 3), dtype=np.uint8)
        image = cv2.GaussianBlur(image, (0, 0), 1.2)
        cv2.putText(image, f"frame {index}", (80, 360), cv2.FONT_HERSHEY_SIMPLEX, 4, (230, 230, 230), 8)
        ok, jpeg = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, JPEG_QUALITY])
        assert ok
        frames.append(jpeg.tobytes())
    return frames


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--frames", type=int, default=300)
    parser.add_argument("--fps", type=int, default=30)
    args = parser.parse_args()

    api_port, page_port = free_port(), free_port()
    local_api.APP_ORIGIN = f"http://127.0.0.1:{page_port}"  # 측정 페이지 출처만 허용
    broadcaster = FrameBroadcaster()
    app = local_api.create_local_api_app(
        token=TOKEN, port=api_port, hub=EventHub(), snapshot_provider=dict,
        request_shutdown=lambda: None, camera=broadcaster,
    )
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=api_port, log_level="warning"))
    threading.Thread(target=server.run, daemon=True).start()

    page_html = (PAGE % {"api_port": api_port, "token": TOKEN}).encode()

    class PageHandler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(page_html)

        def log_message(self, *_args):
            pass

    page_server = http.server.ThreadingHTTPServer(("127.0.0.1", page_port), PageHandler)
    threading.Thread(target=page_server.serve_forever, daemon=True).start()
    while not server.started:
        time.sleep(0.05)

    frames = synthetic_frames(30)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="chromium")
        page = browser.new_page()
        page.goto(f"http://127.0.0.1:{page_port}/")
        while not broadcaster.has_viewers:
            time.sleep(0.05)
        interval = 1 / args.fps
        for index in range(args.frames):
            broadcaster.publish(encode_frame(frames[index % len(frames)]))
            time.sleep(interval)
        time.sleep(0.5)
        latencies = page.evaluate("window.latencies")
        browser.close()
    server.should_exit = True
    page_server.shutdown()

    received = len(latencies)
    latencies.sort()
    p95 = latencies[int(received * 0.95) - 1]
    print(f"frames sent={args.frames} drawn={received} ({received / args.frames:.0%}) "
          f"jpeg={len(frames[0]) // 1024}KB median={statistics.median(latencies):.1f}ms p95={p95:.1f}ms max={latencies[-1]:.1f}ms")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

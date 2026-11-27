"""앱 공통 파일 로그 설정(.runtime/app.log, 2MB×3 로테이션)."""
from __future__ import annotations

import logging
from logging.handlers import RotatingFileHandler

from project_paths import resolve_project_path

LOG_FORMAT = "%(asctime)s %(levelname)s %(name)s: %(message)s"


def setup_file_logging(*, quiet_loggers: tuple[str, ...] = ()) -> None:
    """루트 로거에 파일 핸들러를 붙인다. 로그 파일을 열 수 없으면 콘솔 로그만 남는다.

    quiet_loggers는 WARNING 이상만 남긴다(프레임마다 DEBUG를 쏟는 라이브러리용).
    """
    try:
        log_path = resolve_project_path(".runtime/app.log")
        log_path.parent.mkdir(parents=True, exist_ok=True)
        handler = RotatingFileHandler(
            str(log_path), maxBytes=2 * 1024 * 1024, backupCount=3, encoding="utf-8"
        )
    except OSError:
        logging.getLogger(__name__).warning("파일 로그를 열지 못했습니다.", exc_info=True)
        return
    handler.setFormatter(logging.Formatter(LOG_FORMAT))
    root_logger = logging.getLogger()
    root_logger.setLevel(logging.DEBUG)
    root_logger.addHandler(handler)
    for name in quiet_loggers:
        logging.getLogger(name).setLevel(logging.WARNING)

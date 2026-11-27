"""백엔드가 띄운 자식 프로세스(위치폼용 Chromium 등)를 백엔드와 함께 끝내기 위한 Windows Job Object."""
from __future__ import annotations

import logging
import sys

logger = logging.getLogger(__name__)

# 핸들이 닫히는 순간 Job의 모든 프로세스(자기 자신 포함)가 종료 코드 0으로 끝난다.
# 파이썬 종료 정리 중 PyHANDLE이 닫히면 원래 종료 코드가 사라지므로, 핸들을 떼어 내(Detach)
# 숫자로만 보관하고 프로세스가 완전히 끝날 때 OS가 닫게 한다.
_job_handle: int | None = None


def join_kill_on_close_job() -> bool:
    """현재 프로세스를 KILL_ON_JOB_CLOSE Job에 넣는다. 성공하면 True.

    프로세스가 어떤 이유로든 끝나면 OS가 핸들을 닫고 같은 Job의 자식도 모두 끝낸다.
    Windows가 아니거나 실패하면 False(자식 정리는 Electron의 트리 종료가 맡는다).
    """
    global _job_handle
    if sys.platform != "win32":
        return False
    if _job_handle is not None:
        return True
    try:
        import win32api
        import win32job

        job = win32job.CreateJobObject(None, "")
        info = win32job.QueryInformationJobObject(job, win32job.JobObjectExtendedLimitInformation)
        info["BasicLimitInformation"]["LimitFlags"] |= win32job.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        win32job.SetInformationJobObject(job, win32job.JobObjectExtendedLimitInformation, info)
        win32job.AssignProcessToJobObject(job, win32api.GetCurrentProcess())
    except Exception:
        logger.warning("Job Object 설정 실패: 백엔드 비정상 종료 시 자식 프로세스가 남을 수 있음", exc_info=True)
        return False
    _job_handle = job.Detach()
    return True

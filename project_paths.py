from __future__ import annotations

import logging
import os
from pathlib import Path
import shutil
import sys

_logger = logging.getLogger(__name__)


DATA_DIR_ENV = "TICKET_AUTO_DATA_DIR"  # 설치본 데이터 폴더 지정(시험용 임시 폴더 등)
APP_DATA_DIR_NAME = "Ticket_AUTO"
# 설치본에서 사용자가 만든 데이터(명단·처리 기록·기기 등록·인증서·설정·로그)가 놓이는 하위 경로
PORTABLE_DATA_ENTRIES = ("Resources", ".runtime", "data.xlsx", "templates", "sound")


def _executable_dir() -> Path:
    return Path(sys.executable).resolve().parent


def _resolve_runtime_root() -> Path:
    """쓰기 가능한 데이터 루트. 설치본은 빌드 폴더 밖(%APPDATA%/Ticket_AUTO)에 둔다.

    빌드 폴더(resources/backend)는 재빌드·업데이트 때 통째로 교체되므로 데이터를 두면 사라진다.
    """
    if not getattr(sys, "frozen", False):
        return Path(__file__).resolve().parent
    override = os.environ.get(DATA_DIR_ENV, "").strip()
    if override:
        return Path(override).expanduser().resolve()
    appdata = os.environ.get("APPDATA", "").strip()
    if appdata:
        return Path(appdata) / APP_DATA_DIR_NAME
    return Path.home() / "AppData" / "Roaming" / APP_DATA_DIR_NAME


def _resolve_bundle_root(exe_dir: Path) -> Path:
    """번들된 읽기 전용 자원(소리·서식) 위치. 설치본은 실행 파일 폴더 기준."""
    if not getattr(sys, "frozen", False):
        return Path(__file__).resolve().parent

    candidates: list[Path] = []
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        candidates.append(Path(meipass))
    candidates.append(exe_dir / "_internal")
    candidates.append(exe_dir)

    for candidate in candidates:
        if (candidate / "Resources").exists():
            return candidate
    return exe_dir


PROJECT_ROOT = _resolve_runtime_root()
BUNDLE_ROOT = _resolve_bundle_root(_executable_dir())
RESOURCE_DATA_DIR = Path("Resources") / "data"
RESOURCE_DATA_FILE = RESOURCE_DATA_DIR / "data.xlsx"
RESOURCE_SOUND_DIR = Path("Resources") / "sound"
LEGACY_DATA_FILE = Path("data.xlsx")
RESOURCE_TEMPLATES_DIR = Path("Resources") / "templates"
RESOURCE_RECEIPT_TEMPLATE_FILE = RESOURCE_TEMPLATES_DIR / "receipt_layout.json"
RESOURCE_PRODUCT_TEMPLATE_FILE = RESOURCE_TEMPLATES_DIR / "product_receipt_layout.json"
RESOURCE_APP_ICON_FILE = Path("Resources") / "app.ico"
LEGACY_TEMPLATES_DIR = Path("templates")
LEGACY_SOUND_DIR = Path("sound")


def _normalize_relative_path(path: str | Path) -> Path:
    target = Path(path)
    if target.is_absolute():
        return target
    if target.parts and target.parts[0] == "templates":
        target = RESOURCE_TEMPLATES_DIR.joinpath(*target.parts[1:])
    return target


def resolve_project_path(path: str | Path) -> Path:
    """Resolve repo-relative paths against the writable runtime root."""
    target = _normalize_relative_path(path)
    if target.is_absolute():
        return target
    return PROJECT_ROOT / target


def resolve_bundle_path(path: str | Path) -> Path:
    """Resolve repo-relative paths against bundled read-only assets."""
    target = _normalize_relative_path(path)
    if target.is_absolute():
        return target
    return BUNDLE_ROOT / target


def resolve_runtime_file_path(path: str | Path) -> Path:
    """Resolve a persisted file path against the writable runtime root when needed."""
    raw = str(path or "").strip()
    if not raw:
        return Path()
    target = Path(raw).expanduser()
    if target.is_absolute():
        return target
    return resolve_project_path(target)


def make_project_relative_path(path: str | Path) -> str:
    """Store project-managed file paths as portable relative paths when possible."""
    raw = str(path or "").strip()
    if not raw:
        return ""

    target = Path(raw).expanduser()
    if not target.is_absolute():
        return target.as_posix()

    try:
        resolved = target.resolve()
    except OSError:
        resolved = target

    candidate_roots: list[Path] = []
    for root in (PROJECT_ROOT, BUNDLE_ROOT):
        try:
            normalized_root = root.resolve()
        except OSError:
            normalized_root = root
        if normalized_root not in candidate_roots:
            candidate_roots.append(normalized_root)

    for root in candidate_roots:
        try:
            return resolved.relative_to(root).as_posix()
        except ValueError:
            continue
    return target.as_posix()


def resolve_managed_data_file_path() -> Path:
    """Return the canonical managed Excel data path used by the app."""
    return resolve_project_path(RESOURCE_DATA_FILE)


def resolve_managed_sound_dir_path() -> Path:
    """Return the canonical managed sound directory used by the app."""
    return resolve_project_path(RESOURCE_SOUND_DIR)


def resolve_managed_templates_dir_path() -> Path:
    """Return the canonical managed template directory path used by the app."""
    return resolve_project_path(RESOURCE_TEMPLATES_DIR)


def resolve_managed_receipt_template_path() -> Path:
    return resolve_project_path(RESOURCE_RECEIPT_TEMPLATE_FILE)


def resolve_managed_product_template_path() -> Path:
    return resolve_project_path(RESOURCE_PRODUCT_TEMPLATE_FILE)


def resolve_app_icon_path() -> Path:
    managed = resolve_project_path(RESOURCE_APP_ICON_FILE)
    if managed.exists():
        return managed
    bundled = resolve_bundle_path(RESOURCE_APP_ICON_FILE)
    if bundled.exists():
        return bundled
    return managed


def _safe_mkdir(path: Path) -> None:
    """디렉토리를 생성하고, 권한 오류 시 명확한 한국어 메시지로 변환한다."""
    try:
        path.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise RuntimeError(
            f"디렉토리를 생성할 수 없습니다: {path}\n"
            f"프로그램을 쓰기 권한이 있는 폴더에서 실행해주세요. (오류: {exc})"
        ) from exc


def _safe_copy2(src: Path, dst: Path) -> bool:
    """파일을 복사하고, 실패 시 경고 로그를 남기고 False를 반환한다."""
    try:
        shutil.copy2(str(src), str(dst))
        return True
    except OSError as exc:
        _logger.warning("파일 복사 실패 src=%s dst=%s error=%s", src, dst, exc)
        return False


def ensure_managed_sound_dir() -> Path:
    """Create the managed sound directory and seed bundled sounds when needed."""
    target_dir = resolve_managed_sound_dir_path()
    try:
        target_dir.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        _logger.warning("사운드 디렉토리 생성 실패 path=%s error=%s", target_dir, exc)
        return target_dir

    legacy_dir = PROJECT_ROOT / LEGACY_SOUND_DIR
    bundled_dir = resolve_bundle_path(RESOURCE_SOUND_DIR)
    source_dirs: list[Path] = []
    if legacy_dir.exists():
        source_dirs.append(legacy_dir)
    if bundled_dir.exists() and bundled_dir != target_dir and bundled_dir not in source_dirs:
        source_dirs.append(bundled_dir)

    for source_dir in source_dirs:
        for source in source_dir.rglob("*"):
            if not source.is_file():
                continue
            relative = source.relative_to(source_dir)
            destination = target_dir / relative
            try:
                destination.parent.mkdir(parents=True, exist_ok=True)
            except OSError:
                continue
            if not destination.exists():
                _safe_copy2(source, destination)
    return target_dir


def ensure_managed_templates_dir() -> Path:
    """Create the managed template directory and migrate legacy templates when needed."""
    target_dir = resolve_managed_templates_dir_path()
    try:
        target_dir.mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        _logger.warning("템플릿 디렉토리 생성 실패 path=%s error=%s", target_dir, exc)
        return target_dir

    legacy_dir = PROJECT_ROOT / LEGACY_TEMPLATES_DIR
    bundled_dir = resolve_bundle_path(RESOURCE_TEMPLATES_DIR)
    source_dirs: list[Path] = []
    if legacy_dir.exists():
        source_dirs.append(legacy_dir)
    if bundled_dir.exists() and bundled_dir != target_dir and bundled_dir not in source_dirs:
        source_dirs.append(bundled_dir)

    for source_dir in source_dirs:
        for source in source_dir.rglob("*"):
            if not source.is_file():
                continue
            relative = source.relative_to(source_dir)
            destination = target_dir / relative
            try:
                destination.parent.mkdir(parents=True, exist_ok=True)
            except OSError:
                continue
            if not destination.exists():
                _safe_copy2(source, destination)
    return target_dir


def ensure_managed_data_file() -> Path:
    """Create the managed data directory and migrate legacy root data.xlsx when needed."""
    target = resolve_managed_data_file_path()
    _safe_mkdir(target.parent)

    legacy = resolve_project_path(LEGACY_DATA_FILE)
    bundled = resolve_bundle_path(RESOURCE_DATA_FILE)
    if not target.exists():
        for src in (legacy, bundled):
            if src.exists() and src != target:
                _safe_copy2(src, target)
                break
    return target


def copy_data_file_to_managed_location(src_path: str | Path) -> Path:
    """Copy a user-selected Excel file into the managed app data location."""
    target = resolve_managed_data_file_path()
    _safe_mkdir(target.parent)

    source = Path(src_path)
    if source.resolve() == target.resolve():
        return target

    try:
        shutil.copy2(str(source), str(target))
    except OSError as exc:
        raise RuntimeError(
            f"데이터 파일을 복사할 수 없습니다: {source}\n"
            f"파일 접근 권한을 확인해주세요. (오류: {exc})"
        ) from exc
    return target


def migrate_portable_data(legacy_root: Path, data_root: Path) -> list[str]:
    """예전 설치본(실행 파일 옆 폴더)에 남은 데이터를 새 데이터 폴더로 한 번 옮겨 복사한다.

    새 폴더에 이미 같은 항목이 있으면 건드리지 않는다(덮어쓰기로 인한 손실 방지). 원본은 지우지 않는다.
    """
    if legacy_root.resolve() == data_root.resolve():
        return []
    copied: list[str] = []
    for name in PORTABLE_DATA_ENTRIES:
        source = legacy_root / name
        target = data_root / name
        if not source.exists() or target.exists():
            continue
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            if source.is_dir():
                shutil.copytree(source, target)
            else:
                shutil.copy2(source, target)
            copied.append(name)
        except OSError as exc:
            _logger.warning("예전 데이터 복사 실패 src=%s dst=%s error=%s", source, target, exc)
    return copied


def migrate_frozen_portable_data() -> list[str]:
    """설치본 시작 시 예전 위치의 데이터를 새 데이터 폴더로 옮긴다. 개발 실행에서는 하지 않는다."""
    if not getattr(sys, "frozen", False):
        return []
    return migrate_portable_data(_executable_dir(), PROJECT_ROOT)

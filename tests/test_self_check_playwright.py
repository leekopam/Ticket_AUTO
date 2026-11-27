"""자가 점검이 headless shell 없이 일반 Chromium으로 실행되는지 확인한다(설치본에서 shell 제거)."""
from __future__ import annotations

import unittest
from unittest import mock

from services.self_check_service import _check_playwright_runtime


class PlaywrightSelfCheckTest(unittest.TestCase):
    def test_launches_bundled_chromium_in_new_headless_mode(self) -> None:
        page = mock.Mock()
        page.title.return_value = "selfcheck"
        browser = mock.Mock()
        browser.new_page.return_value = page
        playwright = mock.MagicMock()
        playwright.__enter__.return_value.chromium.launch.return_value = browser

        with mock.patch("playwright.sync_api.sync_playwright", return_value=playwright):
            result = _check_playwright_runtime()

        self.assertTrue(result.ok)
        playwright.__enter__.return_value.chromium.launch.assert_called_once_with(
            headless=True, channel="chromium"
        )


if __name__ == "__main__":
    unittest.main()

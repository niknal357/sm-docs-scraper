"""Exercise the generated site's search dropdown in Chromium, without a server."""

import shutil
from pathlib import Path
from urllib.parse import unquote, urlsplit

from playwright.sync_api import Route, expect, sync_playwright

SITE = Path("dist/html").resolve()
HOME = "https://docs.test/"
AREA_TRIGGER = HOME + "Game-Script-Environment/Userdata/AreaTrigger.html"


def serve_site(route: Route) -> None:
    path = unquote(urlsplit(route.request.url).path).lstrip("/") or "index.html"
    file = (SITE / path).resolve()
    if file.is_relative_to(SITE) and file.is_file():
        route.fulfill(path=file)
    else:
        route.abort()


def main() -> None:
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=shutil.which("google-chrome") or shutil.which("chromium")
        )
        page = browser.new_page()
        page.route("**/*", serve_site)
        bar = page.locator("#site-search-input")
        options = page.get_by_role("option")

        # Enter during the debounce must not accept the previous prefix's result.
        page.goto(HOME)
        bar.fill("ar")
        expect(options.first).to_contain_text("addArrow")
        bar.press_sequentially("ea")
        bar.press("Enter")
        expect(page).to_have_url(AREA_TRIGGER)

        # A pointer over the list must not override the default or keyboard choice.
        page.goto(HOME)
        bar.fill("area")
        options.nth(1).hover()
        bar.press("Enter")
        expect(page).to_have_url(AREA_TRIGGER)

        page.goto(HOME)
        bar.fill("area")
        second = options.nth(1).get_attribute("href")
        bar.press("ArrowDown")
        bar.press("ArrowDown")
        options.first.hover()
        bar.press("Enter")
        expect(page).to_have_url(second)

        page.goto(HOME)
        bar.fill("area")
        options.nth(1).click()
        expect(page).to_have_url(second)

        # Enter while Pagefind is loading should wait for the combined results.
        page.goto(HOME)
        pending = []
        page.route("**/pagefind.js", lambda route: pending.append(route), times=1)
        with page.expect_request("**/pagefind.js"):
            bar.fill("area")
        bar.press("Enter")
        serve_site(pending.pop())
        expect(page).to_have_url(AREA_TRIGGER)

        # Hold the search index until after Enter and Escape.
        page.goto(HOME)
        page.route("**/search-symbols.json", lambda route: pending.append(route), times=1)
        with page.expect_request("**/search-symbols.json"):
            bar.fill("area")
        bar.press("Enter")
        bar.press("Escape")
        serve_site(pending.pop())
        expect(page.locator("#search-popover")).to_be_hidden()
        bar.fill("raycast")
        expect(options.first).to_contain_text("raycast")
        expect(page).to_have_url(HOME)

        bar.fill("zznomatchxyz")
        bar.press("Enter")
        expect(page).to_have_url(HOME + "search.html?q=zznomatchxyz")
        browser.close()


if __name__ == "__main__":
    main()

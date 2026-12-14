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

        # Enter must not accept the previous prefix's result.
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

        # Strong symbols are usable even if Pagefind never finishes.
        page.goto(HOME)
        pending = []
        page.route("**/pagefind.js", lambda route: pending.append(route), times=1)
        with page.expect_request("**/pagefind.js"):
            bar.fill("area")
        expect(options.first).to_have_attribute("href", AREA_TRIGGER)
        bar.press("Enter")
        expect(page).to_have_url(AREA_TRIGGER)
        pending.pop().abort()

        # Appending documentation must preserve the selected symbol.
        page.goto(HOME)
        page.route("**/pagefind.js", lambda route: pending.append(route), times=1)
        with page.expect_request("**/pagefind.js"):
            bar.fill("local player")
        bar.press("ArrowDown")
        bar.press("ArrowDown")
        selected = options.nth(1).get_attribute("href")
        serve_site(pending.pop())
        expect(page.locator("#search-see-all")).to_be_visible()
        expect(options.nth(1)).to_have_attribute("aria-selected", "true")
        bar.press("Enter")
        expect(page).to_have_url(selected)

        # A prose match can rank ahead of a weak symbol. Enter must wait for it.
        page.goto(HOME + "search.html?q=collision+filter")
        first_result = page.locator("#search-page-results .search-result-link").first
        expected = first_result.get_attribute("href")
        page.goto(HOME)
        page.route("**/pagefind.js", lambda route: pending.append(route), times=1)
        with page.expect_request("**/pagefind.js"):
            bar.fill("collision filter")
        expect(options).to_have_count(0)
        bar.press("Enter")
        serve_site(pending.pop())
        expect(page).to_have_url(expected)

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

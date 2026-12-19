"""Drive from the normal player page, without the debug interface."""
import os
from playwright.sync_api import sync_playwright

url = os.environ.get("APEX_URL", "http://127.0.0.1:5173/")
driving = 'Number(document.querySelector("#speed").textContent) > 50'
errors = []

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel=os.environ.get("CHROME_CHANNEL"),
                                 args=["--enable-unsafe-swiftshader"])

    def setup(touch=False):
        size = {"width": 844, "height": 390} if touch else {"width": 1440, "height": 800}
        page = browser.new_page(viewport=size, has_touch=touch)
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
        page.set_default_timeout(25000)
        page.goto(url)
        page.wait_for_selector("#boot", state="detached")
        return page

    page = setup()
    page.keyboard.press("ArrowDown")
    page.keyboard.press("Enter")
    page.keyboard.down("w")
    page.wait_for_function(driving)
    page.keyboard.press("Escape")
    page.wait_for_selector("#pause:visible")
    page.close()

    page = setup(touch=True)
    page.locator("[data-a=circuit]").tap()
    page.wait_for_selector("[data-key=KeyW]:visible")
    session = page.context.new_cdp_session(page)

    def press(*keys):
        points = []
        for i, key in enumerate(keys):
            box = page.locator(f"[data-key={key}]").bounding_box()
            points.append({"id": i, "x": round(box["x"] + box["width"] / 2),
                           "y": round(box["y"] + box["height"] / 2)})
        session.send("Input.dispatchTouchEvent",
                     {"type": "touchStart" if points else "touchEnd", "touchPoints": points})

    press("KeyW")
    page.wait_for_function(driving)
    press("KeyW", "ShiftLeft")
    page.wait_for_selector("#hud.boosting")
    press()
    page.wait_for_selector("#hud:not(.boosting)")
    page.locator("[data-a=pause]").tap()
    page.wait_for_selector("#pause:visible")
    page.close()

    page = setup()
    page.evaluate("""() => {
        window.testPad = {connected: true, axes: [0,0],
            buttons: Array.from({length:16}, () => ({value:0, pressed:false}))};
        navigator.getGamepads = () => [window.testPad];
    }""")
    page.evaluate("testPad.axes[1] = 1")
    page.wait_for_selector(".mode.active[data-a=roam]")
    page.evaluate("testPad.axes[1] = 0; testPad.buttons[0].pressed = true")
    page.wait_for_selector("#hud:visible")
    page.evaluate("testPad.buttons[0].pressed = false; testPad.buttons[7].value = 1")
    page.wait_for_function(driving)
    page.evaluate("testPad.buttons[9].pressed = true")
    page.wait_for_selector("#pause:visible")
    browser.close()
    assert not errors, errors
    print("Passed keyboard, simulated multi-touch and emulated gamepad driving")

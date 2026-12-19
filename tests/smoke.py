"""Exercise the actual WebGL client against a running dev or preview server."""
import os
from playwright.sync_api import sync_playwright

url = os.environ.get("APEX_URL", "http://127.0.0.1:5173/")
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True, channel=os.environ.get("CHROME_CHANNEL"),
                                         args=["--enable-unsafe-swiftshader"])
    page = browser.new_page(viewport={"width": 1120, "height": 640})
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" or "GL_INVALID" in msg.text else None)
    page.set_default_timeout(25000)

    def open_game():
        page.goto(url+"?debug")
        page.wait_for_load_state("networkidle")
        page.wait_for_function("!!window.__apex")
        page.wait_for_selector("#boot", state="detached")

    def click(action):
        page.locator(f'[data-a="{action}"]:visible').click()

    def visible(name):
        page.locator("#"+name).wait_for(state="visible")

    key = page.keyboard
    run = page.evaluate
    open_game()
    visible("menu")
    click("controls")
    key.press("Escape")
    click("settings")
    click("apply")
    click("garage")
    visible("garage")
    for _ in range(6):
        click("next")
        page.wait_for_timeout(65)
    click("prev")
    click("choose")
    chosen = run("__apex.racers.playerSpecId")
    open_game()
    assert chosen == run("__apex.racers.playerSpecId") and chosen != "mrage"
    # A stationary cursor over Garage must not undo the keyboard selection.
    click("garage")
    key.press("Enter")
    visible("menu")
    page.wait_for_timeout(120)
    assert page.locator(".mode.active").get_attribute("data-a") == "career"
    page.locator('[data-a="pursuit"]').focus()
    key.press("ArrowUp")
    key.press("Enter")
    visible("hud")
    assert run("__apex.race.mode") == "circuit"
    assert not page.is_visible("#menu")
    key.down("w")
    page.wait_for_function("__apex.racers.player.vehicle.st.speed > 10")
    key.down("Shift")
    page.wait_for_function("__apex.racers.player.vehicle.st.nitroActive")
    key.up("Shift")
    key.press("c")
    key.down("q")
    page.wait_for_timeout(120)
    key.up("q")
    key.up("w")
    key.press("r")
    page.wait_for_function("Math.abs(__apex.racers.player.vehicle.st.speed)<1")
    key.press("Escape")
    visible("pause")
    frozen = run("__apex.race.time")
    page.wait_for_timeout(160)
    assert frozen == run("__apex.race.time")
    click("resume")
    visible("hud")
    key.press("Escape")
    visible("pause")
    click("restart")
    page.wait_for_function("__apex.race.state === 1")
    key.press("Escape")
    visible("pause")
    click("menu")
    visible("menu")

    # Run the full physics loop at a fixed timestep, using the rival controller
    # as a test driver. No placement or checkpoint changes during these runs.
    simulate = """({mode,park})=>{
      const {ctx:c,race:r,racers:rs,traffic,police}=__apex;
      r.start(c,mode,3);
      const a=rs.player, dt=1/120;
      let block=false, ghost=false;
      for(let i=0;i<48000 && r.state!==4;i++){

        if(r.racing && !park){
          a.aiThink(dt,c.track,a,traffic,rs.list,false);
          Object.assign(c.input.state,a.vehicle.input,{steer:-a.vehicle.input.steer});
        }else Object.assign(c.input.state,{throttle:0,brake:0,steer:0,nitro:false,handbrake:false});
        __apex.advance(dt);
        block ||= !!police.blocks.warning;
        ghost ||= !!r.ghost.visual;
      }
      return {state:r.state,time:r.time,lap:a.vehicle.lap,busted:police.busted,
              results:r.results.length,block,ghost};
    }"""
    for mode, parked in [("circuit",False),("pursuit",True),("pursuit",False),("trial",False),("trial",False)]:
        if mode=="trial" and run("!!localStorage.getItem('apex.ghost.1')"):
            open_game()
            check_ghost = True
        else:
            check_ghost = False
        result = run(simulate, {"mode":mode,"park":parked})
        print(mode, result, flush=True)
        assert result["state"] == 4 and result["busted"] == parked
        assert result["results"] == (6 if mode=="circuit" else 1)
        if not parked:
            assert result["lap"] == (4 if mode=="circuit" else 2)
            assert result["block"] == (mode=="pursuit")
        if check_ghost:
            assert result["ghost"]
        visible("results")
        click("menu")
        visible("menu")

    assert run("__apex.render.rung")=="hdr"
    assert not errors, errors
    browser.close()
    print("Passed menu, controls, car selection, driving, pause, restart, results, pursuit and ghost checks")

"""Check garage appearance, engine output and the on-road vehicle in Chrome."""
import os
from playwright.sync_api import sync_playwright

url = os.environ.get("APEX_URL", "http://127.0.0.1:5173/")
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True, channel=os.environ.get("CHROME_CHANNEL"),
                                         args=["--enable-unsafe-swiftshader"])
    page = browser.new_page(viewport={"width": 1280, "height": 720})
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" or "GL_INVALID" in msg.text else None)
    page.set_default_timeout(25000)
    run, wait, key = page.evaluate, page.wait_for_function, page.keyboard

    def open_game():
        page.goto(url + "?debug")
        page.wait_for_load_state("networkidle")
        wait("!!window.__apex")
        page.wait_for_selector("#boot", state="detached")

    def click(selector):
        page.locator(selector).click()

    def tab(i):
        click(f'#garage [data-tab="{i}"]')

    def part(name, value):
        selector = f'[data-part="{name}"][data-value="{value}"]'
        click(selector)
        assert page.locator(selector).get_attribute("aria-pressed") == 'true'

    def choose_color(field, color):
        page.locator(f'#garage input[name="{field}"]').evaluate("""(e,value)=>{
          e.value=value; e.dispatchEvent(new Event('change',{bubbles:true}))
        }""", color)

    open_game()
    click('[data-a="garage"]')
    wait("__apex.audio.preview && __apex.audio.actx.state==='running'")
    assert run('document.querySelectorAll("#rpm").length') == 1
    run("""() => {
      const a=__apex.audio;
      window.meter=a.actx.createAnalyser();
      meter.fftSize=4096;
      meter.smoothingTimeConstant=0;
      a.engineBus.connect(meter)
    }""")
    sounds, peaks = set(), set()
    for i in range(6):
        wait("__apex.audio.rev < .05 && __apex.audio.playerEngine.type === __apex.audio.preview.sound")
        idle, sound = run("[__apex.audio.rpm, __apex.audio.playerEngine.type]")
        assert 650 < idle < 1500
        sounds.add(sound)
        if i == 0:
            page.locator("#rev").hover()
            page.mouse.down()
        else:
            key.down("r")
        wait("__apex.audio.rev > .92")
        # Chrome can start the audio clock after the first animation frames.
        # Sample a full buffer at high revs, allowing for a cold audio device.
        rpm, signal, peak = wait("""() => {
          if (__apex.audio.rev < .92) return false;
          const wave=new Float32Array(meter.fftSize);
          meter.getFloatTimeDomainData(wave);
          const signal = Math.max(...wave)-Math.min(...wave);
          if (signal <= 0.02) return false;
          const spec=new Float32Array(meter.frequencyBinCount);
          meter.getFloatFrequencyData(spec);
          return [__apex.audio.rpm,signal,spec.indexOf(Math.max(...spec))]
        }""", timeout=5000).json_value()
        assert signal > 0.02 and 5800 < rpm <= 9100, (sound, rpm, signal)
        peaks.add(peak)
        if i == 0:
            page.mouse.move(640, 300)
            page.mouse.up()
        else:
            key.up("r")
        wait("__apex.audio.rev < .65")
        print(sound, idle, rpm, "peak bin", peak, flush=True)
        click('#garage [data-a="next"]')
        wait("document.getElementById('model').textContent===__apex.audio.preview.name")
    assert len(sounds) == 6 and len(peaks) >= 4

    # Change every family of parts, including both free-form colors.
    part('paint', '#ff4820')
    choose_color('paint', '#2b68d9')
    part('finish', 2)
    tab(1)
    part('vinyl', 3)
    choose_color('ink', '#edfaef')
    tab(2)
    part('kit', 2)
    tab(3)
    part('rim', 4)
    part('alloy', 2)
    tab(4)
    part('spoiler', 4)
    spec = dict(paint='#2b68d9', ink='#edfaef', kit=2, rim=4, alloy=2, vinyl=3, spoiler=4, finish=2)
    assert run("JSON.parse(localStorage.getItem('apex.custom.1.mrage'))") == spec
    click('#reset-car')
    assert run("JSON.parse(localStorage.getItem('apex.custom.1.mrage')).kit") == 0
    click('#undo')
    assert run("JSON.parse(localStorage.getItem('apex.custom.1.mrage'))") == spec
    key.press('ArrowRight')
    tab(0)
    part('paint', '#83ca46')
    key.press('ArrowLeft')
    tab(2)
    assert page.locator('[data-part="kit"][aria-pressed=true]').get_attribute("data-value") == '2'
    click('#garage [data-a="choose"]')
    wait("!__apex.audio.preview")
    assert run("__apex.racers.player.visual.look") == spec
    open_game()
    assert run("__apex.racers.player.visual.look") == spec
    click('[data-a="roam"]')
    wait("__apex.ctx.track.open && __apex.race.racing")
    key.down('w')
    wait("__apex.racers.player.vehicle.st.speed > 5")
    key.up('w')
    actual = run("""()=>{
        const {audio,racers:{player:{visual:v}}}=__apex;
        return [v.look, v.paint.map.image.width, v.steerPivots[1].position.x,
                v.spinGroups[0].children[0].children[3].material.color.getHexString(),
                audio.playerEngine.type,document.getElementById('rpm').style.strokeDasharray]
    }""")
    assert actual[:2] == [spec, 2048] and actual[2] > .9
    assert actual[3:5] == ['ba8953', 'i6t'] and actual[5], actual

    open_game()
    click('[data-a="garage"]')
    for width, height in [(390, 844), (667, 375), (844, 390), (1440, 900)]:
        page.set_viewport_size({"width": width, "height": height})
        for i in range(6):
            tab(i)
            assert run("""() => Array.from(document.querySelectorAll('#garage button, #garage input')).every(b=>{
              const {left,top,right,bottom}=b.getBoundingClientRect();
              return !b.offsetWidth||(left>=0 && right<=innerWidth && top>=0 && bottom<=innerHeight)
            })"""), (width, height, i)
    key.press("Escape")
    wait("!__apex.audio.preview")
    assert not errors, errors
    print("Passed six engine and RPM checks, edits, undo, persistence, city car and adaptive layout")
    browser.close()

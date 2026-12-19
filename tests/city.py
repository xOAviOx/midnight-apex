"""Exercise free roam, career UI and all events through the production simulation."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

driver = Path(__file__).with_name('career-driver.js').read_text()
url = os.environ.get('APEX_URL', 'http://127.0.0.1:5173/')
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True, channel=os.getenv('CHROME_CHANNEL'),
                                         args=['--enable-unsafe-swiftshader'])
    page = browser.new_page(viewport={'width': 1280, 'height': 720})
    page.set_default_timeout(12000)
    errors = []
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
    run = page.evaluate
    key = page.keyboard

    def open_game():
        page.goto(url+'?debug')
        page.wait_for_selector('#boot', state='detached')

    def click(selector):
        page.locator(selector+':visible').first.click()

    def visible(selector):
        page.wait_for_selector(selector+':visible')

    open_game()
    click('[data-a=roam]')
    visible('#hud')
    key.press('m')
    visible('#board')
    assert page.locator('.job:disabled').count() == 11
    page.locator('#fullmap').click(position={'x': 94, 'y': 95})
    click('#go-city')
    visible('#hud')
    assert run('__apex.career.directions.length') > 0
    key.press('h')
    page.wait_for_function('__apex.police.units.some(u=>u.active)')
    run("""()=>{for(let j=0;j<1200&&__apex.police.heat;j++)__apex.advance(1/120)}""")
    assert run('__apex.police.heat===0 && __apex.career.message.includes("Busted")')
    key.press('Escape')
    visible('#pause')
    click('[data-a=menu]')
    click('[data-a=career]')
    visible('#board')
    assert run('__apex.career.count') == 0
    for idx in range(12):
        assert int(page.locator('.job.on').get_attribute('data-city')) == idx
        click('#go-city')
        for attempt in range(5):
            visible('#hud')
            result = run(driver, {'cap': 300})
            print(idx+1, result['status'], result['t'], 's', result['respawns'], 'resets', flush=True)
            visible('#results')
            if result['won']:
                break
            if attempt < 4:
                click('[data-a=restart]')
        assert result['won'], result
        assert run('__apex.career.count') == idx+1
        if idx == 11:
            assert page.locator('#outcome').inner_text().lower() == 'champion'
        click('[data-a=continue]')
        visible('#board')
        click('[data-city=tune]')
        for upgrade in ('engine','grip','boost'):
            button = page.locator('[data-city=buy-'+upgrade+']')
            if button.is_enabled():
                button.click()
        click('[data-city=events]')
    profile = run('__apex.career.data')
    assert profile['tune'] == {'engine':3, 'grip':3, 'boost':3}
    open_game()
    assert run('__apex.career.data') == profile
    click('[data-a=career]')
    visible('#board')
    assert page.locator('.job:disabled').count() == 0
    click('[data-city=close]')
    visible('#hud')
    key.press('Escape')
    click('[data-a=menu]')
    click('[data-a=circuit]')
    visible('#hud')
    assert run('!__apex.ctx.track.open && __apex.racers.list.length===6')
    assert not errors, errors
    browser.close()
    print('Passed GPS, arrest, campaign, workshop, persistence and circuit transition')

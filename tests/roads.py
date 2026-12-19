"""Test the drivable network, bridge separation, traffic and steering in Chrome."""
import os
from playwright.sync_api import sync_playwright

url = os.environ.get('APEX_URL', 'http://127.0.0.1:5173/')
with sync_playwright() as pw:
    browser = pw.chromium.launch(headless=True, channel=os.getenv('CHROME_CHANNEL'),
                                 args=['--enable-unsafe-swiftshader'])
    page = browser.new_page(viewport={'width': 1280, 'height': 720})
    errors = []
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.goto(url+'?debug&quality=high')
    page.wait_for_selector('#boot', state='detached')
    page.locator('[data-a=settings]:visible').click()
    knob = page.locator('#steering')
    assert knob.input_value() == '125'
    knob.press('ArrowRight')
    assert knob.input_value() == '130'
    page.reload()
    page.wait_for_selector('#boot', state='detached')
    assert page.evaluate('__apex.ctx.settings.steering') == 130
    page.locator('[data-a=settings]:visible').click()
    knob.press('ArrowLeft')
    page.locator('[data-a=apply]').click()
    page.locator('[data-a=roam]').click()
    page.wait_for_selector('#hud:visible')
    page.keyboard.press('m')
    page.wait_for_selector('#board:visible')
    page.keyboard.press('m')
    page.keyboard.down('w')
    page.wait_for_function('__apex.racers.player.vehicle.st.speed>5', timeout=5000)
    page.keyboard.up('w')
    result = page.evaluate("""()=>{
      const {ctx:c, streets:s, racers, traffic, advance, police, race}=__apex;
      const driver=racers.player, v=driver.vehicle;
      const place=(p,yaw)=>v.placeAt(v.position.clone().set(p.x,p.y+.52,p.z),yaw);
      const checks={};
      // Keep real junction traffic running long enough to observe stop and go.
      place({x:-3,y:0,z:-134},0);
      let outside=0, moving=0, waiting=0;
      for(let t=0;t<120*40;t++){
        advance(1/120);
        if(t%60)continue;
        let driving=0,idle=0;
        for(const o of traffic.cars){
          if(!o.active||o.knocked)continue;
          if(o.speed>2)driving++;
          if(o.speed<1)idle++;
          const q=s.closestRoad(o.pos.x,o.pos.z,o.pos.y,true);
          outside=Math.max(outside,q.gap);
        }
        moving=Math.max(moving,driving);
        waiting=Math.max(waiting,idle);
      }
      Object.assign(checks,{outside,moving,waiting});
      traffic.cars=[];
      police.release();
      police.immunity=1e6;
      const turn=(speed,knob)=>{
        place({x:0,y:0,z:-30},0);
        v.sensitivity=knob;
        v.velocity.set(0,0,speed);
        const i=c.input;
        i.state.steer=0;i.touch('KeyA',true);
        for(let j=0;j<12;j++){
          i.update(1/60);driver.setPlayerInput(i.state);v.step(1/60,c.track);
        }
        i.touch('KeyA',false);
        return v.yaw*180/Math.PI;
      };
      checks.steering=[turn(23,.75),turn(23,1.25),turn(23,1.65),turn(68,1.25)];
      let crossings=0,errors=[],tours=0;
      for(const e of s.network){
        if(e.kind!=='flyover'&&e.kind!=='cut')continue;
        for(const dir of [1,-1]){
          const start=dir===1?e.a:e.b;
          const a=s.depart(e,start,0),b=s.junction(s.peer(e,start));
          if(s.route(a,b).length<3)errors.push(['route',start]);
          place(a,Math.atan2(a.tx,a.tz));
          // No pose edits or vehicle resets while traversing each road.
          let travelled=0, deviation=0, vertical=0;
          for(let n=0;n<120*55 && s.distance(v.position,b)>8;n++){
            const p=v.position, q=s.closestRoad(p.x,p.z,p.y);
            if(q.e===e)travelled=dir===1?q.s:e.length-q.s;
            const goal=s.depart(e,start,travelled+13);
            const error=Math.atan2(goal.x-p.x,goal.z-p.z)-v.yaw;
            const cmd=4*Math.atan2(Math.sin(error),Math.cos(error))/Math.max(.45,v.steeringRate(Math.abs(v.st.speed)));
            const speed=e.kind==='cut'?22:36;
            Object.assign(c.input.state,{steer:-Math.max(-1,Math.min(1,cmd)),
               throttle:v.st.speed<speed?1:0, brake:v.st.speed>speed+2?.3:0});
            advance(1/120);
            const center=s.depart(e,start,travelled);
            deviation=Math.max(deviation,s.distance(center,p));
            vertical=Math.max(vertical,Math.abs(p.y-center.y-.52));
          }
          if(s.distance(v.position,b)>8||deviation>4||vertical>1.4)
            errors.push([e.a,e.b,dir,travelled,deviation,vertical]);
          tours++;
        }
        if(e.kind==='flyover'){
          // Check both levels at every street crossing, including a manual reset.
          for(const p of e.points){
            const q=s.closestRoad(p.x,p.z,undefined,true,e);
            const base=s.terrain(p.x,p.z);
            if(q.dist>=3||p.y-base<7)continue;
            for(const y of [base,p.y]){
              place({...p,y},0);
              if(Math.abs(c.track.groundAt(v.position,0)-y)>.2)errors.push(['probe',p.s,y]);
              v.respawnToTrack(c.track);
              if(Math.abs(v.position.y-.52-y)>1.9)errors.push(['respawn',p.s,y]);
            }
            crossings++;
          }
        }
      }
      return {...checks,tours,crossings,errors,km:s.roadKm};
    }""")
    print(result, flush=True)
    a, b, high, fast = result['steering']
    assert a < b < high and 10 < b < 16 and 3 < fast < b
    assert result['moving'] >= 40 and result['waiting'] >= 2 and result['outside'] < 1
    assert result['tours'] == 44 and result['crossings'] >= 10
    assert not errors and not result['errors'], errors
    browser.close()

"""Deliberately collide at speed, including between vehicles with different headings."""
import os
from playwright.sync_api import sync_playwright

url = os.environ.get('APEX_URL', 'http://127.0.0.1:5173/')
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(headless=True, channel=os.getenv('CHROME_CHANNEL'),
                                         args=['--enable-unsafe-swiftshader'])
    page = browser.new_page(viewport={'width': 1280, 'height': 720})
    errors = []
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
    page.goto(url+'?debug')
    page.wait_for_selector('#boot', state='detached')
    page.locator('[data-a=roam]').click()
    page.wait_for_selector('#hud:visible')
    # Set initial conditions only. Sample contacts after each production physics tick.
    result = page.evaluate("""() => {
      const {ctx:c,racers:rs,race,traffic,police,advance,career:k}=__apex;
      const car=rs.player.vehicle;
      const reports=[];
      const cases=['traffic head-on','stopped wreck','cross traffic','rival','police','glancing hit','wall','pileup'];
      function penetration(a,b) {
        const axis=q=>[[Math.sin(q.yaw),Math.cos(q.yaw)],[Math.cos(q.yaw),-Math.sin(q.yaw)]];
        const reach=(q,x,z)=>q.hw*Math.abs(x*Math.cos(q.yaw)-z*Math.sin(q.yaw))+
                               q.hl*Math.abs(x*Math.sin(q.yaw)+z*Math.cos(q.yaw));
        return Math.min(...[...axis(a),...axis(b)].map(([x,z])=>
          reach(a,x,z)+reach(b,x,z)-Math.abs(x*(b.p.x-a.p.x)+z*(b.p.z-a.p.z))));
      }
      for(const name of cases){
        k.data.best=[40]; k.begin(c,1);race.state=2;
        const rival=rs.list[1].vehicle;
        rs.list=rs.list.slice(0,name==='rival'?2:1);
        const cars=traffic.cars.slice();
        traffic.cars=[];
        if(name==='police'){
          police.startChase();advance(1/120);
        }
        const x=0,z=130,wall=name==='wall';
        const pose=(v,x,z,yaw,speed)=>{
          v.placeAt(v.position.clone().set(x,.52,z),yaw);
          v.velocity.set(speed*Math.sin(yaw),0,speed*Math.cos(yaw));v.st.speed=speed;
        };
        pose(car,x,wall?0:z-11,wall?Math.PI/2:0,108);
        const track=[()=>({p:car.position,yaw:car.yaw,hw:1.075,hl:2.49})];
        if(name==='rival'||name==='police'){
          const unit=name==='rival'?rival:police.units.find(o=>o.active).vehicle;
          pose(unit,x,z+11,Math.PI,98);
          track.push(()=>({p:unit.position,yaw:unit.yaw,hw:1.065,hl:2.385}));
        }else if(!wall){
          const cross=name==='cross traffic', head=name==='traffic head-on';
          const count=name==='pileup'?4:1;
          for(let i=0;i<count;i++){
            const t=cars[i];traffic.cars.push(t);
            t.active=t.group.visible=true;t.knocked=!cross&&!head;t.ktime=3;t.kspin=0;
            t.pos.set(cross?-11:name==='glancing hit'?1.75:0,0,z+(head?11:4.64*i));
            t.yaw=cross?Math.PI/2:Math.PI;t.speed=head||cross?106:0;
            t.kvel.set(t.speed*Math.sin(t.yaw),0,t.speed*Math.cos(t.yaw));
            track.push(()=>({p:t.pos,yaw:t.yaw,hw:.995,hl:2.265}));
          }
        }
        let peak=0,overlap=0,maxX=0;
        for(let i=0;i<76;i++){
          advance(1/120);
          const all=track.map(f=>f());
          for(let j=0;j<all.length;j++){
            for(let k=0;k<j;k++)overlap=Math.max(overlap,penetration(all[j],all[k]));
          }
          maxX=Math.max(maxX,car.position.x);
          peak=Math.max(peak,car.st.impact);
        }
        reports.push({name,peak,overlap,maxX,speed:car.st.speed});
        traffic.cars=cars;
      }
      return reports;
    }""")
    for item in result:
        print(item)
        assert item['peak'] > 1 and item['overlap'] < .025
        if item['name'] == 'wall':
            assert item['maxX'] < 8.2
        if item['name'] in ('traffic head-on', 'rival', 'police'):
            assert item['speed'] < 15
    assert not errors, errors
    browser.close()

({ cap }) => {
  const { ctx: c, career: k, race, police, racers, advance } = __apex;
  const player = racers.player,
    v = player.vehicle,
    m = k.active;
  let pp = [],
    g = 0,
    slow = 0,
    wall = 0,
    hit = 0,
    exit = '';
  const remove = c.bus.on('collide-wall', () => wall++);
  const release = c.bus.on('collide-traffic', () => hit++);
  let path = [];
  let i = 0,
    respawns = 0;
  // No direct changes to velocities, positions, checkpoints or race state.
  for (; i < cap * 120 && race.state !== 4; i++) {
    const p = v.position;
    if (race.racing) {
      let q = k.path[k.index];
      if (!q) break;
      let next = k.path[k.index + 1];
      const bay = m.name === 'Harbor rush' && k.index > 2;
      const chase = m.kind === 'Escape';
      const speed = v.st.speed;
      const range = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
      const dist = range(p, q);
      if (!path.length || g !== k.index || i % 8 === 0) path = __apex.streets.route(p, q);
      const aim = path.find((b) => range(p, b) > Math.max(10, speed * 0.44)) || q;
      const heading = (a, b) => Math.atan2(b.x - a.x, b.z - a.z);
      let angle = heading(p, aim) - v.yaw;
      angle = Math.atan2(Math.sin(angle), Math.cos(angle));
      let target = next ? Math.min(74, Math.sqrt(111 + Math.max(0, dist - 14) * 32)) : 84;
      for (let j = 1; j < path.length - 1 && j < 12; j++) {
        const a = path[j - 1],
          b = path[j],
          c = path[j + 1];
        const bend = Math.abs(
          Math.atan2(Math.sin(heading(b, c) - heading(a, b)), Math.cos(heading(b, c) - heading(a, b))),
        );
        const cap = bend > 0.48 ? 10 : Math.sqrt((29 * range(a, b)) / Math.max(0.001, bend));
        target = Math.min(target, Math.sqrt(cap * cap + 32 * Math.max(0, range(b, p) - 15)));
      }
      if (!next && m.kind === 'Speed trap' && dist < 160) target = 88;
      if (Math.abs(angle) > 0.52) target = 10;
      if (Math.abs(angle) > 0.92) target = 7;
      if (Math.abs(speed) < 1 && target > 5) slow++;
      else slow = 0;
      if (slow > 280 && !chase) {
        v.respawnToTrack(c.track);
        respawns++;
        slow = 0;
      }
      const ratio = Math.max(0.3, v.steeringRate(Math.abs(speed)));
      const steer = Math.max(-1, Math.min(1, (4 * angle) / ratio));
      Object.assign(c.input.state, {
        steer: -steer,
        throttle: Math.min(1, Math.max(0, target - speed)),
        brake: Math.min(1, Math.max(0, speed - target)),
        nitro: (bay ? target > 50 : !next || dist > 260 || chase) && speed > 18 && target > speed + 9,
        handbrake: false,
      });
      if (k.index !== g) {
        pp.push([k.index, Math.round(race.time), Math.round(speed)]);
        g = k.index;
      }
    }
    advance(1 / 120);
  }
  release();
  remove();
  Object.assign(c.input.state, { steer: 0, throttle: 0, brake: 0, nitro: false });
  const status = (r) => [
    Math.round(r.position.x),
    Math.round(r.position.z),
    Math.round(r.vehicle.st.speed),
    Math.round(r.vehicle.yaw * 57.3),
  ];
  return {
    won: k.cleared,
    status: k.result || exit || 'timeout',
    t: Math.round(race.time * 10) / 10,
    hit,
    wall,
    respawns,
    player: status(player),
    gates: pp,
    op: racers.list.slice(1).map((r) => [k.ai.get(r), ...status(r)]),
  };
};

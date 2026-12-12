export interface Spring {
  paint(): void;
  /** Heads for `target`: at once if `instant`, and thrown at `velocity`, in its units a second, where a drag let go of it. */
  set(target: number, instant?: boolean, velocity?: number): void;
  /** Sets how hard it pulls and how fast it may go, in its units a second, unless `limit` is left out. */
  tune(stiffness: number, damping: number, limit?: number): void;
  stop(): void;
}

interface State {
  value: number;
  target: number;
  velocity: number;
  stiffness: number;
  damping: number;
  limit: number;
  paint: (value: number) => void;
}

const moving = new Set<State>();

// When a spring last moved or was set moving. One that's had no frame
// since, as on a page that isn't shown, isn't moving anything.
let stirred = -Infinity;

/** Whether any spring is in flight: something on the page is moving. */
export const springing = (): boolean => moving.size > 0 && within(stirred, 250);

/** Whether `since`, a time by the clock, was less than `span` milliseconds ago. A clock set back counts as long ago. */
export function within(since: number, span: number): boolean {
  const ago = Date.now() - since;
  return ago >= 0 && ago < span;
}

/** How fast a pointer is moving, for throwing a spring it lets go of. */
export interface Speed {
  /** Notes where the pointer is, in the spring's units, now. */
  sample(position: number): void;
  /** Its speed in units a second, or 0 if it had rested before now. */
  read(): number;
}

/**
 * Follows a pointer's speed. A drag let go of while still moving throws its
 * spring at this speed, so what it moved carries past where it was dropped
 * and settles back into place.
 */
export function createSpeed(): Speed {
  let at = 0;
  let from = 0;
  let speed = 0;
  return {
    sample(position) {
      const now = performance.now();
      const dt = now - at;
      // A sample long after the last is a pointer that rested, not one moving
      // slowly: the speed starts again, from nothing.
      if (dt > 0 && dt < 64) speed += 0.4 * (((position - from) / dt) * 1000 - speed);
      else if (dt >= 64) speed = 0;
      at = now;
      from = position;
    },
    read: () => (performance.now() - at < 80 ? speed : 0),
  };
}
let frame = 0;
let last = 0;

function advance(s: State, dt: number): void {
  const from = s.value;
  const x = s.value - s.target;
  const v = s.velocity;
  const half = s.damping / 2;
  const discriminant = half * half - s.stiffness;

  if (Math.abs(discriminant) < 1e-4) {
    const decay = Math.exp(-half * dt);
    const b = v + half * x;
    s.value = s.target + decay * (x + b * dt);
    s.velocity = decay * (v - half * b * dt);
  } else if (discriminant > 0) {
    const root = Math.sqrt(discriminant);
    const r1 = -half + root;
    const r2 = -half - root;
    const a = (v - r2 * x) / (r1 - r2);
    const b = x - a;
    s.value = s.target + a * Math.exp(r1 * dt) + b * Math.exp(r2 * dt);
    s.velocity = a * r1 * Math.exp(r1 * dt) + b * r2 * Math.exp(r2 * dt);
  } else {
    const omega = Math.sqrt(-discriminant);
    const decay = Math.exp(-half * dt);
    const cos = Math.cos(omega * dt);
    const sin = Math.sin(omega * dt);
    s.value = s.target + decay * (x * cos + ((v + half * x) / omega) * sin);
    s.velocity = decay * (v * cos - ((half * v + s.stiffness * x) / omega) * sin);
  }

  // Held to a speed it covers no more ground than that in a frame: it never
  // gets faster for a longer way, only takes longer to get there.
  const step = s.value - from;
  const most = s.limit * dt;
  if (Math.abs(step) > most) {
    s.value = from + Math.sign(step) * most;
    s.velocity = Math.sign(step) * s.limit;
  }
}

function tick(time: number): void {
  frame = 0;
  stirred = Date.now();
  const dt = Math.min(0.1, Math.max(0, (time - last) / 1000));
  last = time;
  for (const s of moving) {
    advance(s, dt);
    if (Math.abs(s.value - s.target) < 1e-4 && Math.abs(s.velocity) < 1e-3) {
      s.value = s.target;
      s.velocity = 0;
      moving.delete(s);
    }
    s.paint(s.value);
  }
  if (moving.size) frame = requestAnimationFrame(tick);
}

export function prefersReducedMotion(): boolean {
  return matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function createSpring(
  value: number,
  stiffness: number,
  damping: number,
  paint: (value: number) => void,
): Spring {
  const s: State = { value, target: value, velocity: 0, stiffness, damping, limit: Infinity, paint };
  return {
    paint: () => paint(s.value),
    set(target, instant = false, velocity) {
      s.target = target;
      if (velocity !== undefined) s.velocity = velocity;
      if (instant || document.hidden || prefersReducedMotion()) {
        s.value = target;
        s.velocity = 0;
        moving.delete(s);
        paint(target);
        return;
      }
      moving.add(s);
      stirred = Date.now();
      if (!frame) {
        // Measure from the start of the current frame, so the next one
        // already shows a frame's worth of motion.
        last = Number(document.timeline?.currentTime ?? performance.now());
        frame = requestAnimationFrame(tick);
      }
    },
    tune(nextStiffness, nextDamping, nextLimit = Infinity) {
      s.stiffness = nextStiffness;
      s.damping = nextDamping;
      s.limit = nextLimit;
    },
    stop: () => {
      moving.delete(s);
    },
  };
}

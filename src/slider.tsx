import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  type CSSProperties,
  type ForwardRefExoticComponent,
  type InputHTMLAttributes,
  type RefAttributes,
} from "react";

import { useControllable } from "./internal/controllable";
import { cx } from "./internal/cx";
import { useLayout } from "./internal/layout";
import { createLens, quiet, understudy, unseen, type Lens, type LensOptions } from "./internal/lens";
import { createOpticLens, drawsGlass, drawsWhole, type Optic } from "./internal/optics";
import { findBackdrop, kindOf, onBackdropChange, rehearsing, type Rehearsal } from "./internal/refraction";
import { createSpeed, createSpring, type Spring } from "./internal/spring";

export interface SliderProps
  extends Omit<
    InputHTMLAttributes<HTMLInputElement>,
    "type" | "value" | "defaultValue" | "onChange" | "min" | "max" | "step"
  > {
  value?: number;
  defaultValue?: number;
  onValueChange?: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
}

// Lifted, the thumb is a lens. As in Aave's slider, it shows the track
// thicker, as if magnified, bent at its rim.
// --lg-slider-bend overrides the strength.
const LENS: LensOptions = {
  strength: 0.75,
  strengthProperty: "--lg-slider-bend",
  dispersion: 0.65,
  depth: 2,
  dome: 5,
  splay: 0.5,
};

// Drawn, the lifted thumb is a shallow dome: the track swells under it, and
// what's behind bends at its rim.
const OPTIC: Optic["tune"] = { depth: 0.3, bend: 2.6, dispersion: -0.4, blur: 0.3, zoom: 1.08, rim: 0.9 };

interface Parts {
  thumb: HTMLElement;
  bed: HTMLElement;
  magnified: HTMLElement;
  track: HTMLElement;
  fill: HTMLElement;
}

// Where there's WebGL the thumb draws the track it shows, a little thicker
// as if magnified, and any picture marked behind the slider with it;
// elsewhere it filters that track.
function lensOf({ thumb, bed, magnified, track, fill }: Parts, behind: ReturnType<typeof findBackdrop>): Lens {
  const filtered = () => createLens(thumb, magnified, LENS, bed);
  if (!drawsGlass()) return filtered();
  return createOpticLens(thumb, behind && drawsWhole(behind) ? behind : null, LENS, {
    layers: () => [track, fill],
    replaces: bed,
    tune: OPTIC,
    instead: filtered,
  });
}

const STEPS = 20;
// The thumb's size at rest and held, as a share of its 60 by 40 box (see
// .lg-slider-thumb in styles.css, which rests at the first).
const THUMB = { rest: 0.6, held: 0.85 } as const;
// How the thumb moves: dragged, it trails the pointer and catches up; let go
// of, or set from outside a press, it glides to the value more slowly.
const FOLLOW = [440, 26] as const;
const GLIDE = [260, 16] as const;
// Dragged, the thumb is glass being pulled: at this many tracks a second it's
// drawn out along the track by PULL of its width, and thinned across by most
// of that.
const PULL_AT = 2;
const PULL = 0.21;

/**
 * Draws a slider's first lift ahead of its first press, where it can't be
 * seen, as a switch's is (see switch.tsx): while the page is idle a copy of
 * the slider, all but transparent and out of reach, lifts its thumb once, a
 * step each frame, and is gone. Returns a function that calls it off.
 */
function rehearse(root: HTMLElement, busy: () => boolean): Rehearsal {
  let copy: HTMLElement | null = null;
  let lens: Lens | null = null;
  let frame = 0;
  const end = () => {
    cancelAnimationFrame(frame);
    lens?.destroy();
    copy?.remove();
    lens = copy = null;
  };
  const run = (done: (drew?: boolean) => void) => {
    if (quiet() || busy() || unseen(root)) return done();
    copy = understudy(root);
    // What the slider's own lens has drawn stays with the slider.
    for (const drawn of copy.querySelectorAll(".lg-drawn")) drawn.remove();
    const part = (selector: string) => copy!.querySelector<HTMLElement>(selector)!;
    const thumb = part(".lg-slider-thumb");
    const face = part(".lg-thumb-face");
    lens = lensOf(
      {
        thumb,
        bed: part(".lg-slider-bed:not(.lg-slider-magnified)"),
        magnified: part(".lg-slider-magnified"),
        track: part(".lg-slider-magnified .lg-slider-track"),
        fill: part(".lg-slider-magnified .lg-slider-fill"),
      },
      findBackdrop(root),
    );
    const clear = drawsGlass() ? 0.95 : 0.85;
    let step = 0;
    frame = requestAnimationFrame(function next() {
      if (step === STEPS) {
        end();
        return done(true);
      }
      const amount = ++step / STEPS;
      thumb.style.scale = String(THUMB.rest + (THUMB.held - THUMB.rest) * amount);
      copy!.style.setProperty("--lg-lift", String(amount));
      face.style.opacity = String(1 - clear * amount);
      lens!.setActive(true);
      lens!.update();
      frame = requestAnimationFrame(next);
    });
  };
  return rehearsing(run, end, () => kindOf(root, root.querySelector(".lg-slider-thumb")!), root);
}

export const Slider: ForwardRefExoticComponent<SliderProps & RefAttributes<HTMLInputElement>> = /* @__PURE__ */ forwardRef<
  HTMLInputElement,
  SliderProps
>(function Slider(
  { value: valueProp, defaultValue, onValueChange, min = 0, max = 100, step = 1, className, style, ...props },
  forwardedRef,
) {
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const bedRef = useRef<HTMLSpanElement>(null);
  const trackRef = useRef<HTMLSpanElement>(null);
  const fillRef = useRef<HTMLSpanElement>(null);
  const magnifiedRef = useRef<HTMLSpanElement>(null);
  const thumbRef = useRef<HTMLSpanElement>(null);
  const lensRef = useRef<Lens | null>(null);
  const shownRef = useRef<Spring | null>(null);
  const faceRef = useRef<HTMLSpanElement>(null);
  const rehearsal = useRef<Rehearsal | null>(null);
  const [value, setValue] = useControllable(valueProp, defaultValue ?? min, onValueChange);
  const progress = max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0;
  useImperativeHandle(forwardedRef, () => inputRef.current!);

  useEffect(() => {
    const input = inputRef.current!;
    const thumb = thumbRef.current!;
    const face = faceRef.current!;
    const root = rootRef.current!;
    const drawn = drawsGlass();
    const parts = { thumb, bed: bedRef.current!, magnified: magnifiedRef.current!, track: trackRef.current!, fill: fillRef.current! };
    let behind = findBackdrop(root);
    let lens = (lensRef.current = lensOf(parts, behind));
    let active = false;
    // Where a value sits along the track.
    const at = (n: number) => {
      const min = Number(input.min) || 0;
      const max = Number(input.max) || 0;
      return max > min ? Math.min(1, Math.max(0, (n - min) / (max - min))) : 0;
    };
    // A page may put other content behind the slider: the thumb then bends that.
    const stopFinding = onBackdropChange(() => {
      const found = findBackdrop(root);
      if (!drawn || found === behind) return;
      behind = found;
      lens.destroy();
      lens = lensRef.current = lensOf(parts, behind);
      lens.setActive(active);
      lens.update();
    });
    let lifted = 0;
    let pulled = 0;
    // The thumb's size, and the shape the last drag left it in: stretched
    // along the track, thinner across it, as glass under a pull.
    const drawThumb = () => {
      const size = THUMB.rest + (THUMB.held - THUMB.rest) * lifted;
      thumb.style.scale = `${size * (1 + PULL * pulled)} ${size * (1 - 0.8 * PULL * pulled)}`;
    };
    const lift = createSpring(0, 800, 44, (amount) => {
      const raised = Math.min(1, Math.max(0, amount));
      lifted = amount;
      drawThumb();
      root.style.setProperty("--lg-lift", String(raised));
      // Drawn, the lifted glass is nearly clear, as the system's is.
      face.style.opacity = String(1 - (drawn ? 0.95 : 0.85) * raised);
      lens.setActive((active = amount > 0.01));
      lens.update();
    });
    // Eased back to nothing after the drag, without a wobble of its own.
    const pull = createSpring(0, 1400, 74, (amount) => {
      pulled = Math.max(0, amount);
      drawThumb();
      lens.update();
    });

    // The thumb follows the value through a spring of its own: dragged, it
    // trails the pointer and catches up with it; let go of while moving, it's
    // thrown at the pointer's speed and springs back to the value.
    const speed = createSpeed();
    const shown = createSpring(at(input.valueAsNumber), GLIDE[0], GLIDE[1], (amount) => {
      root.style.setProperty("--lg-shown", String(Math.min(1, Math.max(0, amount))));
      lens.update();
    });
    shownRef.current = shown;

    let held = false;
    // The pull is read every frame the thumb is held, not only when the value
    // changes: a pointer that's stopped pulling lets the glass relax, and a
    // fast one keeps it drawn out for as long as it's moving.
    let pullFrame = 0;
    const readPull = () => {
      pullFrame = held ? requestAnimationFrame(readPull) : 0;
      pull.set(Math.tanh(Math.abs(speed.read()) / PULL_AT));
    };
    const hold = () => {
      if (input.disabled) return;
      held = true;
      lift.set(1);
      shown.tune(FOLLOW[0], FOLLOW[1]);
      speed.sample(at(input.valueAsNumber));
      if (!pullFrame) pullFrame = requestAnimationFrame(readPull);
    };
    const release = () => {
      if (!held) return;
      held = false;
      cancelAnimationFrame(pullFrame);
      pullFrame = 0;
      lift.set(0);
      pull.set(0);
      shown.tune(GLIDE[0], GLIDE[1]);
      shown.set(at(input.valueAsNumber), false, Math.min(1, Math.max(-1, speed.read())));
    };
    const onInput = () => {
      const next = at(input.valueAsNumber);
      // A pointer's steps are followed through the spring; a keyboard's, which
      // arrive in jumps, are taken at once.
      shown.set(next, !held);
      if (held) speed.sample(next);
    };
    // The first lift is readied ahead of the first press, on a copy (see rehearse).
    const ready = (rehearsal.current = rehearse(root, () => held || input.disabled));
    const ends = ["pointerup", "pointercancel", "lostpointercapture", "blur"] as const;

    input.addEventListener("pointerdown", hold);
    input.addEventListener("input", onInput);
    ends.forEach((type) => input.addEventListener(type, release));
    window.addEventListener("pointerup", release);
    return () => {
      cancelAnimationFrame(pullFrame);
      lift.stop();
      pull.stop();
      shown.stop();
      shownRef.current = null;
      rehearsal.current = null;
      ready();
      stopFinding();
      lens.destroy();
      lensRef.current = null;
      input.removeEventListener("pointerdown", hold);
      input.removeEventListener("input", onInput);
      ends.forEach((type) => input.removeEventListener(type, release));
      window.removeEventListener("pointerup", release);
    };
  }, []);

  // A slider that was disabled as the page went idle rehearses once it no longer is.
  useEffect(() => {
    if (!props.disabled) rehearsal.current?.retry();
  }, [props.disabled]);

  // The thumb follows the value through layout; keep the lens under it, and
  // the spring that draws it headed for a value set from outside a press.
  useLayout(() => {
    lensRef.current?.update();
    shownRef.current?.set(progress);
  }, [progress]);

  return (
    <div ref={rootRef} className={cx("lg-slider", className)} style={{ ...style, "--lg-progress": progress } as CSSProperties}>
      <span ref={bedRef} className="lg-slider-bed" aria-hidden>
        <span className="lg-slider-track">
          <span className="lg-slider-fill" />
        </span>
      </span>
      <span ref={magnifiedRef} className="lg-slider-bed lg-slider-magnified" aria-hidden>
        <span ref={trackRef} className="lg-slider-track">
          <span ref={fillRef} className="lg-slider-fill" />
        </span>
      </span>
      <span ref={thumbRef} className="lg-slider-thumb" aria-hidden>
        <span ref={faceRef} className="lg-thumb-face" />
      </span>
      <input
        ref={inputRef}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => setValue(event.currentTarget.valueAsNumber)}
        {...props}
      />
    </div>
  );
});

const STEP_MS = 220;
const QUIET_MS = 90;
/** A wheel turned slowly sends a little at a time. */
const SLOW_MS = 700;
const ENOUGH = 40;

/** One panel for each notch of a wheel or push of two fingers, however long it rolls on. */
export function createWheelSteps() {
  let sum = 0;
  let stepped = 0;
  let last = 0;
  let size = 0;
  let same = 0;
  let locked = false;
  return (delta: number, now: number): "next" | "prev" | null => {
    const strength = Math.abs(delta);
    const pause = now - last;
    same = strength === size ? same + 1 : 0;
    const turned = !!sum && Math.sign(delta) !== Math.sign(sum);
    // Fingers push again, or notches come evenly. A wheel that rolls on only gets slower.
    const again =
      now - stepped >= STEP_MS && strength >= ENOUGH && (strength > size * 1.5 || same >= 2);
    if (turned || pause > SLOW_MS || (locked && (pause > QUIET_MS || again))) {
      sum = 0;
      locked = false;
    }
    last = now;
    size = strength;
    if (locked || now - stepped < STEP_MS) return null;
    sum += delta;
    if (Math.abs(sum) < ENOUGH) return null;
    locked = true;
    stepped = now;
    return sum > 0 ? "next" : "prev";
  };
}

export type ConfirmActionOptions = {
  title: string;
  message: string;
  confirmLabel: string;
  destructive?: boolean;
  /** What the other button says. "Cancel" without it. */
  refuseLabel?: string;
  /** Only says something: there is one button. */
  single?: boolean;
};

export type ConfirmActionState = ConfirmActionOptions & { open: boolean };

const closed: ConfirmActionState = {
  open: false,
  title: "",
  message: "",
  confirmLabel: "",
  destructive: false,
};

let state = closed;
let resolveCurrent: ((confirmed: boolean | null) => void) | null = null;
const listeners = new Set<() => void>();

function publish(next: ConfirmActionState): void {
  state = next;
  for (const listener of listeners) listener();
}

export async function confirmAction(options: ConfirmActionOptions): Promise<boolean> {
  return (await chooseAction(options)) === true;
}

/** Null when it was closed without an answer. */
export function chooseAction(options: ConfirmActionOptions): Promise<boolean | null> {
  const previous = resolveCurrent;
  resolveCurrent = null;
  previous?.(null);
  publish({ open: true, destructive: false, ...options });
  return new Promise<boolean | null>((resolve) => {
    resolveCurrent = resolve;
  });
}

export function resolveConfirmAction(confirmed: boolean | null): void {
  if (!state.open) return;
  const resolve = resolveCurrent;
  resolveCurrent = null;
  publish(closed);
  resolve?.(confirmed);
}

export function getConfirmActionState(): ConfirmActionState {
  return state;
}

export function subscribeConfirmAction(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * A modal sheet or dialog (the reservation sheet, the mobile menu) makes the
 * rest of the page inert and keeps focus inside itself, so the panel would
 * open unusable behind it, and a click on the panel would close the sheet.
 * Whoever opens support from one closes it first; this waits until it has
 * gone (at most a second) before the panel opens.
 */
export function afterModalCloses(run: () => void, maxWaitMs = 1000): void {
  const inert = () => getComputedStyle(document.body).pointerEvents === "none";
  if (!inert()) {
    run();
    return;
  }
  const until = performance.now() + maxWaitMs;
  const tick = () => {
    if (inert() && performance.now() < until) requestAnimationFrame(tick);
    else run();
  };
  requestAnimationFrame(tick);
}

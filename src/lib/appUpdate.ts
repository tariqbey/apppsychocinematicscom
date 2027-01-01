import { voiceInUse } from "@/lib/voiceSessionLock";

/**
 * Keep an open app on the current version.
 *
 * The app is cached on the device so it opens fast and works offline. Without this, a
 * phone keeps running the version it cached until the page is reloaded twice, so a fix
 * can be live while the screen still shows the old layout. Here the app asks for a newer
 * version whenever it starts or comes back to the front, and reloads itself once when
 * one takes over, unless a voice call is in progress (then it waits for the next time
 * the app comes to the front).
 */
export function keepAppUpdated(): void {
  if (!("serviceWorker" in navigator)) return;

  // No controller on a first visit: that first takeover is not an update.
  let hadController = navigator.serviceWorker.controller !== null;
  let reloadPending = false;
  let reloaded = false;

  const reloadWhenFree = () => {
    if (reloaded || !reloadPending || voiceInUse()) return;
    reloaded = true;
    window.location.reload();
  };

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController) {
      hadController = true;
      return;
    }
    reloadPending = true;
    reloadWhenFree();
  });

  const check = () => {
    reloadWhenFree();
    navigator.serviceWorker.getRegistration().then((registration) => registration?.update()).catch(() => undefined);
  };
  window.addEventListener("load", check);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") check();
  });
}

import { useEffect, useState } from "react";

const OPEN_MODAL = '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]';

/**
 * True while a modal dialog (tour, confirm box, sheet) is open.
 *
 * A modal blocks taps on everything outside it, so a floating button drawn on top of
 * one looks live but does nothing. Floating launchers use this to step out of the way.
 */
export function useModalDialogOpen(): boolean {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const check = () => setOpen(document.querySelector(OPEN_MODAL) !== null);
    check();
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-state"] });
    return () => observer.disconnect();
  }, []);

  return open;
}

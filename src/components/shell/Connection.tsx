import { useEffect, useRef } from "react";
import { subscribeRecoveryConflicts } from "../../data/store";
import { isOnline } from "../../lib/network";
import { useToast } from "../ui/Feedback";

/** What being offline means while MyLifeHub is open (shown in the top bar and when it happens). */
export const OFFLINE_MESSAGE = "You're offline. Changes you make are kept on this device and sync when you're back online.";

/**
 * A short message when the connection drops (or the app opens without one) and when it comes back.
 * The top bar keeps showing "Offline" in between. Also says so when changes kept on this device
 * couldn't be applied at sign-in because another device had changed the same thing first.
 */
export function ConnectionToasts() {
  const toast = useToast();
  const wasOffline = useRef(false);
  useEffect(() => {
    const offline = () => {
      wasOffline.current = true;
      toast({ title: "You're offline", body: OFFLINE_MESSAGE.replace("You're offline. ", ""), tone: "info", duration: 7000 });
    };
    const online = () => {
      if (!wasOffline.current) return;
      wasOffline.current = false;
      toast({ title: "Back online", body: "Your changes are syncing to your account.", tone: "success", duration: 4000 });
    };
    if (!isOnline()) offline();
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    // Changes kept on this device that another device had changed first: the newer version was kept.
    const stopConflicts = subscribeRecoveryConflicts((count) => {
      toast({
        title: count === 1 ? "A change wasn't applied" : `${count} changes weren't applied`,
        body:
          count === 1
            ? "Something you changed on this device was changed on another device first, so the newer version was kept."
            : "Things you changed on this device were changed on another device first, so the newer versions were kept.",
        tone: "info",
        duration: 9000,
      });
    });
    return () => {
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
      stopConflicts();
    };
  }, [toast]);
  return null;
}

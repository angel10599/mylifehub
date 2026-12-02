import { useEffect, useRef } from "react";
import { isOnline } from "../../lib/network";
import { useToast } from "../ui/Feedback";

/** What being offline means while MyLifeHub is open (shown in the top bar and when it happens). */
export const OFFLINE_MESSAGE = "You're offline. Changes you make are kept on this device and sync when you're back online.";

/**
 * A short message when the connection drops (or the app opens without one) and when it comes back.
 * The top bar keeps showing "Offline" in between.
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
    return () => {
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
    };
  }, [toast]);
  return null;
}

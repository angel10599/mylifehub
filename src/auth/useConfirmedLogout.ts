import { LogOut } from "lucide-react";
import { useCallback } from "react";
import { useConfirm } from "../components/ui/Feedback";
import { useAuth } from "./AuthContext";

/**
 * Log out, after asking. Every "Log out" / "Sign out" button uses this, so the question and its
 * wording are the same everywhere. Resolves true when the user confirmed and was signed out,
 * false when they cancelled (nothing happens then). Errors from signing out are passed on.
 */
export function useConfirmedLogout(): () => Promise<boolean> {
  const confirm = useConfirm();
  const { logout } = useAuth();
  return useCallback(async () => {
    const ok = await confirm({
      title: "Are you sure you want to log out?",
      body: "You'll need to sign in again to open MyLifeHub on this device. Anything not yet saved to the cloud is uploaded first.",
      confirmLabel: "Log Out",
      tone: "default",
      icon: LogOut,
    });
    if (!ok) return false;
    await logout();
    return true;
  }, [confirm, logout]);
}

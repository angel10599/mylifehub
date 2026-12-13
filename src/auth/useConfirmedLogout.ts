import { CloudOff, LogOut } from "lucide-react";
import { useCallback } from "react";
import { useConfirm, useToast } from "../components/ui/Feedback";
import { uploadBeforeSignOut, type SaveReport } from "../data/store";
import { useAuth } from "./AuthContext";

/**
 * The "Signed out" message, from what the cloud actually confirmed before signing out: "saved in
 * your account" only when it confirmed every change.
 */
export function signedOutMessage(report: SaveReport): { title: string; body?: string; tone: "info" | "error" } {
  if (!report.live) return { title: "Signed out", tone: "info" };
  if (report.saved) return { title: "Signed out", body: "Everything is saved in your account.", tone: "info" };
  return {
    title: "Signed out",
    body: "Some changes weren't saved to your account. They're kept in this browser for when you sign in here again.",
    tone: "error",
  };
}

/**
 * Log out, after asking. Every "Log out" / "Sign out" button uses this, so the questions and their
 * wording are the same everywhere. Waiting changes are uploaded first, while still signed in; if
 * the cloud doesn't confirm all of them, the user is told and can stay signed in. Afterwards a
 * message says what was actually saved. Resolves with that (what the cloud confirmed) when the
 * user was signed out, false when they chose not to (nothing happens then). Errors from signing
 * out are passed on.
 */
export function useConfirmedLogout(): () => Promise<SaveReport | false> {
  const confirm = useConfirm();
  const toast = useToast();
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
    const check = await uploadBeforeSignOut();
    if (check.live && !check.saved) {
      const leave = await confirm({
        title: "Some changes aren't saved to your account yet",
        body: `${check.problem ?? ""} If you log out now, they're kept only in this browser until you sign in here again.`.trim(),
        confirmLabel: "Log Out Anyway",
        cancelLabel: "Stay Signed In",
        tone: "danger",
        icon: CloudOff,
      });
      if (!leave) return false;
    }
    const report = await logout();
    toast(signedOutMessage(report));
    return report;
  }, [confirm, logout, toast]);
}

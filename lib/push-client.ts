import { removeSubscription, saveSubscription } from "./push-actions";

export const pushSupported = () =>
  "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function registration() {
  await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
  return navigator.serviceWorker.ready;
}

export async function currentSubscription() {
  return (await registration()).pushManager.getSubscription();
}

/** Asks for permission if needed and subscribes this browser. Must run from a click. */
export async function enablePush(publicKey: string): Promise<"on" | "blocked" | "failed"> {
  try {
    const permission = await Notification.requestPermission();
    if (permission !== "granted") return permission === "denied" ? "blocked" : "failed";
    const push = (await registration()).pushManager;
    const sub =
      (await push.getSubscription()) ??
      (await push.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey }));
    return (await saveSubscription(sub.toJSON())) ? "on" : "failed";
  } catch (e) {
    console.error(e);
    return "failed";
  }
}

export async function disablePush() {
  const sub = await currentSubscription();
  if (!sub) return;
  await removeSubscription(sub.endpoint);
  await sub.unsubscribe();
}

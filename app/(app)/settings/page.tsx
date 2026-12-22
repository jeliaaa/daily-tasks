import { requireUser } from "@/lib/auth";
import { vapidKeys } from "@/lib/notify";
import { NotificationSettings } from "./notification-settings";

export default async function SettingsPage() {
  const user = await requireUser();
  const { publicKey } = await vapidKeys();
  return (
    <div className="max-w-xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Settings</h1>
        <p className="text-sm text-zinc-500">{user.username}</p>
      </div>
      <NotificationSettings publicKey={publicKey} />
    </div>
  );
}

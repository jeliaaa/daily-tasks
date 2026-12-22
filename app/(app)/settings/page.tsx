import { requireUser } from "@/lib/auth";
import { query } from "@/lib/db";
import { vapidKeys } from "@/lib/notify";
import { EmailSettings } from "./email-settings";
import { NotificationSettings } from "./notification-settings";

export default async function SettingsPage() {
  const user = await requireUser();
  const { publicKey } = await vapidKeys();
  const [prefs] = await query<{ email_notifications: boolean }>(
    "SELECT email_notifications FROM users WHERE id = $1",
    [user.id],
  );
  return (
    <div className="max-w-xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Settings</h1>
        <p className="text-sm text-zinc-500">{user.username}</p>
      </div>
      <NotificationSettings publicKey={publicKey} />
      <EmailSettings email={user.username} enabled={prefs.email_notifications} />
    </div>
  );
}

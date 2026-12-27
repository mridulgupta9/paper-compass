import { AuthGate } from "@/components/AuthGate";
import { PaperCompassApp } from "@/components/PaperCompassApp";
import { getAppSettings, isSupabaseConfigured, readDatabase } from "@/lib/store";
import { getSupabaseUserSession } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  let userEmail: string | undefined;

  if (isSupabaseConfigured()) {
    const session = await getSupabaseUserSession();
    if (!session?.user) {
      return <AuthGate />;
    }
    userEmail = session.user.email || undefined;
  }

  const [db, settings] = await Promise.all([readDatabase(), getAppSettings()]);
  return (
    <PaperCompassApp
      initialDb={db}
      initialSettings={settings}
      userEmail={userEmail}
    />
  );
}

import ConnectCallback from "@/components/ConnectCallback";
import { getDictionary } from "@/lib/i18n-server";

export default async function ConnectCallbackPage() {
  const dict = await getDictionary();
  return <ConnectCallback dict={dict} />;
}

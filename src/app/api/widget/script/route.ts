import { json, rateLimit, requireUser, route } from "@/lib/api";
import { siteUrl } from "@/lib/brand";
import { createWidgetKey } from "@/lib/widget";
import { widgetScript } from "@/lib/widget-script";

/** Makes a fresh key and hands back the script with it inside. Any earlier widget stops working. */
export const POST = route(async ({ user }) => {
  const me = requireUser(user);
  rateLimit(`widget-key:${me.id}`, 20);
  return json({ script: widgetScript(siteUrl(), await createWidgetKey(me.id)) }, { status: 201 });
});

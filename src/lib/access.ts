import { isOwner } from "@/lib/owner";
import { isPublicSite } from "@/lib/site-mode";

export { isPublicSite };

/** Whether this reader sees every essay in full, licensed or not. */
export async function readsEverything(userId: string | null | undefined): Promise<boolean> {
  return !isPublicSite() || (!!userId && (await isOwner(userId)));
}

/** Adding sources fills a small shared database, so on a public site it belongs to whoever runs it. */
export const canAdd = readsEverything;

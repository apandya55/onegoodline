"use client";

import { api } from "@/lib/client";

/** What this browser can do about notifications. */
export type PushState = "loading" | "unavailable" | "unsupported" | "install" | "blocked" | "off" | "on";

const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const isInstalled = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

const registration = async () => (navigator.serviceWorker ? ((await navigator.serviceWorker.getRegistration()) ?? null) : null);

export async function pushState(): Promise<{ state: PushState; publicKey: string | null }> {
  const { publicKey } = await api<{ publicKey: string | null }>("/api/push");
  if (!publicKey) return { state: "unavailable", publicKey };
  // iPhones only offer notifications to web apps on the Home Screen.
  if (isIOS() && !isInstalled()) return { state: "install", publicKey };
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return { state: "unsupported", publicKey };
  if (Notification.permission === "denied") return { state: "blocked", publicKey };
  const sub = await (await registration())?.pushManager.getSubscription();
  return { state: sub && Notification.permission === "granted" ? "on" : "off", publicKey };
}

const bytes = (key: string) => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** Must be called from a tap: that is the only time a phone will show the permission question. */
export async function turnOnPush(publicKey: string): Promise<PushState> {
  const answer = await Notification.requestPermission();
  if (answer !== "granted") return answer === "denied" ? "blocked" : "off";
  const reg = (await registration()) ?? (await navigator.serviceWorker.register("/sw.js"));
  await navigator.serviceWorker.ready;
  // A subscription made with other keys can't be reused.
  await (await reg.pushManager.getSubscription())?.unsubscribe();
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(publicKey) });
  const { endpoint, keys } = sub.toJSON();
  await api("/api/push", { body: { endpoint, keys } });
  return "on";
}

export async function turnOffPush(): Promise<void> {
  const sub = await (await registration())?.pushManager.getSubscription();
  if (!sub) return;
  await api("/api/push", { method: "DELETE", body: { endpoint: sub.endpoint } }).catch(() => undefined);
  await sub.unsubscribe();
}

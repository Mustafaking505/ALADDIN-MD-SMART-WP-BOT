import { useCallback, useEffect, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function showSystemBarNotification(params: {
  title: string;
  body: string;
  tag?: string;
  type?: string;
  url?: string;
}): Promise<boolean> {
  if (typeof window === "undefined" || !("Notification" in window)) return false;
  if (Notification.permission !== "granted") return false;

  try {
    if ("serviceWorker" in navigator) {
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 1500)),
      ]);
      if (reg && "showNotification" in reg) {
        await reg.showNotification(params.title, {
          body: params.body,
          icon: "/pwa-192x192.png",
          badge: "/pwa-192x192.png",
          tag: params.tag || `aladdin-${params.type || "event"}`,
          renotify: true,
          data: { url: params.url || "/", type: params.type || "info" },
        } as NotificationOptions);
        return true;
      }
      if (navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({
          type: "SHOW_NOTIFICATION",
          payload: params,
        });
        return true;
      }
    }

    new Notification(params.title, {
      body: params.body,
      icon: "/pwa-192x192.png",
      tag: params.tag || `aladdin-${params.type || "event"}`,
    });
    return true;
  } catch {
    return false;
  }
}

export async function syncAdminWebPushSubscription(authToken: string): Promise<boolean> {
  if (
    typeof window === "undefined" ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    Notification.permission !== "granted"
  ) {
    return false;
  }
  try {
    const reg = await navigator.serviceWorker.register("/sw.js");
    await navigator.serviceWorker.ready;
    const keyRes = await fetch("/api/admin/push/vapid-public-key", {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    if (!keyRes.ok) return false;
    const { publicKey } = (await keyRes.json()) as { publicKey?: string };
    if (!publicKey) return false;

    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource,
      });
    }
    const subJson = sub.toJSON();
    const saveRes = await fetch("/api/admin/push/subscribe", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        endpoint: sub.endpoint,
        keys: {
          p256dh: subJson.keys?.p256dh || "",
          auth: subJson.keys?.auth || "",
        },
      }),
    });
    return saveRes.ok;
  } catch {
    return false;
  }
}

export function usePWA(authToken?: string | null) {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      Boolean((window.navigator as { standalone?: boolean }).standalone)
    );
  });
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? !navigator.onLine : false
  );
  const [notifPerm, setNotifPerm] = useState<NotificationPermission>(() =>
    typeof window !== "undefined" && "Notification" in window ? Notification.permission : "default"
  );
  const [alertsBusy, setAlertsBusy] = useState(false);

  const isIos =
    typeof navigator !== "undefined" && /iphone|ipad|ipod/i.test(navigator.userAgent);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    if (authToken && notifPerm === "granted") {
      void syncAdminWebPushSubscription(authToken);
    }
  }, [authToken, notifPerm]);

  const promptInstall = useCallback(async (): Promise<"accepted" | "dismissed" | "ios" | "unavailable"> => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      setDeferredPrompt(null);
      return outcome;
    }
    if (isIos && !isInstalled) return "ios";
    return "unavailable";
  }, [deferredPrompt, isInstalled, isIos]);

  const enableMobileAlerts = useCallback(async (): Promise<{
    ok: boolean;
    message: string;
  }> => {
    if (typeof window === "undefined" || !("Notification" in window)) {
      return {
        ok: false,
        message: "Notifications are not supported by this browser.",
      };
    }
    setAlertsBusy(true);
    try {
      let perm = Notification.permission;
      if (perm !== "granted") {
        perm = await Notification.requestPermission();
      }
      setNotifPerm(perm);
      if (perm !== "granted") {
        return {
          ok: false,
          message: "Notification permission blocked. Allow notifications in browser site settings.",
        };
      }

      if (authToken) {
        await syncAdminWebPushSubscription(authToken);
      }

      await showSystemBarNotification({
        title: "ALADDIN MD 7T9 · Mobile Alerts Active",
        body: "WhatsApp connect, reconnect & live bot notifications will appear in your notification bar.",
        tag: "aladdin-alerts-enabled",
        type: "info",
      });

      return {
        ok: true,
        message: authToken
          ? "Mobile notification bar & background Web Push alerts enabled!"
          : "Mobile notification bar alerts enabled!",
      };
    } finally {
      setAlertsBusy(false);
    }
  }, [authToken]);

  return {
    canInstall: Boolean(deferredPrompt) && !isInstalled,
    showIosHint: isIos && !isInstalled && !deferredPrompt,
    isInstalled,
    isOffline,
    notifPerm,
    alertsBusy,
    promptInstall,
    enableMobileAlerts,
  };
}

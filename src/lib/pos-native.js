"use client";
// The AvaSquishi POS app (~/wileypay/mobile/avasquishi-pos) is a Capacitor shell that
// loads https://www.avasquishi.com/pos and injects the Stripe Terminal plugin
// (@capacitor-community/stripe-terminal) as window.Capacitor.Plugins.StripeTerminal.
// Same pattern as SGOAT's app/lib/native.ts: no npm dependency in the website; on the
// open web none of this exists and isPosApp() is false.

export const EV = {
  token: "terminalRequestedConnectionToken",
  display: "terminalRequestDisplayMessage",
  input: "terminalRequestReaderInput",
  disconnected: "terminalDisconnectedReader",
  unexpected: "terminalUnexpectedReaderDisconnect",
  battery: "terminalBatteryLevel",
  updateProgress: "terminalReaderSoftwareUpdateProgress",
  updateStart: "terminalStartInstallingUpdate",
  updateDone: "terminalFinishInstallingUpdate",
  reconnecting: "terminalReaderReconnectStarted",
  reconnected: "terminalReaderReconnectSucceeded",
  reconnectFailed: "terminalReaderReconnectFailed",
};

function cap() {
  if (typeof window === "undefined") return null;
  const c = window.Capacitor;
  return c?.isNativePlatform?.() ? c : null;
}

export function terminal() {
  return cap()?.Plugins?.StripeTerminal ?? null;
}

export function isPosApp() {
  return !!terminal();
}

export function platform() {
  return cap()?.getPlatform?.() ?? "web";
}

// Plugin errors arrive as Error or {message, code}; show something readable.
export function errText(e) {
  const m = e?.message || e?.errorMessage || (typeof e === "string" ? e : "");
  return m || "Something went wrong";
}

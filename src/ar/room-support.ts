// Whether to offer the room view ("No CV? Place it in your room") on the landing card. It needs the 8th Wall
// engine's room tracking, which runs only on phones and tablets with motion sensors, on a secure page. The
// engine has the last word when the view starts (session-xr.ts); this only decides which buttons to show,
// so it mirrors the engine's own rule: iOS or Android, with device orientation, iPads that call themselves
// Macs included. Small on purpose: app.ts imports it up front.

import { config } from '../config';

// While James tries the room view on his own phone, it is offered only with ?room in the address, so the live
// landing card stays as it was for everyone else. Set to true to offer it to every phone that can do it.
const ROOM_FOR_EVERYONE = false;

export function roomLikely(): boolean {
  if (config.engine !== 'xr8' || !config.worldTracking) return false;
  if (!ROOM_FOR_EVERYONE && !new URLSearchParams(location.search).has('room') && !import.meta.env.DEV) return false;
  // npm run dev only: ?fakeroom simulates the engine and a room on a computer (src/dev/fake-xr.ts).
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('fakeroom')) return true;
  if (!window.isSecureContext || !('DeviceOrientationEvent' in window)) return false;
  const agent = navigator.userAgent;
  return /Android|iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 2);
}

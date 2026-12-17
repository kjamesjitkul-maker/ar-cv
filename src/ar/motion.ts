// Room tracking needs the phone's motion sensors, and iPhones ask the reader before a page may read
// them, but only from inside a tap. So the app calls askMotion() first thing in the Start AR tap,
// before anything else waits, and the engine later finds the answer already given. Small on purpose:
// app.ts imports it up front.

interface PermissionApi {
  requestPermission?: () => Promise<string>;
}

/** Resolves true when the motion sensors may be read (always, where the browser does not ask). Never rejects. */
export function askMotion(): Promise<boolean> {
  const scope = globalThis as unknown as { DeviceMotionEvent?: PermissionApi; DeviceOrientationEvent?: PermissionApi };
  const motion = scope.DeviceMotionEvent;
  if (!motion) return Promise.resolve(false);
  if (typeof motion.requestPermission !== 'function') return Promise.resolve(true);
  return motion.requestPermission().then(
    async (answer) => {
      if (answer !== 'granted') return false;
      // The same yes covers orientation; asking for it too, now, saves the engine from asking again.
      const orientation = scope.DeviceOrientationEvent;
      if (typeof orientation?.requestPermission === 'function') {
        await orientation.requestPermission().catch(() => 'granted');
      }
      return true;
    },
    () => false,
  );
}

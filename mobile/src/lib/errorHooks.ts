type GlobalErrorHandler = (error: Error, isFatal?: boolean) => void;

/**
 * Log the full stack before React Native's default red box handler runs.
 * Metro/Expo Go otherwise prints only the error message, which hides the
 * component that crashed.
 */
const errorUtils = (globalThis as {
  ErrorUtils?: {
    getGlobalHandler?: () => GlobalErrorHandler;
    setGlobalHandler?: (handler: GlobalErrorHandler) => void;
  };
}).ErrorUtils;

const previousHandler = errorUtils?.getGlobalHandler?.();

errorUtils?.setGlobalHandler?.((error, isFatal) => {
  const normalized = error instanceof Error ? error : new Error(String(error));
  console.error(
    `[Avocado] unhandled ${isFatal ? 'fatal ' : ''}error:\n${normalized.stack ?? normalized.message}`,
  );
  previousHandler?.(normalized, isFatal);
});

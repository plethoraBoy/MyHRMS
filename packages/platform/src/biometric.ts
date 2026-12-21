/** Biometric unlock (Windows Hello, Touch ID, Android BiometricPrompt). */
export interface BiometricService {
  /** Whether hardware-backed biometrics are available on this device. */
  isAvailable(): Promise<boolean>;
  /** Prompts for biometrics. Resolves true only on success. */
  authenticate(reason: string): Promise<boolean>;
}

export function createWebBiometrics(): BiometricService {
  return {
    async isAvailable() {
      if (typeof window === "undefined" || !window.isSecureContext) return false;
      const subtle = window.crypto?.subtle;
      if (!subtle || !("PublicKeyCredential" in window)) return false;
      try {
        return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
      } catch {
        return false;
      }
    },
    async authenticate() {
      // WebAuthn assertion is an authentication ceremony, not a bare prompt;
      // the app uses it through its own flow. Nothing to prompt here.
      return false;
    },
  };
}

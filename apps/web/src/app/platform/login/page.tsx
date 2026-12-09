import { LoginView } from "@/modules/auth/components/login-view";

export default function PlatformLoginPage() {
  return <LoginView variant="platform" defaultWorkspace="platform" redirectTo="/platform" />;
}

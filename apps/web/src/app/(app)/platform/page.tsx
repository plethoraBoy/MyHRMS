import { PlatformControlCenter } from "@/modules/platform/components/platform-control-center";
import { PlatformView } from "@/modules/platform/components/platform-view";

export default function PlatformPage() {
  return (
    <div className="flex flex-col gap-6">
      <PlatformControlCenter />
      <PlatformView />
    </div>
  );
}

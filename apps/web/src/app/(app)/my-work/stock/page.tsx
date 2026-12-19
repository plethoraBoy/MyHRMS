import { Suspense } from "react";

import { StockView } from "@/modules/school-pharmacy/components/stock-view";

export default function StockPage() {
  // StockView reads ?medicine=…&action=… (deep link from Medicines / Low stock),
  // which needs a Suspense boundary on a prerendered route.
  return (
    <Suspense fallback={null}>
      <StockView />
    </Suspense>
  );
}

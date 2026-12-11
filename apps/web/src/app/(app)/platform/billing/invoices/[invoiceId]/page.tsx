import { InvoiceDetailView } from "@/modules/platform/components/views/invoice-detail-view";

export default async function Page({ params }: { params: Promise<{ invoiceId: string }> }) {
  const { invoiceId } = await params;
  return <InvoiceDetailView id={invoiceId} />;
}

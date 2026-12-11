import { SupportTicketDetailView } from "@/modules/platform/components/views/support-ticket-detail-view";

export default async function Page({ params }: { params: Promise<{ ticketId: string }> }) {
  const { ticketId } = await params;
  return <SupportTicketDetailView id={ticketId} />;
}

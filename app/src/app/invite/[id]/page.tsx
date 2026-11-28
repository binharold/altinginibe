import { InviteView } from "@/components/InviteView";

export default async function InviteCirclePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <InviteView circleId={id} />;
}

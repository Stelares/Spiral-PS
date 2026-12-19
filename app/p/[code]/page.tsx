import type { Metadata } from "next";
import PassPageView, { passMetadata } from "@/components/PassPageView";

export const dynamic = "force-dynamic";

interface Props { params: Promise<{ code: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { code } = await params;
  return passMetadata(code);
}

/** Short Spiral Pass link: spiralid.com/p/<code> */
export default async function ShortPassPage({ params }: Props) {
  const { code } = await params;
  return <PassPageView idOrCode={code} />;
}

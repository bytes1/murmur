import { redirect } from "next/navigation";

export default function MarketsIndexPage() {
  redirect("/markets/trending");
}

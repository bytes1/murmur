import "server-only";
import { serve } from "inngest/next";
import { murmurInngest, murmurInngestFunctions } from "@murmur/runtime/inngest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export const { GET, POST, PUT } = serve({
  client: murmurInngest,
  functions: [...murmurInngestFunctions],
});

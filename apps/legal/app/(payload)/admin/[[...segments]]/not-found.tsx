import { NotFoundPage } from "@payloadcms/next/views";
import config from "@/payload.config";
import { importMap } from "../importMap";

export default function NotFound(props: {
  params: Promise<{ segments: string[] }>;
  searchParams: Promise<Record<string, string | string[]>>;
}) {
  return NotFoundPage({ config, importMap, ...props });
}

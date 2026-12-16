import type { Metadata } from "next";
import { NotFoundDoor } from "@/components/door/DoorShell";

export const metadata: Metadata = { title: "Page not found" };

/** Any address with no page behind it, and every notFound() in the console. */
export default function NotFound() {
  return (
    <NotFoundDoor
      title="Wrong door"
      body="There's no page at this address. The link may be old."
      action={{ label: "Back to your dashboard", href: "/dashboard" }}
    />
  );
}

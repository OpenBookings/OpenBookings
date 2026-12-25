import { auth } from "@/lib/auth";
import { confirmMagicLink } from "@openbookings/auth/magic-link-confirm";

/** The "Yes, sign me in" button on the confirm page. */
export function POST(request: Request) {
  return confirmMagicLink(auth, request);
}

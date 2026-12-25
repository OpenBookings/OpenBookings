import type { MagicLinkVerifyParams } from "../magic-link-confirm";

/** Each app's route for the confirm page's button (confirmMagicLink). */
const CONFIRM_ENDPOINT = "/api/auth/login-link/confirm";

/** Signs in with the link from the confirm page: where to go next, or what to tell the person. */
export async function signInWithMagicLink(params: MagicLinkVerifyParams): Promise<{ url: string } | { error: string }> {
  try {
    const response = await fetch(CONFIRM_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(params),
    });
    if (response.status === 429) return { error: "Too many tries. Wait a minute, then try again." };
    if (response.ok) {
      const { url } = (await response.json()) as { url?: unknown };
      if (typeof url === "string") return { url };
    }
  } catch {
    // Offline, or the answer was cut off.
  }
  return { error: "That didn't work. Try again." };
}

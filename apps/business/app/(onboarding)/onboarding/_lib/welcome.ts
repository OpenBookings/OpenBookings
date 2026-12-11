/** "Welcome, Jane": the user's first name, else the first word of their name, else just "Welcome". */
export function welcomeTitle(user: { firstName?: string | null; name?: string | null }): string {
  const first = user.firstName?.trim() || user.name?.trim().split(/\s+/)[0] || "";
  return first && !first.includes("@") ? `Welcome, ${first}` : "Welcome";
}

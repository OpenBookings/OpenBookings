import type { Access, CollectionConfig } from "payload";

const signedIn: Access = ({ req }) => Boolean(req.user);

/** Who may edit the texts. Only someone already in can add another. */
export const Users: CollectionConfig = {
  slug: "users",
  admin: { useAsTitle: "email" },
  auth: { maxLoginAttempts: 5 },
  access: { create: signedIn, read: signedIn, update: signedIn, delete: signedIn },
  fields: [],
};

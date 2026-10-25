import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/lib/auth";

// Better Auth's HTTP endpoints: email verification links, password-reset links, session lookups.
export const { GET, POST } = toNextJsHandler(auth);

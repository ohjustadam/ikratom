import { redirect } from "next/navigation";

// /signup is a friendly alias to /login, opened on "Create account". Without
// the mode, every "Create a free account" button landed on the Sign in tab.
export default function SignupPage() {
  redirect("/login?mode=signup");
}

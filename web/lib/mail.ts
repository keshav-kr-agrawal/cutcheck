import "server-only";
import nodemailer from "nodemailer";
import { env } from "./env";

/** Sends the sign-in link. Without SMTP_URL it goes to the server log, which is where a developer looks. */
export async function sendSignInLink(to: string, link: string) {
  const smtp = env.smtpUrl();
  if (!smtp) {
    console.log(`Sign-in link for ${to}: ${link}`);
    return;
  }
  await nodemailer.createTransport(smtp).sendMail({
    from: env.mailFrom(),
    to,
    subject: "Sign in to Cutcheck",
    text: `Open this link to sign in. It works once and expires in 15 minutes.\n\n${link}\n\nIf you did not ask for it, you can ignore this email.`,
  });
}

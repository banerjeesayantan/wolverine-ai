import { Resend } from "resend";

// Deliberately NOT a "use server" module: this must never be callable from the browser.
// Callers (Inngest jobs) pass a recipient taken from our own database, never from client input.
export async function sendEmail({ to, subject, react, text }) {
  const resend = new Resend(process.env.RESEND_API_KEY || "");
  try {
    const data = await resend.emails.send({
      from: process.env.EMAIL_FROM || "Wolverine AI <onboarding@resend.dev>",
      to,
      subject,
      ...(react ? { react } : {}),
      ...(text ? { text } : {}),
    });
    return { success: true, data };
  } catch (error) {
    console.error("Failed to send email:", error);
    return { success: false, error };
  }
}
